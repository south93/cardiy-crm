/**
 * Sổ nhập liệu (giống sheet "NHẬP LIỆU XUẤT" garage đang dùng): theo kỳ & chi nhánh, mỗi dòng hàng của đơn đã hoàn thành
 * là một dòng (dòng đầu đơn ghi biển số, hình thức thanh toán, số đã thu TM / CK, công nợ), xen các lần thu tiền khác ngày
 * giao xe, phiếu thu / chi của sổ quỹ; hai cột tồn quỹ tiền mặt / ngân hàng luỹ kế.
 * Phiếu thu / chi và tồn quỹ chỉ có khi người xem có quyền finance.view.
 */
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { formatPlate } from '@cardiy/shared';
import type { PaymentMethod } from '@prisma/client';
import { AccessService, type Access } from '../auth/access.service';
import { categoryLabel } from '../finance/finance-rules';
import { PrismaService } from '../prisma/prisma.service';

const VN = 7 * 3_600_000;
const num = (v: bigint | number | null | undefined) => Number(v ?? 0);
const vnDay = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(0, 10);
const METHOD_SHORT: Record<PaymentMethod, string> = { TIEN_MAT: 'TM', CHUYEN_KHOAN: 'CK', THE: 'THẺ', BAO_HIEM: 'BẢO HIỂM' };
/** Quỹ tiền mặt / ngân hàng (chuyển khoản, thẻ, bảo hiểm chuyển) */
const fundOf = (m: PaymentMethod): 'tm' | 'nh' => (m === 'TIEN_MAT' ? 'tm' : 'nh');

export interface JournalRow {
  at: string;
  code: string;
  orderId: string | null;
  plate: string | null;
  customer: string;
  group: string;
  productCode: string | null;
  name: string;
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
  payment: string | null;
  advisor: string | null;
  technician: string | null;
  thuTm: number | null;
  thuCk: number | null;
  congNo: number | null;
  chiTm: number | null;
  chiCk: number | null;
  fundTm: number | null;
  fundNh: number | null;
  note: string | null;
  branch: string;
}

@Injectable()
export class JournalService {
  constructor(private readonly prisma: PrismaService) {}

  async journal(a: Access, q: { from?: string; to?: string; branchId?: string }) {
    if (q.branchId && !AccessService.canAccessBranch(a, q.branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    const today = vnDay(new Date());
    const from = q.from ?? `${today.slice(0, 8)}01`;
    const to = q.to ?? today;
    const start = new Date(new Date(`${from}T00:00:00.000Z`).getTime() - VN);
    const end = new Date(new Date(`${to}T00:00:00.000Z`).getTime() - VN + 86_400_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new BadRequestException('Khoảng ngày không hợp lệ');
    if (end.getTime() - start.getTime() > 366 * 86_400_000) throw new BadRequestException('Xuất tối đa 1 năm mỗi lần');
    const allBranches = await this.prisma.branch.findMany({ where: { tenantId: a.tenantId }, select: { id: true, code: true } });
    const branchIds = q.branchId ? [q.branchId] : a.branchIds === 'ALL' ? allBranches.map((b) => b.id) : a.branchIds;
    const bcode = new Map(allBranches.map((b) => [b.id, b.code]));
    const seesFund = AccessService.has(a, 'finance.view');
    const range = { gte: start, lt: end };

    const [orders, payments, entries, catCodes, categories] = await Promise.all([
      this.prisma.repairOrder.findMany({
        where: { tenantId: a.tenantId, branchId: { in: branchIds }, status: { in: ['HOAN_THANH', 'DA_GIAO'] }, OR: [{ deliveredAt: range }, { deliveredAt: null, completedAt: range }] },
        include: {
          items: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { code: true, categoryId: true } } } },
          adjustments: { orderBy: { sortOrder: 'asc' } },
          customer: { select: { name: true, phone: true } },
          vehicle: { select: { plateNo: true } },
          payments: { where: { voidedAt: null } },
        },
        take: 5000,
      }),
      this.prisma.payment.findMany({
        where: { tenantId: a.tenantId, voidedAt: null, paidAt: range, order: { branchId: { in: branchIds } } },
        include: { order: { select: { id: true, code: true, status: true, branchId: true, deliveredAt: true, completedAt: true, customer: { select: { name: true, phone: true } }, vehicle: { select: { plateNo: true } } } } },
        orderBy: { paidAt: 'asc' },
      }),
      seesFund ? this.prisma.cashEntry.findMany({ where: { tenantId: a.tenantId, voidedAt: null, occurredAt: range, branchId: { in: branchIds } }, orderBy: { occurredAt: 'asc' } }) : Promise.resolve([]),
      this.prisma.productCategoryCode.findMany({ where: { tenantId: a.tenantId } }),
      this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId }, select: { id: true, name: true } }),
    ]);
    const groupOf = new Map(categories.map((c) => [c.id, c.name]));
    for (const c of catCodes) groupOf.set(c.categoryId, c.code);

    // Tên nhân viên: CVDV / KTV (membership) và người lập phiếu (user)
    const memberIds = [...new Set(orders.flatMap((o) => [o.advisorId, o.technicianId, ...o.items.map((i) => i.technicianId)]).filter((x): x is string => !!x))];
    const userIds = [...new Set([...payments.map((p) => p.createdBy), ...entries.map((e) => e.createdBy)].filter((x): x is string => !!x))];
    const [members, users] = await Promise.all([
      this.prisma.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { fullName: true } } } }),
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }),
    ]);
    const mname = new Map(members.map((m) => [m.id, m.user.fullName]));
    const uname = new Map(users.map((u) => [u.id, u.fullName]));
    const who = (c: { name: string; phone: string | null }) => (c.phone ? `${c.name} - ${c.phone}` : c.name);

    // Tồn quỹ đầu kỳ: mọi phiếu thu tiền đơn + phiếu thu / chi trước ngày bắt đầu
    const fund = { tm: 0, nh: 0 };
    if (seesFund) {
      const [pb, eb] = await Promise.all([
        this.prisma.payment.groupBy({ by: ['method'], where: { tenantId: a.tenantId, voidedAt: null, paidAt: { lt: start }, order: { branchId: { in: branchIds } } }, _sum: { amount: true } }),
        this.prisma.cashEntry.groupBy({ by: ['method', 'type'], where: { tenantId: a.tenantId, voidedAt: null, occurredAt: { lt: start }, branchId: { in: branchIds } }, _sum: { amount: true } }),
      ]);
      for (const p of pb) fund[fundOf(p.method)] += num(p._sum.amount);
      for (const e of eb) fund[fundOf(e.method)] += (e.type === 'THU' ? 1 : -1) * num(e._sum.amount);
    }
    const opening = { ...fund };

    type Ev = { at: Date; sort: number; rows: Omit<JournalRow, 'fundTm' | 'fundNh'>[]; tm: number; nh: number };
    const events: Ev[] = [];
    const attributed = new Set<string>();
    for (const o of orders) {
      const at = o.deliveredAt ?? o.completedAt ?? o.receivedAt;
      const day = vnDay(at);
      // Tiền thu cùng ngày giao xe ghi ngay trên dòng đầu của đơn; thu ngày khác là dòng thu riêng
      const sameDay = o.payments.filter((p) => p.paidAt >= start && p.paidAt < end && vnDay(p.paidAt) === day);
      for (const p of sameDay) attributed.add(p.id);
      const paidByEndOfDay = o.payments.filter((p) => vnDay(p.paidAt) <= day).reduce((s, p) => s + num(p.amount), 0);
      const congNo = Math.max(0, num(o.total) - paidByEndOfDay);
      const tm = sameDay.filter((p) => fundOf(p.method) === 'tm').reduce((s, p) => s + num(p.amount), 0);
      const nh = sameDay.filter((p) => fundOf(p.method) === 'nh').reduce((s, p) => s + num(p.amount), 0);
      const methods = [...new Set(sameDay.map((p) => METHOD_SHORT[p.method]))];
      const payment = [...methods, ...(congNo > 0 ? ['CÔNG NỢ'] : [])].join(' + ') || null;
      const customer = who(o.customer);
      const advisor = o.advisorId ? (mname.get(o.advisorId) ?? null) : null;
      const orderTech = o.technicianId ? (mname.get(o.technicianId) ?? null) : null;
      const base = { at: at.toISOString(), code: o.code, orderId: o.id, customer, advisor, branch: bcode.get(o.branchId) ?? '', chiTm: null, chiCk: null };
      const rows: Ev['rows'] = [];
      let sum = 0;
      for (const it of o.items) {
        sum += num(it.amount);
        rows.push({
          ...base,
          plate: null,
          group: it.product?.categoryId ? (groupOf.get(it.product.categoryId) ?? '') : it.kind === 'DICH_VU' ? 'DV' : '',
          productCode: it.product?.code ?? null,
          name: it.name,
          qty: Number(it.quantity),
          unitPrice: num(it.unitPrice),
          amount: num(it.amount),
          payment: null,
          technician: it.technicianName ?? (it.technicianId ? (mname.get(it.technicianId) ?? null) : orderTech),
          thuTm: null,
          thuCk: null,
          congNo: null,
          note: null,
        });
      }
      for (const adj of o.adjustments) {
        sum += num(adj.amount);
        rows.push({ ...base, plate: null, group: 'KHAC', productCode: null, name: adj.label, qty: null, unitPrice: null, amount: num(adj.amount), payment: null, technician: null, thuTm: null, thuCk: null, congNo: null, note: null });
      }
      const rest = num(o.total) - sum;
      if (rest !== 0) rows.push({ ...base, plate: null, group: 'KHAC', productCode: null, name: rest < 0 ? 'Giảm giá đơn' : 'VAT / phụ thu đơn', qty: null, unitPrice: null, amount: rest, payment: null, technician: null, thuTm: null, thuCk: null, congNo: null, note: null });
      if (!rows.length) rows.push({ ...base, plate: null, group: '', productCode: null, name: o.request ?? 'Đơn hàng', qty: null, unitPrice: null, amount: num(o.total), payment: null, technician: orderTech, thuTm: null, thuCk: null, congNo: null, note: null });
      // Dòng đầu đơn: biển số, thanh toán, số đã thu, công nợ, ghi chú
      Object.assign(rows[0]!, { plate: o.vehicle ? `BS: ${formatPlate(o.vehicle.plateNo)}` : null, payment, thuTm: tm || null, thuCk: nh || null, congNo: congNo || null, note: o.note });
      events.push({ at, sort: 0, rows, tm, nh });
    }

    for (const p of payments) {
      if (attributed.has(p.id)) continue;
      const o = p.order;
      const done = o.deliveredAt ?? o.completedAt;
      const label = !done || p.paidAt < done ? `Thu cọc đơn ${o.code}` : `Thu nợ đơn ${o.code}`;
      const tm = fundOf(p.method) === 'tm' ? num(p.amount) : 0;
      const nh = num(p.amount) - tm;
      events.push({
        at: p.paidAt,
        sort: 1,
        tm,
        nh,
        rows: [
          {
            at: p.paidAt.toISOString(),
            code: o.code,
            orderId: o.id,
            plate: o.vehicle ? `BS: ${formatPlate(o.vehicle.plateNo)}` : null,
            customer: who(o.customer),
            group: 'THU',
            productCode: null,
            name: `${label}${p.note ? ` · ${p.note}` : ''}`,
            qty: null,
            unitPrice: null,
            amount: null,
            payment: METHOD_SHORT[p.method],
            advisor: p.createdBy ? (uname.get(p.createdBy) ?? null) : null,
            technician: null,
            thuTm: tm || null,
            thuCk: nh || null,
            congNo: null,
            chiTm: null,
            chiCk: null,
            note: null,
            branch: bcode.get(o.branchId) ?? '',
          },
        ],
      });
    }

    for (const e of entries) {
      const sign = e.type === 'THU' ? 1 : -1;
      const amt = num(e.amount);
      const isTm = fundOf(e.method) === 'tm';
      events.push({
        at: e.occurredAt,
        sort: 2,
        tm: isTm ? sign * amt : 0,
        nh: isTm ? 0 : sign * amt,
        rows: [
          {
            at: e.occurredAt.toISOString(),
            code: e.code,
            orderId: null,
            plate: null,
            customer: e.counterparty ?? '',
            group: e.type,
            productCode: null,
            name: `${categoryLabel(e.category)}${e.note ? `: ${e.note}` : ''}`,
            qty: null,
            unitPrice: null,
            amount: null,
            payment: METHOD_SHORT[e.method],
            advisor: e.createdBy ? (uname.get(e.createdBy) ?? null) : null,
            technician: null,
            thuTm: e.type === 'THU' && isTm ? amt : null,
            thuCk: e.type === 'THU' && !isTm ? amt : null,
            congNo: null,
            chiTm: e.type === 'CHI' && isTm ? amt : null,
            chiCk: e.type === 'CHI' && !isTm ? amt : null,
            note: null,
            branch: bcode.get(e.branchId) ?? '',
          },
        ],
      });
    }

    events.sort((x, y) => x.at.getTime() - y.at.getTime() || x.sort - y.sort);
    const rows: JournalRow[] = [];
    for (const ev of events) {
      fund.tm += ev.tm;
      fund.nh += ev.nh;
      ev.rows.forEach((r, i) => rows.push({ ...r, fundTm: seesFund && i === 0 ? fund.tm : null, fundNh: seesFund && i === 0 ? fund.nh : null }));
    }
    const sum = (k: keyof JournalRow) => rows.reduce((s, r) => s + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0);
    return {
      from,
      to,
      branch: q.branchId ? (bcode.get(q.branchId) ?? null) : null,
      seesFund,
      orders: orders.length,
      opening: seesFund ? opening : null,
      closing: seesFund ? { tm: fund.tm, nh: fund.nh } : null,
      totals: { amount: sum('amount'), thuTm: sum('thuTm'), thuCk: sum('thuCk'), congNo: sum('congNo'), chiTm: sum('chiTm'), chiCk: sum('chiCk') },
      rows,
    };
  }
}
