/**
 * Tiếp nhận xe (tách khỏi Bán hàng): một màn hình gộp ảnh đầu / đuôi xe, biển số, số km, chủ xe, thông tin xe,
 * mốc bảo dưỡng gần nhất và ghi chú. Xe đã có hồ sơ thì dùng lại (tra theo biển số), không nhập lại.
 * Lưu = cập nhật hồ sơ khách + xe (+ mốc thay dầu) rồi mở đơn ở trạng thái Tiếp nhận để bán hàng / báo giá tiếp.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Post, Query, Req } from '@nestjs/common';
import { formatPlate, isCivilPlate, normalizePlate, normalizeVin, normalizeVnPhone, OIL_TYPES } from '@cardiy/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AccessService, type Access } from '../auth/access.service';
import { CurrentAuth, RequirePermissions } from '../common/auth.decorators';
import { clientIp, type RequestAuth } from '../common/request-auth';
import { ZodPipe } from '../common/zod.pipe';
import { customerCode, reserveNumbers } from '../crm/counters';
import { customerSearchText } from '../crm/customers.service';
import { vehicleSearchText } from '../crm/vehicles.service';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceService } from '../serials/serials';
import { OPEN_STATUSES } from './order-rules';
import { OrdersService } from './orders.service';

const VN = 7 * 3_600_000;
const ymd = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(0, 10);
const opt = (max: number) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());

export const intakeSchema = z.object({
  branchId: z.string().uuid(),
  plate: z.string().trim().min(4, 'Nhập biển số').max(20),
  odometerKm: z.coerce.number().int('Số km là số nguyên').min(0).max(5_000_000),
  phone: z.string().trim().min(8, 'Nhập số điện thoại').max(20),
  ownerName: z.string().trim().min(1, 'Nhập tên chủ xe').max(120),
  make: z.string().trim().min(1, 'Chọn hãng xe').max(40),
  model: z.string().trim().min(1, 'Nhập dòng xe').max(60),
  year: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().int().min(1950).max(2100).nullable().optional()),
  color: opt(30),
  vin: opt(30),
  tireSize: opt(30),
  lastMaintenance: z
    .object({
      date: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
      km: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().int().min(0).max(5_000_000).nullable().optional()),
      oilType: z.enum(OIL_TYPES.map((o) => o.code) as [string, ...string[]]),
    })
    .nullable()
    .optional(),
  note: z.string().trim().max(2000).optional().nullable(),
  photos: z.array(z.object({ fileId: z.string().uuid(), tag: z.string().trim().max(60) })).max(12),
});
export type IntakeInput = z.infer<typeof intakeSchema>;

@Injectable()
export class IntakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly maintenance: MaintenanceService,
  ) {}

  /** Tra biển số: xe đã có hồ sơ → trả thông tin để dùng lại (chủ xe, xe, km, lần thay dầu gần nhất, đơn đang mở) */
  async lookup(a: Access, raw: string) {
    const plateNo = normalizePlate(raw);
    if (!plateNo) return { plate: null, vehicle: null };
    const v = await this.prisma.vehicle.findFirst({
      where: { tenantId: a.tenantId, plateNo, deletedAt: null },
      include: { ownerships: { where: { toDate: null }, include: { customer: { select: { id: true, name: true, phone: true, deletedAt: true } } } } },
    });
    if (!v) return { plate: formatPlate(plateNo), vehicle: null };
    const owner = v.ownerships[0]?.customer;
    const [open, oil] = await Promise.all([
      this.prisma.repairOrder.findFirst({ where: { tenantId: a.tenantId, vehicleId: v.id, status: { in: OPEN_STATUSES } }, select: { id: true, code: true, status: true } }),
      this.prisma.vehicleMaintenanceItem.findFirst({ where: { tenantId: a.tenantId, vehicleId: v.id, categoryCode: 'DAU_NHOT' }, orderBy: [{ installedAt: 'desc' }, { createdAt: 'desc' }] }),
    ]);
    const oilType = oil ? (OIL_TYPES.find((o) => oil.itemName.includes(o.label))?.code ?? null) : null;
    return {
      plate: formatPlate(plateNo),
      vehicle: { id: v.id, make: v.make, model: v.model, year: v.year, color: v.color, vin: v.vin, tireSize: v.tireSize, odometerKm: v.odometerKm },
      owner: owner && !owner.deletedAt ? { id: owner.id, name: owner.name, phone: owner.phone } : null,
      lastMaintenance: oil ? { date: ymd(oil.installedAt), km: oil.installedKm, oilType, nextDueKm: oil.nextDueKm, nextDueDate: oil.nextDueDate ? ymd(oil.nextDueDate) : null } : null,
      openOrder: open,
    };
  }

  /** Khách theo số điện thoại (gõ SĐT khách quen → điền sẵn tên) */
  async customerByPhone(a: Access, raw: string) {
    const phone = normalizeVnPhone(raw);
    if (!phone) return null;
    return this.prisma.customer.findFirst({ where: { tenantId: a.tenantId, phone, deletedAt: null }, select: { id: true, name: true, phone: true } });
  }

  /** Cỡ lốp hay gặp của cùng hãng + dòng xe trong garage (gợi ý bấm chọn) */
  async tireSizes(a: Access, make: string, model: string) {
    if (!make.trim() || !model.trim()) return [];
    const rows = await this.prisma.vehicle.groupBy({
      by: ['tireSize'],
      where: { tenantId: a.tenantId, deletedAt: null, tireSize: { not: null }, make: { equals: make.trim(), mode: 'insensitive' }, model: { equals: model.trim(), mode: 'insensitive' } },
      _count: { _all: true },
      orderBy: { _count: { tireSize: 'desc' } },
      take: 30,
    });
    return rows.map((r) => r.tireSize!).filter(Boolean).sort();
  }

  async save(a: Access, dto: IntakeInput, ip?: string) {
    if (!AccessService.canAccessBranch(a, dto.branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    const plateNo = normalizePlate(dto.plate);
    if (!plateNo) throw new BadRequestException('Biển số không hợp lệ');
    const phone = normalizeVnPhone(dto.phone);
    if (!phone) throw new BadRequestException('Số điện thoại không hợp lệ');
    if (!dto.photos.some((p) => p.tag === 'Đầu xe')) throw new BadRequestException('Cần ảnh đầu xe (thấy rõ biển số)');
    const vin = dto.vin ? normalizeVin(dto.vin) : null;
    if (dto.vin && !vin) throw new BadRequestException('Số VIN phải gồm 17 ký tự chữ và số (không có I, O, Q)');
    const oil = dto.lastMaintenance ? OIL_TYPES.find((o) => o.code === dto.lastMaintenance!.oilType)! : null;
    const lm = dto.lastMaintenance && (dto.lastMaintenance.date || dto.lastMaintenance.km != null) ? dto.lastMaintenance : null;
    if (lm?.km != null && lm.km > dto.odometerKm) throw new BadRequestException('Số km lúc bảo dưỡng lớn hơn số km hiện tại trên đồng hồ');
    if (lm?.date && lm.date > ymd(new Date())) throw new BadRequestException('Ngày bảo dưỡng ở tương lai');

    // Xe đang có đơn chưa giao: báo luôn, không lưu dở
    const existing = await this.prisma.vehicle.findFirst({ where: { tenantId: a.tenantId, plateNo, deletedAt: null }, select: { id: true, odometerKm: true } });
    if (existing) {
      const open = await this.prisma.repairOrder.findFirst({ where: { tenantId: a.tenantId, vehicleId: existing.id, status: { in: OPEN_STATUSES } }, select: { code: true } });
      if (open) throw new BadRequestException(`Xe ${formatPlate(plateNo)} đang có đơn ${open.code} chưa giao. Mở đơn đó để làm tiếp.`);
      if (existing.odometerKm !== null && dto.odometerKm < existing.odometerKm) throw new BadRequestException(`Số km nhỏ hơn lần ghi trước (${existing.odometerKm.toLocaleString('vi-VN')} km)`);
    }

    const { customerId, vehicleId } = await this.prisma.$transaction(async (tx) => {
      // Chủ xe theo SĐT: khách quen thì dùng lại, chưa có thì tạo
      let customer = await tx.customer.findFirst({ where: { tenantId: a.tenantId, phone, deletedAt: null } });
      if (!customer) {
        const code = customerCode(await reserveNumbers(tx, a.tenantId, 'customer'));
        customer = await tx.customer.create({
          data: { tenantId: a.tenantId, code, name: dto.ownerName.trim(), phone, branchId: dto.branchId, createdBy: a.userId, searchText: customerSearchText({ code, name: dto.ownerName.trim(), phone }) },
        });
        await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'customer.created', entity: 'customer', entityId: customer.id, after: { code, name: customer.name, phone, via: 'tiep-nhan' }, ip }, tx);
      }

      const fields = {
        make: dto.make.trim(),
        model: dto.model.trim(),
        ...(dto.year ? { year: dto.year } : {}),
        ...(dto.color ? { color: dto.color } : {}),
        ...(vin ? { vin } : {}),
        ...(dto.tireSize ? { tireSize: dto.tireSize.trim() } : {}),
      };
      let vehicleId: string;
      if (existing) {
        const v = await tx.vehicle.update({ where: { id: existing.id }, data: fields });
        await tx.vehicle.update({ where: { id: v.id }, data: { searchText: vehicleSearchText(v) } });
        vehicleId = v.id;
        // Đổi chủ: SĐT khác chủ hiện tại → chuyển xe sang khách này (1 xe 1 chủ)
        const cur = await tx.vehicleOwnership.findFirst({ where: { vehicleId, toDate: null } });
        if (cur?.customerId !== customer.id) {
          const now = new Date();
          if (cur) await tx.vehicleOwnership.update({ where: { id: cur.id }, data: { toDate: now } });
          await tx.vehicleOwnership.create({ data: { vehicleId, customerId: customer.id, fromDate: now } });
          await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'vehicle.transferred', entity: 'vehicle', entityId: vehicleId, before: { customerId: cur?.customerId ?? null }, after: { customerId: customer.id, via: 'tiep-nhan' }, ip }, tx);
        }
      } else {
        const v = await tx.vehicle.create({
          data: { tenantId: a.tenantId, plateNo, plateValid: isCivilPlate(plateNo), ...fields, createdBy: a.userId, searchText: vehicleSearchText({ plateNo, vin, make: fields.make, model: fields.model }) },
        });
        await tx.vehicleOwnership.create({ data: { vehicleId: v.id, customerId: customer.id } });
        vehicleId = v.id;
        await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'vehicle.created', entity: 'vehicle', entityId: v.id, after: { plate: formatPlate(plateNo), customerId: customer.id, via: 'tiep-nhan' }, ip }, tx);
      }

      // Mốc thay dầu gần nhất: ghi thành hạng mục bảo dưỡng để nhắc lần sau (bỏ qua nếu trùng mốc đang lưu)
      if (lm && oil) {
        const installedAt = lm.date ? new Date(`${lm.date}T00:00:00Z`) : undefined;
        const cur = await tx.vehicleMaintenanceItem.findFirst({ where: { tenantId: a.tenantId, vehicleId, categoryCode: 'DAU_NHOT', status: 'DANG_THEO_DOI' } });
        const same = cur && (lm.km ?? null) === cur.installedKm && (!lm.date || ymd(cur.installedAt) === lm.date) && cur.itemName.includes(oil.label);
        if (!same) {
          await this.maintenance.recordItemInTx(tx, {
            tenantId: a.tenantId,
            vehicleId,
            categoryCode: 'DAU_NHOT',
            itemName: `Thay dầu nhớt (${oil.label})`,
            installedAt,
            installedKm: lm.km ?? null,
            intervalKm: oil.intervalKm,
            intervalMonths: oil.intervalMonths,
            note: 'Khai báo khi tiếp nhận xe',
            actorId: a.userId,
          });
        }
      }
      return { customerId: customer.id, vehicleId };
    });

    // Mở đơn ở trạng thái Tiếp nhận (ghi số km, ảnh, ghi chú); bán hàng / báo giá làm tiếp trên đơn
    const o = await this.orders.create(
      a,
      { branchId: dto.branchId, customerId, vehicleId, odometerKm: dto.odometerKm, request: dto.note?.trim() || null, items: [], intakePhotos: dto.photos.map((p) => ({ fileId: p.fileId, tag: p.tag, caption: null })) },
      ip,
    );
    return { orderId: o.id, code: o.code, customerId, vehicleId };
  }
}

@RequirePermissions('ro.manage')
@Controller('intake')
export class IntakeController {
  constructor(private readonly svc: IntakeService) {}

  @Get('lookup')
  lookup(@CurrentAuth() auth: RequestAuth, @Query('plate') plate = '') {
    return this.svc.lookup(auth.access, String(plate).slice(0, 20));
  }

  @Get('customer')
  customer(@CurrentAuth() auth: RequestAuth, @Query('phone') phone = '') {
    return this.svc.customerByPhone(auth.access, String(phone).slice(0, 20));
  }

  @Get('tire-sizes')
  tireSizes(@CurrentAuth() auth: RequestAuth, @Query('make') make = '', @Query('model') model = '') {
    return this.svc.tireSizes(auth.access, String(make).slice(0, 40), String(model).slice(0, 60));
  }

  @HttpCode(201)
  @Post()
  save(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(intakeSchema)) dto: IntakeInput, @Req() req: Request) {
    return this.svc.save(auth.access, dto, clientIp(req));
  }
}

