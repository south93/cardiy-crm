/**
 * Công cụ CHỈ ĐỌC mà Hỏi AI được gọi. AI không truy cập CSDL trực tiếp, không tự viết câu truy vấn:
 * mỗi công cụ là một hàm viết sẵn, chạy bằng chính quyền của người hỏi (lọc theo garage / chi nhánh,
 * giá vốn chỉ hiện với người có quyền cost.view). Không công cụ nào ghi / sửa / xoá dữ liệu.
 */
import { Injectable } from '@nestjs/common';
import { formatPlate, normalizePlate, searchKey, type PermissionCode } from '@cardiy/shared';
import { Prisma } from '@prisma/client';
import { AccessService, type Access } from '../../auth/access.service';
import { customerSearchWhere } from '../../crm/customers.service';
import { FinanceService } from '../../finance/finance.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ReportsService } from '../../reports/reports';
import type { LlmTool } from './llm-client';

export type ToolScope = 'product' | 'data' | 'business';

const SCOPE_PERMISSION: Record<ToolScope, PermissionCode> = {
  product: 'ai.chat.product',
  data: 'ai.chat.data',
  business: 'ai.chat.business',
};

export const SCOPE_LABEL: Record<ToolScope, string> = {
  product: 'sản phẩm, tồn kho, giá bán',
  data: 'đơn hàng, khách hàng, xe, lịch hẹn',
  business: 'doanh thu, công nợ, hàng tồn lâu, khách lâu chưa bảo dưỡng',
};

interface ToolDef extends LlmTool {
  scope: ToolScope;
  /** Nhãn hiện cho người dùng khi AI đang tra */
  label: string;
  run: (a: Access, args: Record<string, unknown>) => Promise<unknown>;
}

const num = (v: bigint | number | Prisma.Decimal | null | undefined) => Number(v ?? 0);
const str = (v: unknown, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const VN = 7 * 3_600_000;
const vnDate = (d: Date | null | undefined) => (d ? new Date(d.getTime() + VN).toISOString().slice(0, 10) : null);
const ymdOk = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
/** Ngày YYYY-MM-DD giờ VN → [đầu ngày, đầu ngày hôm sau) UTC */
const dayStart = (ymd: string) => new Date(new Date(`${ymd}T00:00:00.000Z`).getTime() - VN);

const ORDER_STATUS_LABEL: Record<string, string> = { TIEP_NHAN: 'Tiếp nhận', DANG_SUA: 'Đang sửa', HOAN_THANH: 'Hoàn thành', DA_GIAO: 'Đã giao', HUY: 'Đã huỷ' };
const BOOKING_STATUS_LABEL: Record<string, string> = { CHO_XAC_NHAN: 'Chờ xác nhận', DA_XAC_NHAN: 'Đã xác nhận', DA_DEN: 'Khách đã đến', KHONG_DEN: 'Không đến', KHACH_HUY: 'Khách huỷ', TU_CHOI: 'Từ chối' };

@Injectable()
export class AssistantTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
    private readonly reports: ReportsService,
  ) {}

  private branchFilter(a: Access) {
    return a.branchIds === 'ALL' ? {} : { branchId: { in: a.branchIds } };
  }

  /** Phạm vi được hỏi của người dùng (theo quyền) */
  scopesOf(a: Access): ToolScope[] {
    if (!AccessService.has(a, 'ai.chat')) return [];
    return (Object.keys(SCOPE_PERMISSION) as ToolScope[]).filter((s) => AccessService.has(a, SCOPE_PERMISSION[s]));
  }

  toolsFor(a: Access): ToolDef[] {
    const scopes = this.scopesOf(a);
    return this.all().filter((t) => scopes.includes(t.scope));
  }

  private all(): ToolDef[] {
    return [
      {
        name: 'search_products',
        scope: 'product',
        label: 'Tra sản phẩm',
        description: 'Tìm sản phẩm / phụ tùng / lốp / dịch vụ theo tên, mã, size lốp (VD 205/55R16), hãng. Trả về giá bán lẻ, tồn kho từng chi nhánh, lô / DOT (lốp), xuất xứ.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Từ khoá tìm (tên, mã, size lốp, hãng)' },
            in_stock_only: { type: 'boolean', description: 'Chỉ lấy hàng còn tồn' },
          },
          required: ['query'],
        },
        run: (a, args) => this.searchProducts(a, str(args.query), args.in_stock_only === true),
      },
      {
        name: 'search_customers',
        scope: 'data',
        label: 'Tra khách hàng',
        description: 'Tìm khách hàng theo tên, số điện thoại hoặc biển số xe. Trả về thông tin liên hệ, xe đang sở hữu, số lần đến, lần đến gần nhất.',
        parameters: { type: 'object', properties: { query: { type: 'string', description: 'Tên, SĐT hoặc biển số' } }, required: ['query'] },
        run: (a, args) => this.searchCustomers(a, str(args.query)),
      },
      {
        name: 'search_vehicles',
        scope: 'data',
        label: 'Tra xe',
        description: 'Tìm xe theo biển số, dòng xe, màu, size lốp hoặc tên / SĐT chủ xe. Trả về thông tin xe, chủ xe, km và lần sửa gần nhất.',
        parameters: { type: 'object', properties: { query: { type: 'string', description: 'Biển số, dòng xe, chủ xe…' } }, required: ['query'] },
        run: (a, args) => this.searchVehicles(a, str(args.query)),
      },
      {
        name: 'search_orders',
        scope: 'data',
        label: 'Tra đơn hàng',
        description: 'Tìm đơn hàng / lệnh sửa chữa theo mã đơn, biển số, tên / SĐT khách, trạng thái, khoảng ngày nhận xe. Trả về tổng tiền, đã thu, còn nợ.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Mã đơn, biển số, tên hoặc SĐT khách (bỏ trống = tất cả)' },
            status: { type: 'string', enum: Object.keys(ORDER_STATUS_LABEL), description: 'Lọc trạng thái' },
            unpaid_only: { type: 'boolean', description: 'Chỉ đơn chưa thu đủ tiền' },
            from: { type: 'string', description: 'Từ ngày YYYY-MM-DD' },
            to: { type: 'string', description: 'Đến ngày YYYY-MM-DD' },
          },
        },
        run: (a, args) => this.searchOrders(a, args),
      },
      {
        name: 'get_order',
        scope: 'data',
        label: 'Xem chi tiết đơn',
        description: 'Xem chi tiết một đơn theo mã đơn: các dòng hàng / dịch vụ, khoản thu, phí thêm, tổng tiền, còn nợ.',
        parameters: { type: 'object', properties: { code: { type: 'string', description: 'Mã đơn' } }, required: ['code'] },
        run: (a, args) => this.getOrder(a, str(args.code, 40)),
      },
      {
        name: 'list_bookings',
        scope: 'data',
        label: 'Tra lịch hẹn',
        description: 'Danh sách lịch hẹn của khách trong khoảng ngày (mặc định hôm nay).',
        parameters: {
          type: 'object',
          properties: { from: { type: 'string', description: 'Từ ngày YYYY-MM-DD' }, to: { type: 'string', description: 'Đến ngày YYYY-MM-DD' } },
        },
        run: (a, args) => this.listBookings(a, ymdOk(args.from), ymdOk(args.to)),
      },
      {
        name: 'customer_debt',
        scope: 'business',
        label: 'Tra công nợ',
        description: 'Công nợ khách hàng. Có query: chi tiết khách đó đã trả đủ chưa, các đơn còn nợ. Không có query: danh sách khách đang nợ nhiều nhất và tổng nợ.',
        parameters: { type: 'object', properties: { query: { type: 'string', description: 'Tên, SĐT hoặc biển số khách (bỏ trống = top khách nợ)' } } },
        run: (a, args) => this.customerDebt(a, str(args.query)),
      },
      {
        name: 'revenue_report',
        scope: 'business',
        label: 'Báo cáo doanh thu',
        description: 'Báo cáo doanh thu, lãi gộp, số đơn giao, tiền thu, chi phí theo khoảng ngày (mặc định 30 ngày gần nhất), có so sánh chi nhánh.',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Từ ngày YYYY-MM-DD' },
            to: { type: 'string', description: 'Đến ngày YYYY-MM-DD' },
            branch_code: { type: 'string', description: 'Mã chi nhánh (bỏ trống = tất cả)' },
          },
        },
        run: (a, args) => this.revenue(a, ymdOk(args.from), ymdOk(args.to), str(args.branch_code, 20)),
      },
      {
        name: 'slow_moving_stock',
        scope: 'business',
        label: 'Tra hàng tồn lâu',
        description: 'Hàng còn tồn nhưng lâu không bán được (không xuất bán trong N ngày), kèm lô date / DOT cũ nhất.',
        parameters: { type: 'object', properties: { days: { type: 'number', description: 'Số ngày không bán (mặc định 90)' } } },
        run: (a, args) => this.slowStock(a, int(args.days, 90, 7, 3650)),
      },
      {
        name: 'maintenance_overdue',
        scope: 'business',
        label: 'Tra khách lâu chưa bảo dưỡng',
        description: 'Xe / khách đã lâu chưa quay lại garage (lần giao xe gần nhất cách đây hơn N tháng), sắp xếp lâu nhất trước.',
        parameters: { type: 'object', properties: { months: { type: 'number', description: 'Số tháng (mặc định 6)' } } },
        run: (a, args) => this.maintenanceOverdue(a, int(args.months, 6, 1, 60)),
      },
    ];
  }

  // ---------------- Sản phẩm ----------------

  /** Đối chiếu các dòng chữ (đọc từ ảnh phiếu) với danh mục sản phẩm: mỗi dòng tối đa 3 gợi ý */
  async matchProducts(a: Access, texts: string[]) {
    const out: { text: string; matches: { code: string; name: string; salePrice: number; totalStock: number | null }[] }[] = [];
    for (const text of texts.slice(0, 20)) {
      const words = searchKey(text)
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !/^\d{1,3}$/.test(w))
        .slice(0, 4);
      if (!words.length) {
        out.push({ text, matches: [] });
        continue;
      }
      // Lấy dòng khớp nhiều từ nhất trước: thử đủ từ, rồi bớt dần
      let rows: { code: string; name: string; salePrice: bigint; kind: string; stock: { quantity: Prisma.Decimal }[] }[] = [];
      for (let n = words.length; n >= 1 && !rows.length; n--) {
        rows = await this.prisma.product.findMany({
          where: { tenantId: a.tenantId, deletedAt: null, active: true, AND: words.slice(0, n).map((w) => ({ searchText: { contains: w } })) },
          take: 3,
          orderBy: { name: 'asc' },
          select: { code: true, name: true, salePrice: true, kind: true, stock: { select: { quantity: true } } },
        });
      }
      out.push({ text, matches: rows.map((p) => ({ code: p.code, name: p.name, salePrice: num(p.salePrice), totalStock: p.kind === 'DICH_VU' ? null : p.stock.reduce((s, x) => s + num(x.quantity), 0) })) });
    }
    return out;
  }

  private async searchProducts(a: Access, q: string, inStock: boolean) {
    if (!q) return { error: 'Cần từ khoá tìm sản phẩm' };
    const branches = await this.prisma.branch.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true } });
    const bcode = new Map(branches.map((b) => [b.id, b.code]));
    const tokens = searchKey(q).split(/\s+/).filter(Boolean).slice(0, 6);
    const where: Prisma.ProductWhereInput = {
      tenantId: a.tenantId,
      deletedAt: null,
      active: true,
      ...(inStock ? { stock: { some: { quantity: { gt: 0 } } } } : {}),
      OR: [{ code: { contains: q.toUpperCase() } }, { AND: tokens.map((t) => ({ searchText: { contains: t } })) }],
    };
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({ where, take: 15, orderBy: { name: 'asc' }, include: { stock: true, category: { select: { name: true } } } }),
    ]);
    const lots = await this.prisma.stockLot.findMany({
      where: { productId: { in: rows.filter((p) => p.trackLots).map((p) => p.id) }, qtyLeft: { gt: 0 } },
      orderBy: { mfgDate: { sort: 'asc', nulls: 'last' } },
      select: { productId: true, branchId: true, lotNo: true, mfgDate: true, qtyLeft: true },
    });
    const cost = AccessService.has(a, 'cost.view');
    return {
      total,
      shown: rows.length,
      items: rows.map((p) => ({
        code: p.code,
        name: p.name,
        kind: p.kind === 'DICH_VU' ? 'Dịch vụ' : 'Phụ tùng',
        category: p.category?.name ?? null,
        brand: p.brand,
        origin: p.origin,
        unit: p.unit,
        salePrice: num(p.salePrice),
        ...(cost ? { costPrice: num(p.costPrice) } : {}),
        stockByBranch: p.kind === 'DICH_VU' ? null : Object.fromEntries(p.stock.filter((s) => num(s.quantity) !== 0).map((s) => [bcode.get(s.branchId) ?? '?', num(s.quantity)])),
        totalStock: p.kind === 'DICH_VU' ? null : p.stock.reduce((s, x) => s + num(x.quantity), 0),
        lots: lots
          .filter((l) => l.productId === p.id)
          .slice(0, 6)
          .map((l) => ({ branch: bcode.get(l.branchId) ?? '?', lotNo: l.lotNo, mfgDate: vnDate(l.mfgDate), qty: num(l.qtyLeft) })),
      })),
    };
  }

  // ---------------- Khách, xe, đơn, lịch hẹn ----------------

  private async searchCustomers(a: Access, q: string) {
    if (!q) return { error: 'Cần tên, SĐT hoặc biển số' };
    const rows = await this.prisma.customer.findMany({
      where: { tenantId: a.tenantId, deletedAt: null, ...customerSearchWhere(q) },
      take: 10,
      orderBy: { updatedAt: 'desc' },
      include: { ownerships: { where: { toDate: null, vehicle: { deletedAt: null } }, include: { vehicle: { select: { plateNo: true, make: true, model: true } } } } },
    });
    const stats = await this.prisma.repairOrder.groupBy({
      by: ['customerId'],
      where: { tenantId: a.tenantId, customerId: { in: rows.map((r) => r.id) }, status: { not: 'HUY' }, ...this.branchFilter(a) },
      _count: { _all: true },
      _max: { receivedAt: true },
    });
    const st = new Map(stats.map((s) => [s.customerId, s]));
    return {
      shown: rows.length,
      items: rows.map((c) => ({
        code: c.code,
        name: c.name,
        type: c.type,
        phone: c.phone,
        phone2: c.phone2,
        address: c.address,
        tier: c.tier,
        vehicles: c.ownerships.map((o) => [formatPlate(o.vehicle.plateNo), o.vehicle.make, o.vehicle.model].filter(Boolean).join(' ')),
        visits: st.get(c.id)?._count._all ?? 0,
        lastVisit: vnDate(st.get(c.id)?._max.receivedAt ?? null),
        note: c.note,
      })),
    };
  }

  private async searchVehicles(a: Access, q: string) {
    if (!q) return { error: 'Cần biển số hoặc thông tin xe' };
    const plate = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const digits = q.replace(/\D/g, '');
    const or: Prisma.VehicleWhereInput[] = [{ searchText: { contains: searchKey(q) } }, { ownerships: { some: { toDate: null, customer: { searchText: { contains: searchKey(q) } } } } }];
    if (plate.length >= 2) or.push({ plateNo: { contains: plate } });
    if (digits.length >= 3) or.push({ ownerships: { some: { toDate: null, customer: { phone: { contains: digits } } } } });
    or.push({ tireSize: { contains: q, mode: 'insensitive' } }, { color: { contains: q, mode: 'insensitive' } });
    const rows = await this.prisma.vehicle.findMany({
      where: { tenantId: a.tenantId, deletedAt: null, OR: or },
      take: 10,
      orderBy: { updatedAt: 'desc' },
      include: {
        ownerships: { where: { toDate: null }, include: { customer: { select: { name: true, phone: true } } } },
        orders: { where: { status: { not: 'HUY' }, ...this.branchFilter(a) }, orderBy: { receivedAt: 'desc' }, take: 1, select: { code: true, receivedAt: true, odometerKm: true, status: true } },
      },
    });
    return {
      shown: rows.length,
      items: rows.map((v) => ({
        plate: formatPlate(v.plateNo),
        make: v.make,
        model: v.model,
        year: v.year,
        color: v.color,
        tireSize: v.tireSize,
        vin: v.vin,
        odometerKm: v.odometerKm,
        registrationExpiry: vnDate(v.registrationExpiry),
        insuranceExpiry: vnDate(v.insuranceExpiry),
        owner: v.ownerships[0] ? { name: v.ownerships[0].customer.name, phone: v.ownerships[0].customer.phone } : null,
        lastOrder: v.orders[0] ? { code: v.orders[0].code, date: vnDate(v.orders[0].receivedAt), km: v.orders[0].odometerKm, status: ORDER_STATUS_LABEL[v.orders[0].status] } : null,
      })),
    };
  }

  private async searchOrders(a: Access, args: Record<string, unknown>) {
    const q = str(args.query);
    const from = ymdOk(args.from);
    const to = ymdOk(args.to);
    const status = typeof args.status === 'string' && args.status in ORDER_STATUS_LABEL ? (args.status as keyof typeof ORDER_STATUS_LABEL) : undefined;
    const plate = q ? normalizePlate(q) : null;
    const digits = q.replace(/\D/g, '');
    const where: Prisma.RepairOrderWhereInput = {
      tenantId: a.tenantId,
      ...this.branchFilter(a),
      ...(status ? { status: status as Prisma.EnumOrderStatusFilter['equals'] } : {}),
      ...(from || to ? { receivedAt: { ...(from ? { gte: dayStart(from) } : {}), ...(to ? { lt: new Date(dayStart(to).getTime() + 86_400_000) } : {}) } } : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q.toUpperCase() } },
              { searchText: { contains: searchKey(q) } },
              ...(plate ? [{ vehicle: { plateNo: { contains: plate } } }] : []),
              ...(digits.length >= 3 ? [{ customer: { phone: { contains: digits } } }] : []),
              { customer: { searchText: { contains: searchKey(q) } } },
            ],
          }
        : {}),
    };
    const unpaid = args.unpaid_only === true;
    const rows = await this.prisma.repairOrder.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      take: unpaid ? 200 : 20,
      include: { customer: { select: { name: true, phone: true } }, vehicle: { select: { plateNo: true } }, branch: { select: { code: true } } },
    });
    const list = (unpaid ? rows.filter((o) => o.status !== 'HUY' && o.total > o.paid) : rows).slice(0, 20);
    const total = await this.prisma.repairOrder.count({ where });
    return {
      matched: unpaid ? undefined : total,
      shown: list.length,
      items: list.map((o) => ({
        code: o.code,
        branch: o.branch.code,
        receivedDate: vnDate(o.receivedAt),
        status: ORDER_STATUS_LABEL[o.status],
        customer: o.customer.name,
        phone: o.customer.phone,
        plate: o.vehicle ? formatPlate(o.vehicle.plateNo) : null,
        request: o.request,
        total: num(o.total),
        paid: num(o.paid),
        remaining: o.status === 'HUY' ? 0 : num(o.total) - num(o.paid),
      })),
    };
  }

  private async getOrder(a: Access, code: string) {
    if (!code) return { error: 'Cần mã đơn' };
    const o = await this.prisma.repairOrder.findFirst({
      where: { tenantId: a.tenantId, code: code.toUpperCase(), ...this.branchFilter(a) },
      include: {
        customer: { select: { name: true, phone: true } },
        vehicle: { select: { plateNo: true, make: true, model: true } },
        branch: { select: { code: true, name: true } },
        items: { orderBy: { sortOrder: 'asc' } },
        payments: { where: { voidedAt: null }, orderBy: { paidAt: 'asc' } },
        adjustments: true,
      },
    });
    if (!o) return { error: `Không tìm thấy đơn ${code} (hoặc đơn thuộc chi nhánh bạn không xem được)` };
    const cost = AccessService.has(a, 'cost.view');
    return {
      code: o.code,
      branch: `${o.branch.code} · ${o.branch.name}`,
      status: ORDER_STATUS_LABEL[o.status],
      receivedDate: vnDate(o.receivedAt),
      deliveredDate: vnDate(o.deliveredAt),
      customer: o.customer,
      vehicle: o.vehicle ? [formatPlate(o.vehicle.plateNo), o.vehicle.make, o.vehicle.model].filter(Boolean).join(' ') : null,
      odometerKm: o.odometerKm,
      request: o.request,
      items: o.items.map((i) => ({
        name: i.name,
        kind: i.kind === 'DICH_VU' ? 'Dịch vụ' : 'Phụ tùng',
        qty: num(i.quantity),
        unit: i.unit,
        unitPrice: num(i.unitPrice),
        discount: num(i.discount),
        amount: num(i.amount),
        ...(cost ? { costPrice: i.costPrice === null ? null : num(i.costPrice) } : {}),
      })),
      adjustments: o.adjustments.map((x) => ({ label: x.label, amount: num(x.amount) })),
      orderDiscount: num(o.orderDiscount),
      vat: num(o.vatTotal),
      insurance: num(o.insuranceAmount),
      total: num(o.total),
      paid: num(o.paid),
      remaining: o.status === 'HUY' ? 0 : num(o.total) - num(o.paid),
      payments: o.payments.map((p) => ({ date: vnDate(p.paidAt), amount: num(p.amount), method: p.method, note: p.note })),
    };
  }

  private async listBookings(a: Access, from?: string, to?: string) {
    const today = vnDate(new Date())!;
    const f = from ?? today;
    const t = to ?? f;
    const rows = await this.prisma.booking.findMany({
      where: { tenantId: a.tenantId, ...this.branchFilter(a), scheduledAt: { gte: dayStart(f), lt: new Date(dayStart(t).getTime() + 86_400_000) } },
      orderBy: { scheduledAt: 'asc' },
      take: 50,
      include: { customer: { select: { name: true, phone: true } }, vehicle: { select: { plateNo: true } }, branch: { select: { code: true } } },
    });
    return {
      from: f,
      to: t,
      count: rows.length,
      items: rows.map((b) => ({
        code: b.code,
        time: new Date(b.scheduledAt.getTime() + VN).toISOString().slice(0, 16).replace('T', ' '),
        branch: b.branch.code,
        customer: b.customer.name,
        phone: b.customer.phone,
        plate: b.vehicle ? formatPlate(b.vehicle.plateNo) : null,
        service: b.service,
        status: BOOKING_STATUS_LABEL[b.status] ?? b.status,
      })),
    };
  }

  // ---------------- Kinh doanh ----------------

  private async customerDebt(a: Access, q: string) {
    if (!q) {
      const r = await this.finance.debts(a, { page: 1, pageSize: 15 });
      return { customersInDebt: r.total, totalDebt: r.totalDebt, top: r.items.map((c) => ({ code: c.code, name: c.name, phone: c.phone, debt: c.debt, openingDebtLeft: c.openingLeft, unpaidOrders: c.orders, oldestUnpaid: vnDate(c.oldest ? new Date(c.oldest) : null) })) };
    }
    const customers = await this.prisma.customer.findMany({ where: { tenantId: a.tenantId, deletedAt: null, ...customerSearchWhere(q) }, take: 3, select: { id: true } });
    if (!customers.length) return { error: `Không tìm thấy khách "${q}"` };
    const out = [];
    for (const c of customers) {
      const d = await this.finance.customerDebt(a, c.id);
      // Đơn chưa hoàn thành (đang sửa) chưa tính là nợ nhưng vẫn nêu số tiền chưa thu để trả lời "trả tiền chưa"
      const open = await this.prisma.repairOrder.findMany({
        where: { tenantId: a.tenantId, customerId: c.id, status: { in: ['TIEP_NHAN', 'DANG_SUA'] }, ...this.branchFilter(a) },
        select: { code: true, total: true, paid: true, status: true },
      });
      out.push({
        customer: { code: d.customer.code, name: d.customer.name, phone: d.customer.phone },
        totalDebt: d.total,
        fullyPaid: d.total <= 0,
        openingDebtLeft: d.openingLeft,
        unpaidOrders: d.orders.map((o) => ({ code: o.code, branch: o.branch, date: vnDate(o.date ? new Date(o.date) : null), total: o.total, paid: o.paid, due: o.due })),
        inProgressOrders: open.map((o) => ({ code: o.code, status: ORDER_STATUS_LABEL[o.status], total: num(o.total), paid: num(o.paid) })),
      });
    }
    return { customers: out };
  }

  private async revenue(a: Access, from?: string, to?: string, branchCode?: string) {
    let branchId: string | undefined;
    if (branchCode) {
      const b = await this.prisma.branch.findFirst({ where: { tenantId: a.tenantId, code: branchCode.toUpperCase(), deletedAt: null }, select: { id: true } });
      if (!b) return { error: `Không có chi nhánh mã ${branchCode}` };
      if (!AccessService.canAccessBranch(a, b.id)) return { error: 'Bạn không xem được chi nhánh này' };
      branchId = b.id;
    }
    const r = await this.reports.garageReport(a, { from, to, branchId });
    return {
      period: r.period,
      note: 'roRevenue = doanh thu đơn đã giao trong kỳ; collected = tiền thực thu; expense = phiếu chi; netCash = thu − chi; grossProfit null = không có quyền xem giá vốn',
      summary: r.summary,
      branchComparison: r.branchComparison,
    };
  }

  private async slowStock(a: Access, days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const branchIds = a.branchIds === 'ALL' ? (await this.prisma.branch.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, select: { id: true } })).map((b) => b.id) : a.branchIds;
    const rows = await this.prisma.$queryRaw<{ code: string; name: string; branch: string; qty: Prisma.Decimal; last_sale: Date | null; first_in: Date | null; cost: bigint; price: bigint; oldest_mfg: Date | null }[]>`
      SELECT p.code, p.name, b.code AS branch, s.quantity AS qty, p.cost_price AS cost, p.sale_price AS price,
        (SELECT MAX(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.branch_id = s.branch_id AND m.kind = 'XUAT_BAN') AS last_sale,
        (SELECT MIN(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.branch_id = s.branch_id) AS first_in,
        (SELECT MIN(l.mfg_date) FROM stock_lots l WHERE l.product_id = p.id AND l.branch_id = s.branch_id AND l.qty_left > 0) AS oldest_mfg
      FROM stock_levels s
      JOIN products p ON p.id = s.product_id AND p.deleted_at IS NULL
      JOIN branches b ON b.id = s.branch_id
      WHERE p.tenant_id = ${a.tenantId}::uuid AND s.quantity > 0 AND s.branch_id = ANY(${branchIds}::uuid[])
        AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.id AND m.branch_id = s.branch_id AND m.kind = 'XUAT_BAN' AND m.created_at >= ${since})
      ORDER BY COALESCE((SELECT MAX(m.created_at) FROM stock_movements m WHERE m.product_id = p.id AND m.branch_id = s.branch_id AND m.kind = 'XUAT_BAN'), '1970-01-01') ASC, s.quantity DESC
      LIMIT 40`;
    const cost = AccessService.has(a, 'cost.view');
    return {
      days,
      count: rows.length,
      note: 'lastSale null = chưa từng xuất bán ở chi nhánh này',
      items: rows.map((r) => ({
        code: r.code,
        name: r.name,
        branch: r.branch,
        qty: num(r.qty),
        lastSale: vnDate(r.last_sale),
        inStockSince: vnDate(r.first_in),
        oldestLotDate: vnDate(r.oldest_mfg),
        stockValueAtSalePrice: Math.round(num(r.qty) * num(r.price)),
        ...(cost ? { stockValueAtCost: Math.round(num(r.qty) * num(r.cost)) } : {}),
      })),
    };
  }

  private async maintenanceOverdue(a: Access, months: number) {
    const before = new Date(Date.now() - months * 30.44 * 86_400_000);
    const branchIds = a.branchIds === 'ALL' ? null : a.branchIds;
    const rows = await this.prisma.$queryRaw<{ plate: string; make: string | null; model: string | null; name: string | null; phone: string | null; last_at: Date; km: number | null; code: string; branch: string }[]>`
      WITH last AS (
        SELECT DISTINCT ON (o.vehicle_id) o.vehicle_id, COALESCE(o.delivered_at, o.completed_at, o.received_at) AS last_at, o.odometer_km AS km, o.code, o.branch_id
        FROM repair_orders o
        WHERE o.tenant_id = ${a.tenantId}::uuid AND o.vehicle_id IS NOT NULL AND o.status <> 'HUY'
        ORDER BY o.vehicle_id, COALESCE(o.delivered_at, o.completed_at, o.received_at) DESC
      )
      SELECT v.plate_no AS plate, v.make, v.model, c.name, c.phone, l.last_at, l.km, l.code, b.code AS branch
      FROM last l
      JOIN vehicles v ON v.id = l.vehicle_id AND v.deleted_at IS NULL
      JOIN branches b ON b.id = l.branch_id
      LEFT JOIN vehicle_ownerships w ON w.vehicle_id = v.id AND w.to_date IS NULL
      LEFT JOIN customers c ON c.id = w.customer_id AND c.deleted_at IS NULL
      WHERE l.last_at < ${before} AND (${branchIds}::uuid[] IS NULL OR l.branch_id = ANY(${branchIds}::uuid[]))
      ORDER BY l.last_at ASC
      LIMIT 40`;
    return {
      months,
      count: rows.length,
      items: rows.map((r) => ({
        plate: formatPlate(r.plate),
        vehicle: [r.make, r.model].filter(Boolean).join(' ') || null,
        customer: r.name,
        phone: r.phone,
        lastVisit: vnDate(r.last_at),
        lastKm: r.km,
        lastOrder: r.code,
        branch: r.branch,
      })),
    };
  }
}
