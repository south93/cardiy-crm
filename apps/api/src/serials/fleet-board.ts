import { Controller, ForbiddenException, Get, Injectable, Query } from '@nestjs/common';
import { formatPlate, searchKey } from '@cardiy/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { Access } from '../auth/access.service';
import { DEFAULT_CARE, vnToday, ymd, type CareSettings } from '../care/care-rules';
import { CurrentAuth } from '../common/auth.decorators';
import type { RequestAuth } from '../common/request-auth';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { DOC_KIND_LABEL, docState, evaluateMaintenanceItem, worstDocState, type DocKind, type DocState, type MaintenanceAlertState } from './fleet-rules';

/**
 * Bảng tổng hợp toàn garage, tách riêng 2 mảng nhắc:
 *  - Hồ sơ xe & nhắc hạn giấy tờ (đăng kiểm, bảo hiểm, phù hiệu)
 *  - Theo dõi sử dụng & nhắc bảo dưỡng (lốp, dầu nhớt, ắc quy… theo km / thời gian)
 * (Sê-ri lốp / ắc quy / pin lithium ở /serials.)
 */

const DOC_STATE_VIEW: Record<string, DocState | undefined> = { 'qua-han': 'QUA_HAN', 'sap-het': 'SAP_HET', 'con-han': 'CON_HAN', 'chua-co': 'CHUA_CO' };
const complianceQuery = z.object({
  type: z.enum(['ALL', 'DANG_KIEM', 'BAO_HIEM', 'PHU_HIEU']).default('ALL'),
  view: z.enum(['can-xu-ly', 'qua-han', 'sap-het', 'con-han', 'chua-co', 'tat-ca']).default('can-xu-ly'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const MAINT_STATE_VIEW: Record<string, MaintenanceAlertState | undefined> = { 'qua-han': 'QUA_HAN', 'sap-den': 'SAP_DEN_HAN', 'binh-thuong': 'BINH_THUONG' };
const maintenanceQuery = z.object({
  category: z.string().trim().max(40).optional(),
  view: z.enum(['can-xu-ly', 'qua-han', 'sap-den', 'binh-thuong', 'tat-ca']).default('can-xu-ly'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

function assertGarageView(a: Access) {
  const ok = a.tenantType === 'GARAGE' && a.permissions.some((p) => ['vehicle.view', 'customer.view', 'ro.view'].includes(p));
  if (!ok) throw new ForbiddenException('Bạn không có quyền xem hồ sơ xe của garage');
}

/** Xe thuộc phạm vi chi nhánh được xem: chủ xe hiện tại ở chi nhánh đó, chưa gán chi nhánh, hoặc xe chưa có chủ */
function vehicleBranchWhere(a: Access): Prisma.VehicleWhereInput {
  if (a.branchIds === 'ALL') return {};
  return {
    OR: [{ ownerships: { none: { toDate: null } } }, { ownerships: { some: { toDate: null, customer: { OR: [{ branchId: null }, { branchId: { in: a.branchIds } }] } } } }],
  };
}

function searchWhere(q?: string): Prisma.VehicleWhereInput {
  const key = q ? searchKey(q) : '';
  if (!key) return {};
  const compact = key.replace(/[\s.-]/g, '');
  return {
    OR: [
      { searchText: { contains: key } },
      ...(compact ? [{ plateNo: { contains: compact.toUpperCase() } }] : []),
      { ownerships: { some: { toDate: null, customer: { searchText: { contains: key } } } } },
    ],
  };
}

@Injectable()
export class FleetBoardService {
  constructor(private readonly prisma: PrismaService) {}

  private async careSettings(tenantId: string): Promise<CareSettings> {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { careSettings: true } });
    return { ...DEFAULT_CARE, ...((t.careSettings ?? {}) as Partial<CareSettings>) };
  }

  /** Hồ sơ xe & hạn giấy tờ: mỗi xe một dòng, trạng thái = giấy tờ gấp nhất trong loại đang xem */
  async compliance(a: Access, q: z.infer<typeof complianceQuery>) {
    assertGarageView(a);
    const s = await this.careSettings(a.tenantId);
    const today = vnToday();
    const kinds: DocKind[] = q.type === 'ALL' ? ['DANG_KIEM', 'BAO_HIEM', 'PHU_HIEU'] : [q.type];
    const vehicles = await this.prisma.vehicle.findMany({
      where: { tenantId: a.tenantId, deletedAt: null, AND: [vehicleBranchWhere(a), searchWhere(q.q)] },
      select: {
        id: true,
        plateNo: true,
        make: true,
        model: true,
        registrationExpiry: true,
        insuranceExpiry: true,
        compliance: { select: { badgeNo: true, badgeExpiry: true, registrationRemindDays: true, insuranceRemindDays: true, badgeRemindDays: true } },
        ownerships: { where: { toDate: null }, take: 1, select: { customer: { select: { id: true, name: true, phone: true } } } },
      },
    });
    const rows = vehicles.map((v) => {
      const c = v.compliance;
      const raw: Record<DocKind, { expiry: Date | null; remindDays: number; custom: boolean }> = {
        DANG_KIEM: { expiry: v.registrationExpiry, remindDays: c?.registrationRemindDays ?? s.registrationDays, custom: c?.registrationRemindDays != null },
        BAO_HIEM: { expiry: v.insuranceExpiry, remindDays: c?.insuranceRemindDays ?? s.insuranceDays, custom: c?.insuranceRemindDays != null },
        PHU_HIEU: { expiry: c?.badgeExpiry ?? null, remindDays: c?.badgeRemindDays ?? s.badgeDays, custom: c?.badgeRemindDays != null },
      };
      const docs = Object.fromEntries(
        (Object.keys(raw) as DocKind[]).map((k) => {
          const d = raw[k];
          const st = docState(d.expiry, d.remindDays, today);
          return [k, { label: DOC_KIND_LABEL[k], expiry: d.expiry ? ymd(d.expiry) : null, remindDays: d.remindDays, customRemind: d.custom, ...st }];
        }),
      ) as Record<DocKind, { label: string; expiry: string | null; remindDays: number; customRemind: boolean; daysLeft: number | null; state: DocState }>;
      const considered = kinds.map((k) => docs[k]);
      const soonest = considered.reduce<number | null>((m, d) => (d.daysLeft === null ? m : m === null ? d.daysLeft : Math.min(m, d.daysLeft)), null);
      const owner = v.ownerships[0]?.customer ?? null;
      return {
        vehicle: { id: v.id, plate: formatPlate(v.plateNo), make: v.make, model: v.model },
        owner,
        badgeNo: c?.badgeNo ?? null,
        docs,
        state: worstDocState(considered.map((d) => d.state)),
        soonest,
      };
    });
    const counts = { 'qua-han': 0, 'sap-het': 0, 'con-han': 0, 'chua-co': 0, 'can-xu-ly': 0, 'tat-ca': rows.length };
    for (const r of rows) {
      const key = (Object.keys(DOC_STATE_VIEW) as (keyof typeof counts)[]).find((k) => DOC_STATE_VIEW[k] === r.state)!;
      counts[key]++;
      if (r.state === 'QUA_HAN' || r.state === 'SAP_HET') counts['can-xu-ly']++;
    }
    const filtered = rows
      .filter((r) => (q.view === 'tat-ca' ? true : q.view === 'can-xu-ly' ? r.state === 'QUA_HAN' || r.state === 'SAP_HET' : r.state === DOC_STATE_VIEW[q.view]))
      .sort((x, y) => (x.soonest ?? Infinity) - (y.soonest ?? Infinity) || x.vehicle.plate.localeCompare(y.vehicle.plate));
    return {
      defaults: { registrationDays: s.registrationDays, insuranceDays: s.insuranceDays, badgeDays: s.badgeDays },
      counts,
      total: filtered.length,
      page: q.page,
      pageSize: q.pageSize,
      items: filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map(({ soonest: _s, ...r }) => r),
    };
  }

  /** Theo dõi sử dụng & nhắc bảo dưỡng: các hạng mục đang theo dõi trên mọi xe */
  async maintenance(a: Access, q: z.infer<typeof maintenanceQuery>) {
    assertGarageView(a);
    const today = vnToday();
    const items = await this.prisma.vehicleMaintenanceItem.findMany({
      where: {
        tenantId: a.tenantId,
        status: 'DANG_THEO_DOI',
        ...(q.category ? { categoryCode: q.category } : {}),
        vehicle: { deletedAt: null, AND: [vehicleBranchWhere(a), searchWhere(q.q)] },
      },
      include: {
        vehicle: {
          select: {
            id: true,
            plateNo: true,
            make: true,
            model: true,
            odometerKm: true,
            ownerships: { where: { toDate: null }, take: 1, select: { customer: { select: { id: true, name: true, phone: true } } } },
          },
        },
      },
    });
    const rows = items.map((it) => {
      const ev = evaluateMaintenanceItem(it, it.vehicle.odometerKm, today);
      return {
        id: it.id,
        categoryCode: it.categoryCode,
        itemName: it.itemName,
        installedAt: ymd(it.installedAt),
        installedKm: it.installedKm,
        intervalKm: it.intervalKm,
        intervalMonths: it.intervalMonths,
        nextDueKm: it.nextDueKm,
        nextDueDate: it.nextDueDate ? ymd(it.nextDueDate) : null,
        currentKm: it.vehicle.odometerKm,
        ...ev,
        vehicle: { id: it.vehicle.id, plate: formatPlate(it.vehicle.plateNo), make: it.vehicle.make, model: it.vehicle.model },
        owner: it.vehicle.ownerships[0]?.customer ?? null,
      };
    });
    const counts = { 'qua-han': 0, 'sap-den': 0, 'binh-thuong': 0, 'can-xu-ly': 0, 'tat-ca': rows.length };
    for (const r of rows) {
      if (r.alertState === 'QUA_HAN') counts['qua-han']++;
      else if (r.alertState === 'SAP_DEN_HAN') counts['sap-den']++;
      else counts['binh-thuong']++;
      if (r.alertState !== 'BINH_THUONG') counts['can-xu-ly']++;
    }
    // Gấp trước: quá hạn → sắp đến → bình thường; trong nhóm theo số ngày / km còn lại
    const rank: Record<MaintenanceAlertState, number> = { QUA_HAN: 0, SAP_DEN_HAN: 1, BINH_THUONG: 2 };
    const urgency = (r: (typeof rows)[number]) => Math.min(r.daysRemaining ?? Infinity, r.kmRemaining !== null ? r.kmRemaining / 50 : Infinity);
    const filtered = rows
      .filter((r) => (q.view === 'tat-ca' ? true : q.view === 'can-xu-ly' ? r.alertState !== 'BINH_THUONG' : r.alertState === MAINT_STATE_VIEW[q.view]))
      .sort((x, y) => rank[x.alertState] - rank[y.alertState] || urgency(x) - urgency(y));
    const categories = await this.prisma.maintenanceRule.findMany({ where: { tenantId: a.tenantId }, orderBy: { sortOrder: 'asc' }, select: { code: true, name: true } });
    return { categories, counts, total: filtered.length, page: q.page, pageSize: q.pageSize, items: filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize) };
  }
}

@Controller('fleet')
export class FleetBoardController {
  constructor(private readonly svc: FleetBoardService) {}

  @Get('compliance')
  compliance(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(complianceQuery)) q: z.infer<typeof complianceQuery>) {
    return this.svc.compliance(auth.access, q);
  }

  @Get('maintenance')
  maintenance(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(maintenanceQuery)) q: z.infer<typeof maintenanceQuery>) {
    return this.svc.maintenance(auth.access, q);
  }
}
