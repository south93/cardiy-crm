import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { originFromName, searchKey } from '@cardiy/shared';
import { Prisma } from '@prisma/client';
import type { Access } from '../../auth/access.service';
import { AuditService } from '../../audit/audit.service';
import { customerCode, reserveNumbers } from '../../crm/counters';
import { customerSearchText } from '../../crm/customers.service';
import { ensureDefaultCategories } from '../../inventory/inventory.service';
import { applyMovement } from '../../inventory/stock';
import { PrismaService } from '../../prisma/prisma.service';
import {
  analyzeCustomers,
  analyzeVehicles,
  classifyPlate,
  importPhone,
  looksLikeCompany,
  mapSource,
  parseDate,
  parseMoney,
  splitPlates,
  type ExistingData,
  type Issue,
  type PlannedCustomer,
} from '../appsheet';
import { loadExistingData, writeCustomerPlan } from '../imports.service';
import { callDone, cashCategory, isLotProduct, itemKind, mapBranch, orderTime, ownerKey, parseNumber, parseVnDateTime, paymentMethod, slotStart, vnDate } from './legacy-rules';
import { columns, LEGACY_SHEETS, readLegacyWorkbook, type LegacySheet, type LegacyWorkbook, type SheetTable } from './reader';

type Tx = Prisma.TransactionClient;

export const LEGACY_STEPS = ['NCC', 'KHACH_HANG', 'XE', 'SAN_PHAM', 'TON_KHO', 'DON_HANG', 'THU_CHI', 'LICH_SUA_CHUA', 'LICH_GOI'] as const;
export type LegacyStep = (typeof LEGACY_STEPS)[number];
export const STEP_LABEL: Record<LegacyStep, string> = {
  NCC: 'Nhà cung cấp',
  KHACH_HANG: 'Khách hàng',
  XE: 'Xe',
  SAN_PHAM: 'Sản phẩm, dịch vụ',
  TON_KHO: 'Tồn kho đầu kỳ & lô',
  DON_HANG: 'Đơn hàng cũ',
  THU_CHI: 'Phiếu thu chi cũ',
  LICH_SUA_CHUA: 'Lịch hẹn sắp tới',
  LICH_GOI: 'Cuộc gọi chăm sóc còn mở',
};
/** Sheet bắt buộc phải có trong file */
const REQUIRED: LegacySheet[] = ['KHACH_HANG', 'XE', 'SAN_PHAM', 'DON_HANG', 'DON_HANG_CT'];

export interface LegacyIssue {
  sheet: string;
  row: number;
  level: Issue['level'];
  message: string;
  value?: string;
}

interface StepProgress {
  status: 'CHO' | 'DANG' | 'XONG';
  created: number;
  skipped: number;
}
interface Progress {
  steps: Partial<Record<LegacyStep, StepProgress>>;
  heartbeat?: string;
}

const CHUNK = 500;
/** Số vấn đề tối đa lưu lại (đủ để rà soát; tải CSV) */
const MAX_ISSUES = 20_000;
/** Lần nhập đang chạy mà không cập nhật tiến độ quá thời gian này coi như bị ngắt (khởi động lại máy chủ), cho chạy tiếp */
const STALE_MS = 10 * 60_000;
/** Cuộc gọi hẹn quá lâu (trước ngày chuyển) thì không tạo việc chăm sóc */
const CALL_LOOKBACK_DAYS = 30;

const chunks = <T>(arr: T[], size = CHUNK) => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size));
const big = (n: number) => BigInt(Math.round(n));
/** Mã hàng theo luật của CRM (chữ, số, . _ - /): ký tự khác đổi thành "-" để sửa sản phẩm trên màn hình không bị lỗi */
const productCode = (raw: string) =>
  raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'D')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._\-/]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Đổi tên cột snake_case của file xlsx sang tên cột bộ phân tích khách / xe đã dùng; cột khác đổi thành tên trơ để không khớp nhầm */
function renamed(t: SheetTable, map: Record<string, string>, transform?: (h: string, v: string) => string) {
  const headers = t.headers.map((h, i) => map[h.trim().toLowerCase()] ?? `_cot_${i}`);
  const src = t.headers.map((h) => h.trim().toLowerCase());
  const rows = transform ? t.rows.map((r) => r.map((v, i) => transform(src[i]!, v ?? ''))) : t.rows;
  return { headers, rows };
}
const CUSTOMER_HEADERS: Record<string, string> = {
  ten_kh: 'Tên khách hàng',
  dien_thoai: 'Điện thoại',
  thong_tin_kh: 'Thông tin khách hàng',
  dia_chi: 'Địa chỉ',
  mail: 'Email',
  dai_dien: 'Đại diện',
  chuc_vu: 'Chức vụ',
  mst: 'MST',
  stk: 'STK',
  ten_nh: 'Ngân hàng',
  ngay_tao: 'Ngày tạo',
  // Công nợ chuyển sang = số còn phải thu trên AppSheet (âm = khách trả trước)
  phai_thu_kh: 'Công nợ ban đầu',
  ghi_chu: 'Ghi chú',
  nguon_kh: 'Nguồn khách hàng',
  chi_nhanh: 'Chi nhánh',
};
const VEHICLE_HEADERS: Record<string, string> = {
  thong_tin_kh: 'Thông tin khách hàng',
  bien_so: 'Biển số',
  hang_xe: 'Hãng xe',
  dong_xe: 'Dòng xe',
  doi_xe: 'Đời xe',
  mau_xe: 'Màu xe',
  so_vin: 'Số VIN',
  size_lop: 'Size lốp',
  km_chay: 'Số km',
  nhien_lieu: 'Nhiên liệu',
  hop_so: 'Hộp số',
  ghi_chu: 'Ghi chú',
  ngay_tao: 'Ngày tạo',
};
const plateOf = (raw: string) => {
  const p = classifyPlate(raw);
  return p.kind === 'text' ? null : p.plateNo;
};
const isWalkIn = (name: string) => searchKey(name).startsWith('khach le');

@Injectable()
export class LegacyImportService {
  private readonly logger = new Logger(LegacyImportService.name);
  private readonly dir = join(tmpdir(), 'cardiy-nhap-appsheet');
  /** Lần nhập đang chạy trong tiến trình này */
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertGarage(a: Access) {
    if (a.tenantType !== 'GARAGE') throw new ForbiddenException('Chỉ garage chuyển dữ liệu AppSheet');
  }
  private filePath(id: string) {
    return join(this.dir, `${id}.xlsx`);
  }

  // ---------------------------------------------------------------- Xem trước

  async preview(a: Access, file: { buffer: Buffer; originalname: string } | undefined, ip?: string) {
    this.assertGarage(a);
    if (!file?.buffer?.length) throw new BadRequestException('Chưa chọn file');
    if (!/\.xlsx$/i.test(file.originalname) || file.buffer.subarray(0, 2).toString() !== 'PK')
      throw new BadRequestException('Cần file Excel .xlsx tải từ AppSheet (Google Sheets → Tệp → Tải xuống → .xlsx)');
    let wb: LegacyWorkbook;
    try {
      wb = await readLegacyWorkbook(file.buffer);
    } catch {
      throw new BadRequestException('Không đọc được file Excel');
    }
    const missing = REQUIRED.filter((s) => !wb[s]?.rows.length);
    if (missing.length) throw new BadRequestException(`File thiếu sheet: ${missing.join(', ')}`);

    const branches = await this.branchMap(a.tenantId);
    const missingBranches = ['CN1', 'CN2', 'CN3'].filter((c) => !branches.has(c));
    if (missingBranches.length) throw new BadRequestException(`CRM chưa có chi nhánh ${missingBranches.join(', ')}: tạo chi nhánh trước khi nhập`);

    const { summary, issues } = await this.analyze(a.tenantId, wb);
    const id = randomUUID();
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.filePath(id), file.buffer);
    await this.prisma.legacyImport.create({
      data: {
        id,
        tenantId: a.tenantId,
        fileName: file.originalname.slice(0, 200),
        summary: summary as Prisma.InputJsonValue,
        issues: issues.slice(0, MAX_ISSUES) as unknown as Prisma.InputJsonValue,
        createdBy: a.userId,
      },
    });
    await this.audit.log({
      tenantId: a.tenantId,
      actorId: a.userId,
      action: 'legacy_import.previewed',
      entity: 'legacy_import',
      entityId: id,
      after: { fileName: file.originalname, ...summary.counts },
      ip,
    });
    return this.view(a, id);
  }

  /** Đếm dữ liệu từng sheet & phát hiện vấn đề (chưa ghi gì) */
  private async analyze(tenantId: string, wb: LegacyWorkbook) {
    const issues: LegacyIssue[] = [];
    const existing = await loadExistingData(this.prisma, tenantId);
    const cr = this.analyzeCustomerSheet(wb, existing)?.res ?? null;
    if (cr) issues.push(...this.sheetIssues('KHACH_HANG', wb.KHACH_HANG!, cr.issues));
    const veh = this.vehicleInput(wb);
    const vr = veh ? analyzeVehicles(veh.headers, veh.rows, existing) : null;
    if (vr) issues.push(...this.sheetIssues('XE', wb.XE!, vr.issues));

    const orders = this.orderRows(wb, issues);
    const cash = this.cashRows(wb, issues);
    const products = this.productRows(wb, issues);
    const counts = {
      suppliers: wb.NCC?.rows.filter((r) => columns(wb.NCC!)(r, 'ncc')).length ?? 0,
      customers: cr?.summary.newCustomers ?? 0,
      customersMerged: cr?.summary.mergedRows ?? 0,
      // Biển đã có trong sheet khách (tạo ở bước khách) thì bước xe chỉ bổ sung thông tin
      vehicles: new Set([...(cr?.plan.newVehicles ?? []), ...(vr?.plan.newVehicles ?? [])].map((v) => v.plateNo)).size,
      products: products.length,
      lotProducts: products.filter((p) => p.trackLots).length,
      stockRows: wb.TON_KHO?.rows.length ?? 0,
      lots: wb.LO_DATE?.rows.filter((r) => parseNumber(columns(wb.LO_DATE!)(r, 'sl_trong_kho')) > 0).length ?? 0,
      orders: orders.length,
      orderItems: orders.reduce((s, o) => s + o.lines.length, 0),
      openOrders: orders.filter((o) => o.open).length,
      cashEntries: cash.length,
      bookings: this.bookingRows(wb, issues).length,
      calls: this.callRows(wb, issues).length,
    };
    const sheets = Object.fromEntries(LEGACY_SHEETS.map((s) => [s, wb[s]?.rows.length ?? 0]));
    return { summary: { sheets, counts, errors: issues.filter((i) => i.level === 'error').length, warnings: issues.filter((i) => i.level === 'warning').length }, issues };
  }

  private sheetIssues(sheet: LegacySheet, t: SheetTable, list: Issue[]): LegacyIssue[] {
    // Bộ phân tích đánh số dòng = vị trí + 2; đổi về đúng số dòng trong file (đã bỏ dòng trống)
    return list.map((i) => ({ sheet, row: t.lines[i.row - 2] ?? i.row, level: i.level, message: i.message, value: i.value }));
  }

  private customerInput(wb: LegacyWorkbook) {
    if (!wb.KHACH_HANG) return null;
    const base = renamed(wb.KHACH_HANG, CUSTOMER_HEADERS, (h, v) => (h === 'chi_nhanh' ? (mapBranch(v) ?? '') : v));
    // Sheet khách không có biển số: lấy từ sheet XE theo "Tên - SĐT" (thong_tin_kh) để khách không SĐT vẫn nhận diện được theo xe
    const platesBy = new Map<string, string[]>();
    if (wb.XE) {
      const x = columns(wb.XE);
      for (const r of wb.XE.rows) {
        const k = searchKey(x(r, 'thong_tin_kh'));
        if (k && x(r, 'bien_so')) platesBy.set(k, [...(platesBy.get(k) ?? []), x(r, 'bien_so')]);
      }
    }
    const k = columns(wb.KHACH_HANG);
    return { headers: [...base.headers, 'Biển số'], rows: base.rows.map((r, i) => [...r, (platesBy.get(searchKey(k(wb.KHACH_HANG!.rows[i]!, 'thong_tin_kh'))) ?? []).join(', ')]) };
  }
  /**
   * Phân tích khách như bộ nhập khách / xe; thêm khách SĐT sai và không có xe nhưng còn công nợ (bộ phân tích cũ bỏ qua dòng này):
   * vẫn tạo khách không SĐT để giữ đúng số công nợ chuyển sang. `done`: mã dòng đã tạo ở lần nhập trước.
   */
  private analyzeCustomerSheet(wb: LegacyWorkbook, existing: ExistingData, done: Set<string> = new Set()) {
    const input = this.customerInput(wb);
    if (!input) return null;
    const res = analyzeCustomers(input.headers, input.rows, existing);
    const t = wb.KHACH_HANG!;
    const c = columns(t);
    const extra: { legacyId: string; customer: PlannedCustomer }[] = [];
    input.rows.forEach((r, i) => {
      const raw = t.rows[i]!;
      const debt = parseMoney(c(raw, 'phai_thu_kh'));
      const plates = r[r.length - 1] ?? '';
      if (!debt || importPhone(c(raw, 'dien_thoai')) || splitPlates(plates).some((x) => classifyPlate(x).kind !== 'text')) return;
      const name = c(raw, 'ten_kh') || c(raw, 'thong_tin_kh').split(' - ')[0]?.trim() || '';
      const legacyId = c(raw, 'id') || `dong-${t.lines[i]}`;
      if (!name || done.has(legacyId)) return;
      extra.push({
        legacyId,
        customer: {
          ref: `cong-no-${legacyId}`,
          id: randomUUID(),
          name: clip(name, 200),
          phone: null,
          type: looksLikeCompany(name) ? 'COMPANY' : 'PERSON',
          email: null,
          address: c(raw, 'dia_chi') || null,
          taxCode: c(raw, 'mst') || null,
          representative: c(raw, 'dai_dien') || null,
          note: [c(raw, 'ghi_chu'), c(raw, 'dien_thoai') ? `SĐT cũ không hợp lệ: ${c(raw, 'dien_thoai')}` : ''].filter(Boolean).join('\n') || null,
          source: mapSource(c(raw, 'nguon_kh')),
          branchCode: mapBranch(c(raw, 'chi_nhanh')),
          createdAt: parseDate(c(raw, 'ngay_tao')),
          openingDebt: debt,
        },
      });
    });
    res.plan.newCustomers.push(...extra.map((x) => x.customer));
    res.summary.newCustomers += extra.length;
    // Dòng này đã được tạo khách: bỏ thông báo "bỏ qua" tương ứng
    const kept = new Set(extra.map((x) => x.customer.name));
    res.issues = res.issues.filter((iss) => !(iss.level === 'error' && /không có biển số: bỏ qua/.test(iss.message) && [...kept].some((n) => iss.message.includes(`(${n})`))));
    return { res, extra };
  }

  private vehicleInput(wb: LegacyWorkbook) {
    if (!wb.XE) return null;
    // "Khách lẻ - …" không phải chủ xe thật: nhập xe chưa có chủ
    return renamed(wb.XE, VEHICLE_HEADERS, (h, v) => (h === 'thong_tin_kh' && isWalkIn(v) ? '' : v));
  }

  // ---------------------------------------------------------------- Đọc từng sheet thành dữ liệu cần ghi

  private productRows(wb: LegacyWorkbook, issues: LegacyIssue[]) {
    const t = wb.SAN_PHAM;
    if (!t) return [];
    const c = columns(t);
    const seen = new Set<string>();
    const out: {
      code: string;
      name: string;
      kind: 'DICH_VU' | 'PHU_TUNG';
      brand: string | null;
      unit: string | null;
      salePrice: number;
      costPrice: number;
      minStock: number | null;
      trackLots: boolean;
      group: string | null;
      subgroup: string | null;
      note: string | null;
    }[] = [];
    t.rows.forEach((r, i) => {
      const line = t.lines[i]!;
      const code = productCode(c(r, 'ma_sp'));
      const name = c(r, 'ten_sp') || code;
      if (!code) {
        if (name) issues.push({ sheet: 'SAN_PHAM', row: line, level: 'error', message: 'Sản phẩm không có mã: bỏ qua', value: name });
        return;
      }
      if (!/^[A-Z0-9._\-/]+$/.test(code)) {
        issues.push({ sheet: 'SAN_PHAM', row: line, level: 'error', message: 'Mã sản phẩm có ký tự không hợp lệ: bỏ qua', value: code });
        return;
      }
      if (seen.has(code)) {
        issues.push({ sheet: 'SAN_PHAM', row: line, level: 'warning', message: `Mã ${code} lặp lại: giữ dòng đầu`, value: code });
        return;
      }
      seen.add(code);
      const kind = itemKind(c(r, 'loai_hang'));
      const salePrice = Math.max(0, parseNumber(c(r, 'gia_ban')));
      if (!salePrice) issues.push({ sheet: 'SAN_PHAM', row: line, level: 'info', message: `${code}: chưa có giá bán (nhập 0, sửa sau)`, value: code });
      const group = c(r, 'nhom_hang') || null;
      const sub = c(r, 'nhom_hang_1');
      const minStock = parseNumber(c(r, 'ton_min'));
      out.push({
        code,
        name: clip(name, 200),
        kind,
        brand: c(r, 'hang') || null,
        unit: c(r, 'dvt') ? clip(c(r, 'dvt'), 20) : null,
        salePrice,
        costPrice: Math.max(0, parseNumber(c(r, 'gia_nhap_ht')) || parseNumber(c(r, 'gia_nhap_tay'))),
        minStock: kind === 'PHU_TUNG' && minStock > 0 ? minStock : null,
        trackLots: kind === 'PHU_TUNG' && isLotProduct(`${c(r, 'loai_hang')} ${c(r, 'phan_loai')}`),
        group: group ? clip(group, 80) : null,
        subgroup: group && sub && searchKey(sub) !== searchKey(group) ? clip(sub, 80) : null,
        note: c(r, 'ghi_chu') || null,
      });
    });
    return out;
  }

  private orderRows(wb: LegacyWorkbook, issues: LegacyIssue[]) {
    const t = wb.DON_HANG;
    const ct = wb.DON_HANG_CT;
    if (!t || !ct) return [];
    const c = columns(t);
    const d = columns(ct);
    const linesByOrder = new Map<string, { line: number; row: string[] }[]>();
    ct.rows.forEach((r, i) => {
      const id = d(r, 'id_dh');
      if (!id || searchKey(d(r, 'xoa')) === 'xoa') return;
      linesByOrder.set(id, [...(linesByOrder.get(id) ?? []), { line: ct.lines[i]!, row: r }]);
    });
    const out: {
      code: string;
      line: number;
      branchCode: string;
      plate: string;
      owner: string;
      at: Date;
      deliveredAt: Date | null;
      km: number | null;
      subtotal: number;
      discount: number;
      total: number;
      open: boolean;
      note: string | null;
      lines: { kind: 'DICH_VU' | 'PHU_TUNG'; code: string; name: string; unit: string | null; qty: number; price: number; amount: number; cost: number; tech: string | null }[];
    }[] = [];
    t.rows.forEach((r, i) => {
      const line = t.lines[i]!;
      const code = c(r, 'id_dh');
      if (!code) return; // dòng AppSheet chưa thành đơn
      const branchCode = mapBranch(c(r, 'chi_nhanh'));
      if (!branchCode) {
        issues.push({ sheet: 'DON_HANG', row: line, level: 'error', message: `Đơn ${code}: chi nhánh "${c(r, 'chi_nhanh')}" không có trên CRM: bỏ qua`, value: code });
        return;
      }
      const at = orderTime(code, c(r, 'ngay_tao'));
      if (!at) {
        issues.push({ sheet: 'DON_HANG', row: line, level: 'error', message: `Đơn ${code}: không có ngày tạo: bỏ qua`, value: code });
        return;
      }
      const lines = (linesByOrder.get(code) ?? []).map(({ row: x }) => {
        const qty = parseNumber(d(x, 'so_luong')) || 1;
        const price = Math.max(0, parseNumber(d(x, 'gia_ban')));
        const amount = Math.max(0, parseNumber(d(x, 'thanh_tien')));
        return {
          kind: itemKind(d(x, 'loai_hang')),
          code: productCode(d(x, 'ma_sp')),
          name: clip(d(x, 'ten_sp') || d(x, 'ma_sp') || 'Hạng mục', 200),
          unit: d(x, 'dvt') ? clip(d(x, 'dvt'), 20) : null,
          qty: Math.round(qty * 100) / 100,
          price,
          amount,
          cost: Math.max(0, parseNumber(d(x, 'gia_von'))),
          tech: d(x, 'ky_thuat') ? clip(d(x, 'ky_thuat'), 80) : null,
        };
      });
      const subtotal = Math.max(0, parseNumber(c(r, 'thanh_tien')));
      const discount = Math.max(0, parseNumber(c(r, 'chiet_khau')));
      const after = c(r, 'thanh_tien_sau_ck');
      const total = Math.max(0, after ? parseNumber(after) : subtotal - discount);
      const linesSum = lines.reduce((s, x) => s + x.amount, 0);
      if (lines.length && Math.abs(linesSum - subtotal) > 1) {
        issues.push({
          sheet: 'DON_HANG',
          row: line,
          level: 'info',
          message: `Đơn ${code}: tổng các dòng ${linesSum.toLocaleString('vi-VN')} khác tiền hàng ${subtotal.toLocaleString('vi-VN')}: giữ tổng của đơn`,
          value: code,
        });
      }
      const open = c(r, 'loai_don').toUpperCase() === 'DAT' || /dang xu ly/.test(searchKey(c(r, 'trang_thai')));
      const km = Math.round(parseNumber(c(r, 'km_chay')));
      out.push({
        code: clip(code, 40),
        line,
        branchCode,
        plate: c(r, 'bien_so'),
        owner: c(r, 'ten_kh'),
        at,
        deliveredAt: parseVnDateTime(c(r, 'Thoi_gian_giao_hang')),
        km: km > 0 && km < 5_000_000 ? km : null,
        subtotal,
        discount: Math.min(discount, subtotal),
        total,
        open,
        note: [c(r, 'ghi_chu'), c(r, 'hinh_thuc_tt') ? `Hình thức TT (AppSheet): ${c(r, 'hinh_thuc_tt')}` : ''].filter(Boolean).join('\n') || null,
        lines,
      });
    });
    return out;
  }

  private cashRows(wb: LegacyWorkbook, issues: LegacyIssue[]) {
    const t = wb.THU_CHI;
    if (!t) return [];
    const c = columns(t);
    const out: {
      code: string;
      type: 'THU' | 'CHI';
      branchCode: string;
      category: string;
      amount: number;
      method: 'TIEN_MAT' | 'CHUYEN_KHOAN';
      counterparty: string | null;
      note: string | null;
      at: Date;
    }[] = [];
    t.rows.forEach((r, i) => {
      const line = t.lines[i]!;
      const code = c(r, 'id_tc');
      const type = c(r, 'loai_phieu').toUpperCase();
      if (!code || (type !== 'THU' && type !== 'CHI')) return;
      const branchCode = mapBranch(c(r, 'chi_nhanh'));
      const amount = Math.abs(parseNumber(c(r, 'thanh_tien')));
      if (!branchCode || !amount) {
        issues.push({ sheet: 'THU_CHI', row: line, level: 'warning', message: `Phiếu ${code}: ${!branchCode ? 'chi nhánh không có trên CRM' : 'số tiền bằng 0'}: bỏ qua`, value: code });
        return;
      }
      // Mã phiếu "PT" + yyMMdd + HHmmss: lấy giờ; không có thì 12:00 ngày ghi nhận / ngày tạo
      const day = parseVnDateTime(c(r, 'ngay_ghi_nhan')) ?? parseVnDateTime(c(r, 'ngay_tao'));
      const m = /^P[TC](\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(code);
      const fromCode = m ? vnDate(2000 + Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : null;
      const at = fromCode && (!day || Math.abs(fromCode.getTime() - day.getTime()) < 86_400_000) ? fromCode : day ? new Date(day.getTime() + 12 * 3600_000) : null;
      if (!at) {
        issues.push({ sheet: 'THU_CHI', row: line, level: 'warning', message: `Phiếu ${code}: không có ngày: bỏ qua`, value: code });
        return;
      }
      const group = c(r, 'phan_nhom');
      out.push({
        code: clip(code, 40),
        type,
        branchCode,
        category: cashCategory(type, group),
        amount,
        method: paymentMethod(c(r, 'hinh_thuc_tt')),
        counterparty: clip(c(r, 'doi_tac') || c(r, 'ten_kh') || c(r, 'ncc'), 200) || null,
        note: clip([group ? `[${group}]` : '', c(r, 'ly_do'), c(r, 'ghi_chu'), c(r, 'id_dh') ? `Đơn ${c(r, 'id_dh')}` : ''].filter(Boolean).join(' '), 2000) || null,
        at,
      });
    });
    return out;
  }

  private today() {
    const now = new Date(Date.now() + 7 * 3600_000);
    return vnDate(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate())!;
  }

  /** Lịch hẹn từ hôm nay trở đi (lịch đã qua thì đơn hàng đã ghi lại việc khách đến) */
  private bookingRows(wb: LegacyWorkbook, issues: LegacyIssue[]) {
    const t = wb.LICH_SUA_CHUA;
    if (!t) return [];
    const c = columns(t);
    const today = this.today();
    const out: { legacyId: string; line: number; branchCode: string; plate: string; at: Date; service: string }[] = [];
    t.rows.forEach((r, i) => {
      const line = t.lines[i]!;
      const day = parseVnDateTime(c(r, 'ngay_hen'));
      if (!day || day < today) return;
      const branchCode = mapBranch(c(r, 'chi_nhanh'));
      if (!branchCode) {
        issues.push({ sheet: 'LICH_SUA_CHUA', row: line, level: 'warning', message: 'Lịch hẹn ở chi nhánh không có trên CRM: bỏ qua', value: c(r, 'chi_nhanh') });
        return;
      }
      const s = slotStart(c(r, 'gio_hen'));
      out.push({
        legacyId: c(r, 'id') || `dong-${line}`,
        line,
        branchCode,
        plate: c(r, 'bien_so'),
        at: new Date(day.getTime() + (s.h * 60 + s.m) * 60_000),
        service: clip(c(r, 'ghi_chu') || 'Lịch hẹn chuyển từ AppSheet', 200),
      });
    });
    return out;
  }

  /** Cuộc gọi chưa xong, hẹn trong 30 ngày gần đây hoặc sắp tới → việc chăm sóc "Khác" (không tự nhắn tin cho khách) */
  private callRows(wb: LegacyWorkbook, _issues: LegacyIssue[]) {
    const t = wb.LICH_GOI;
    if (!t) return [];
    const c = columns(t);
    const from = new Date(this.today().getTime() - CALL_LOOKBACK_DAYS * 86_400_000);
    const out: { legacyId: string; line: number; branchCode: string | null; plate: string; owner: string; due: Date; title: string }[] = [];
    t.rows.forEach((r, i) => {
      const due = parseVnDateTime(c(r, 'ngay_hen'));
      if (!due || due < from || callDone(c(r, 'trang_thai'))) return;
      const title = [c(r, 'loai_goi'), c(r, 'ghi_chu')].filter(Boolean).join(': ') || 'Gọi lại khách (AppSheet)';
      // bien_so dạng "Biển - Tên - SĐT"
      const [plate = '', ...owner] = c(r, 'bien_so').split(' - ');
      out.push({
        legacyId: c(r, 'id') || `dong-${t.lines[i]}`,
        line: t.lines[i]!,
        branchCode: mapBranch(c(r, 'chi_nhanh')),
        plate: plate.trim(),
        owner: owner.join(' - '),
        due,
        title: clip(`${title} [${c(r, 'trang_thai') || 'chưa gọi'}]`, 200),
      });
    });
    return out;
  }

  // ---------------------------------------------------------------- Xem / tải vấn đề

  async view(a: Access, id: string) {
    this.assertGarage(a);
    const x = await this.prisma.legacyImport.findFirst({ where: { id, tenantId: a.tenantId } });
    if (!x) throw new NotFoundException('Không tìm thấy lần nhập');
    const issues = x.issues as unknown as LegacyIssue[];
    const progress = x.progress as unknown as Progress;
    const stale = x.status === 'DANG_NHAP' && !this.running.has(id) && (!progress.heartbeat || Date.now() - Date.parse(progress.heartbeat) > STALE_MS);
    return {
      id: x.id,
      status: stale ? 'LOI' : x.status,
      fileName: x.fileName,
      summary: x.summary,
      steps: LEGACY_STEPS.map((s) => ({ step: s, label: STEP_LABEL[s], ...(progress.steps?.[s] ?? { status: 'CHO', created: 0, skipped: 0 }) })),
      error: stale ? 'Lần nhập bị ngắt giữa chừng (máy chủ khởi động lại?). Bấm "Nhập tiếp" để chạy tiếp các bước còn lại.' : x.error,
      issueCount: issues.length,
      issues: issues.filter((i) => i.level !== 'info').slice(0, 200),
      createdAt: x.createdAt,
      startedAt: x.startedAt,
      finishedAt: x.finishedAt,
    };
  }

  async latest(a: Access) {
    this.assertGarage(a);
    const x = await this.prisma.legacyImport.findFirst({ where: { tenantId: a.tenantId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    return x ? this.view(a, x.id) : null;
  }

  async issuesCsv(a: Access, id: string) {
    this.assertGarage(a);
    const x = await this.prisma.legacyImport.findFirst({ where: { id, tenantId: a.tenantId } });
    if (!x) throw new NotFoundException('Không tìm thấy lần nhập');
    const level = { error: 'Lỗi (bỏ qua)', warning: 'Cần xem lại', info: 'Thông tin' } as const;
    const esc = (s: string | number | undefined) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = (x.issues as unknown as LegacyIssue[]).map((i) => [i.sheet, i.row, level[i.level], i.message, i.value].map(esc).join(','));
    return '﻿' + ['"Sheet","Dòng trong file","Mức","Nội dung","Giá trị"', ...lines].join('\r\n');
  }

  // ---------------------------------------------------------------- Nhập (chạy nền)

  async commit(a: Access, id: string, ip?: string) {
    this.assertGarage(a);
    const v = await this.view(a, id);
    if (v.status === 'XONG') throw new ConflictException('Lần nhập này đã xong');
    if (v.status === 'DANG_NHAP') throw new ConflictException('Lần nhập đang chạy');
    const other = await this.prisma.legacyImport.findFirst({ where: { tenantId: a.tenantId, status: 'DANG_NHAP', NOT: { id } }, select: { id: true } });
    if (other && this.running.has(other.id)) throw new ConflictException('Đang có lần nhập khác chạy');
    let buf: Buffer;
    try {
      buf = await readFile(this.filePath(id));
    } catch {
      throw new ConflictException('File tạm của lần xem trước không còn (máy chủ đã khởi động lại). Hãy tải file lên lại.');
    }
    const locked = await this.prisma.legacyImport.updateMany({
      where: { id, tenantId: a.tenantId, status: { in: ['XEM_TRUOC', 'LOI', 'DANG_NHAP'] } },
      data: { status: 'DANG_NHAP', error: null, startedAt: new Date() },
    });
    if (!locked.count) throw new ConflictException('Lần nhập này đã được thực hiện');
    this.running.add(id);
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'legacy_import.started', entity: 'legacy_import', entityId: id, after: { fileName: v.fileName }, ip });
    // Chạy nền: trả lời ngay, màn hình hỏi tiến độ định kỳ
    void this.run(a, id, buf).finally(() => this.running.delete(id));
    return this.view(a, id);
  }

  /** Chạy lần lượt các bước; bước đã xong (lần chạy trước) thì bỏ qua. Mỗi bước một giao dịch: lỗi giữa bước thì bước đó không ghi gì. */
  async run(a: Access, id: string, buf: Buffer) {
    const tenantId = a.tenantId;
    const x = await this.prisma.legacyImport.findUniqueOrThrow({ where: { id } });
    const progress = (x.progress as unknown as Progress) ?? { steps: {} };
    progress.steps ??= {};
    const issues: LegacyIssue[] = [];
    const save = async (extra: Partial<Prisma.LegacyImportUpdateInput> = {}) => {
      progress.heartbeat = new Date().toISOString();
      await this.prisma.legacyImport.update({ where: { id }, data: { progress: progress as unknown as Prisma.InputJsonValue, ...extra } });
    };
    try {
      const wb = await readLegacyWorkbook(buf);
      for (const step of LEGACY_STEPS) {
        if (progress.steps[step]?.status === 'XONG') continue;
        progress.steps[step] = { status: 'DANG', created: 0, skipped: 0 };
        await save();
        const res = await this.prisma.$transaction((tx) => this.runStep(tx, step, { tenantId, userId: a.userId, importId: id, wb, issues }), { timeout: 20 * 60_000, maxWait: 30_000 });
        progress.steps[step] = { status: 'XONG', ...res };
        await save();
      }
      // Vấn đề tính lại khi nhập (đầy đủ, đúng dữ liệu lúc nhập) thay cho bản xem trước
      await save({ status: 'XONG', finishedAt: new Date(), issues: issues.slice(0, MAX_ISSUES) as unknown as Prisma.InputJsonValue });
      await rm(this.filePath(id), { force: true });
      await this.audit.log({ tenantId, actorId: a.userId, action: 'legacy_import.finished', entity: 'legacy_import', entityId: id, after: progress.steps as unknown as Prisma.InputJsonValue });
    } catch (e) {
      this.logger.error(`Nhập AppSheet ${id} lỗi: ${(e as Error).message}`, (e as Error).stack);
      const cur = Object.entries(progress.steps).find(([, s]) => s?.status === 'DANG');
      if (cur) progress.steps[cur[0] as LegacyStep] = { status: 'CHO', created: 0, skipped: 0 };
      await save({ status: 'LOI', error: clip(`Lỗi ở bước "${cur ? STEP_LABEL[cur[0] as LegacyStep] : '?'}": ${(e as Error).message}`, 1000) }).catch(() => undefined);
    }
  }

  private async runStep(tx: Tx, step: LegacyStep, ctx: StepCtx): Promise<{ created: number; skipped: number }> {
    switch (step) {
      case 'NCC':
        return this.stepSuppliers(tx, ctx);
      case 'KHACH_HANG':
        return this.stepCustomers(tx, ctx);
      case 'XE':
        return this.stepVehicles(tx, ctx);
      case 'SAN_PHAM':
        return this.stepProducts(tx, ctx);
      case 'TON_KHO':
        return this.stepStock(tx, ctx);
      case 'DON_HANG':
        return this.stepOrders(tx, ctx);
      case 'THU_CHI':
        return this.stepCash(tx, ctx);
      case 'LICH_SUA_CHUA':
        return this.stepBookings(tx, ctx);
      case 'LICH_GOI':
        return this.stepCalls(tx, ctx);
    }
  }

  private async branchMap(tenantId: string, db: Tx | PrismaService = this.prisma) {
    return new Map((await db.branch.findMany({ where: { tenantId, deletedAt: null }, select: { id: true, code: true } })).map((b) => [b.code, b.id]));
  }

  private async refs(tx: Tx, tenantId: string, sheet: string) {
    return new Map((await tx.legacyRef.findMany({ where: { tenantId, sheet }, select: { legacyId: true, entityId: true } })).map((r) => [r.legacyId, r.entityId]));
  }
  private async addRefs(tx: Tx, ctx: StepCtx, sheet: string, rows: { legacyId: string; entityId: string }[]) {
    for (const part of chunks(rows)) await tx.legacyRef.createMany({ data: part.map((r) => ({ ...r, tenantId: ctx.tenantId, sheet, importId: ctx.importId })), skipDuplicates: true });
  }

  /** Xe theo biển (kèm chủ hiện tại) và khách theo SĐT đang có trong CRM */
  private async lookups(tx: Tx, tenantId: string) {
    const ex = await loadExistingData(tx, tenantId);
    return {
      vehicleByPlate: (raw: string) => {
        const p = classifyPlate(raw);
        return p.kind === 'text' ? undefined : ex.vehiclesByPlate.get(p.plateNo);
      },
      customerByOwner: (raw: string) => {
        const { phoneDigits } = ownerKey(raw);
        const phone = phoneDigits ? importPhone(phoneDigits) : null;
        return phone ? ex.customersByPhone.get(phone) : undefined;
      },
    };
  }

  // ---------------------------------------------------------------- Các bước

  private async stepSuppliers(tx: Tx, ctx: StepCtx) {
    const t = ctx.wb.NCC;
    if (!t) return { created: 0, skipped: 0 };
    const c = columns(t);
    const done = await this.refs(tx, ctx.tenantId, 'NCC');
    const byName = new Map((await tx.supplier.findMany({ where: { tenantId: ctx.tenantId, deletedAt: null }, select: { id: true, name: true } })).map((s) => [searchKey(s.name), s.id]));
    let created = 0;
    let skipped = 0;
    const refs: { legacyId: string; entityId: string }[] = [];
    for (const [i, r] of t.rows.entries()) {
      const name = clip(c(r, 'ncc'), 200);
      if (!name) continue;
      const legacyId = c(r, 'id') || searchKey(name);
      if (done.has(legacyId)) {
        skipped++;
        continue;
      }
      const same = byName.get(searchKey(name));
      if (same) {
        refs.push({ legacyId, entityId: same });
        ctx.issues.push({ sheet: 'NCC', row: t.lines[i]!, level: 'info', message: `NCC "${name}" đã có trên CRM: không tạo mới, không đổi công nợ`, value: name });
        skipped++;
        continue;
      }
      const code = `NCC${String(await reserveNumbers(tx, ctx.tenantId, 'supplier')).padStart(4, '0')}`;
      const phone = importPhone(c(r, 'sdt')) ?? (c(r, 'sdt') ? clip(c(r, 'sdt'), 20) : null);
      const taxCode = c(r, 'mst') ? clip(c(r, 'mst'), 20) : null;
      const bank = [c(r, 'stk'), c(r, 'ten_nh')].filter(Boolean).join(' – ');
      const note =
        [c(r, 'dai_dien') ? `Đại diện: ${c(r, 'dai_dien')}${c(r, 'chuc_vu') ? ` (${c(r, 'chuc_vu')})` : ''}` : '', bank ? `STK: ${bank}` : '', c(r, 'ghi_chu')].filter(Boolean).join('\n') || null;
      const s = await tx.supplier.create({
        data: {
          tenantId: ctx.tenantId,
          code,
          name,
          phone,
          address: c(r, 'dia_chi') || null,
          taxCode,
          note,
          // Còn phải trả trên AppSheet (âm = đã trả dư)
          openingPayable: big(parseNumber(c(r, 'con_phai_tra'))),
          searchText: `${searchKey(code)} ${searchKey(name, phone, taxCode)}`,
        },
      });
      byName.set(searchKey(name), s.id);
      refs.push({ legacyId, entityId: s.id });
      created++;
    }
    await this.addRefs(tx, ctx, 'NCC', refs);
    return { created, skipped };
  }

  private async stepCustomers(tx: Tx, ctx: StepCtx) {
    const done = await this.refs(tx, ctx.tenantId, 'KHACH_HANG_KHONG_SDT');
    const a = this.analyzeCustomerSheet(ctx.wb, await loadExistingData(tx, ctx.tenantId), new Set(done.keys()));
    if (!a) return { created: 0, skipped: 0 };
    const { res, extra } = a;
    ctx.issues.push(
      ...this.sheetIssues(
        'KHACH_HANG',
        ctx.wb.KHACH_HANG!,
        res.issues.filter((i) => i.level !== 'info'),
      ),
    );
    const w = await writeCustomerPlan(tx, { tenantId: ctx.tenantId, userId: ctx.userId, batchId: ctx.importId, branchByCode: await this.branchMap(ctx.tenantId, tx) }, res.plan);
    await this.addRefs(
      tx,
      ctx,
      'KHACH_HANG_KHONG_SDT',
      extra.map((x) => ({ legacyId: x.legacyId, entityId: x.customer.id })),
    );
    return { created: w.customerRows.length, skipped: res.summary.mergedRows + res.summary.existingCustomers + res.summary.skippedRows };
  }

  private async stepVehicles(tx: Tx, ctx: StepCtx) {
    const input = this.vehicleInput(ctx.wb);
    if (!input) return { created: 0, skipped: 0 };
    const res = analyzeVehicles(input.headers, input.rows, await loadExistingData(tx, ctx.tenantId));
    ctx.issues.push(
      ...this.sheetIssues(
        'XE',
        ctx.wb.XE!,
        res.issues.filter((i) => i.level !== 'info'),
      ),
    );
    const w = await writeCustomerPlan(tx, { tenantId: ctx.tenantId, userId: ctx.userId, batchId: ctx.importId, branchByCode: await this.branchMap(ctx.tenantId, tx) }, res.plan);
    return { created: w.vehicleRows.length, skipped: res.summary.skippedRows + res.summary.updatedVehicles };
  }

  private async stepProducts(tx: Tx, ctx: StepCtx) {
    const rows = this.productRows(ctx.wb, ctx.issues);
    const t = ctx.tenantId;
    // Nhóm hàng (2 cấp theo nhom_hang / nhom_hang_1); garage chưa có nhóm thì tạo bộ nhóm mẫu trước
    await ensureDefaultCategories(tx, t);
    const cats = await tx.productCategory.findMany({ where: { tenantId: t }, select: { id: true, name: true, parentId: true } });
    const key = (name: string, parent: string | null) => `${parent ?? ''}|${searchKey(name)}`;
    const catId = new Map(cats.map((c) => [key(c.name, c.parentId), c.id]));
    const ensure = async (name: string, parentId: string | null) => {
      const k = key(name, parentId);
      if (!catId.has(k)) catId.set(k, (await tx.productCategory.create({ data: { tenantId: t, name, parentId } })).id);
      return catId.get(k)!;
    };
    const current = new Map((await tx.product.findMany({ where: { tenantId: t }, select: { id: true, code: true, trackLots: true } })).map((p) => [p.code, p]));
    const fresh: Prisma.ProductCreateManyInput[] = [];
    let skipped = 0;
    for (const p of rows) {
      const ex = current.get(p.code);
      if (ex) {
        // Đã có trên CRM: giữ nguyên, chỉ bật quản lý lô cho hàng AppSheet quản lý theo lô
        if (p.trackLots && !ex.trackLots) await tx.product.update({ where: { id: ex.id }, data: { trackLots: true } });
        skipped++;
        continue;
      }
      const parent = p.group ? await ensure(p.group, null) : null;
      const categoryId = parent && p.subgroup ? await ensure(p.subgroup, parent) : parent;
      fresh.push({
        tenantId: t,
        code: p.code,
        name: p.name,
        kind: p.kind,
        categoryId,
        brand: p.brand,
        origin: originFromName(p.name),
        unit: p.unit,
        salePrice: big(p.salePrice),
        costPrice: big(p.costPrice),
        minStock: p.minStock === null ? null : new Prisma.Decimal(p.minStock),
        trackLots: p.trackLots,
        note: p.note,
        createdBy: ctx.userId,
        searchText: searchKey(p.code, p.name, p.brand),
      });
    }
    for (const part of chunks(fresh)) await tx.product.createMany({ data: part });
    return { created: fresh.length, skipped };
  }

  /** Tồn đầu kỳ: mỗi chi nhánh một phiếu kiểm kê; hàng quản lý lô nhập từng lô còn hàng (LO_DATE) */
  private async stepStock(tx: Tx, ctx: StepCtx) {
    const t = ctx.tenantId;
    const done = await this.refs(tx, t, 'TON_KHO');
    const branches = await this.branchMap(t, tx);
    const products = new Map(
      (await tx.product.findMany({ where: { tenantId: t, deletedAt: null }, select: { id: true, code: true, kind: true, trackLots: true, costPrice: true } })).map((p) => [p.code, p]),
    );
    const qty = new Map<string, number>(); // mã|CN → tồn
    const tk = ctx.wb.TON_KHO;
    if (tk) {
      const c = columns(tk);
      tk.rows.forEach((r, i) => {
        const b = mapBranch(c(r, 'chi_nhanh'));
        const code = productCode(c(r, 'ma_sp'));
        if (!b || !code) return;
        if (!products.has(code)) {
          if (parseNumber(c(r, 'ton_kho'))) ctx.issues.push({ sheet: 'TON_KHO', row: tk.lines[i]!, level: 'warning', message: `Tồn của mã ${code} không có trong danh mục: bỏ qua`, value: code });
          return;
        }
        qty.set(`${code}|${b}`, (qty.get(`${code}|${b}`) ?? 0) + parseNumber(c(r, 'ton_kho')));
      });
    }
    const lots = new Map<string, { lotNo: string | null; qty: number; cost: number; at: Date | null }[]>();
    const ld = ctx.wb.LO_DATE;
    if (ld) {
      const c = columns(ld);
      ld.rows.forEach((r) => {
        const b = mapBranch(c(r, 'chi_nhanh'));
        const code = productCode(c(r, 'ma_sp'));
        const q = parseNumber(c(r, 'sl_trong_kho'));
        if (!b || !code || q <= 0 || !products.get(code)?.trackLots) return;
        const k = `${code}|${b}`;
        lots.set(k, [
          ...(lots.get(k) ?? []),
          { lotNo: c(r, 'so_lo') ? clip(c(r, 'so_lo'), 40) : null, qty: q, cost: Math.max(0, parseNumber(c(r, 'gia_von'))), at: parseVnDateTime(c(r, 'ngay_tao')) },
        ]);
      });
    }
    let created = 0;
    let skipped = 0;
    for (const [code, branchId] of branches) {
      if (!['CN1', 'CN2', 'CN3'].includes(code)) continue;
      // Mã hàng đã ghi tồn đầu kỳ ở lần nhập trước thì bỏ qua (nhập lại không cộng thêm tồn)
      const all = [...new Set([...qty.keys(), ...lots.keys()].filter((k) => k.endsWith(`|${code}`)))];
      const keys = all.filter((k) => !done.has(k));
      skipped += all.length - keys.length;
      if (!keys.length) continue;
      const docCode = `PK${String(await reserveNumbers(tx, t, 'stockdoc.DIEU_CHINH')).padStart(6, '0')}`;
      const doc = await tx.stockDocument.create({ data: { tenantId: t, code: docCode, type: 'DIEU_CHINH', branchId, note: 'Tồn đầu kỳ chuyển từ AppSheet', createdBy: ctx.userId } });
      const have = new Map((await tx.stockLevel.findMany({ where: { branchId }, select: { productId: true, quantity: true } })).map((s) => [s.productId, Number(s.quantity)]));
      const base = { tenantId: t, branchId, kind: 'DIEU_CHINH' as const, documentId: doc.id, actorId: ctx.userId };
      for (const k of keys) {
        const p = products.get(k.split('|')[0]!)!;
        if (p.kind === 'DICH_VU') continue;
        const target = qty.get(k);
        const ls = lots.get(k) ?? [];
        const current = have.get(p.id) ?? 0;
        if (p.trackLots && ls.length) {
          const inLots = ls.reduce((s, l) => s + l.qty, 0);
          if (target !== undefined && Math.abs(target - inLots) > 0.001)
            ctx.issues.push({
              sheet: 'LO_DATE',
              row: 0,
              level: 'warning',
              message: `${p.code} (${code}): tồn ${target} khác tổng các lô ${inLots}: lấy theo lô${target > inLots ? ', phần thiếu ghi lô không số' : ''}`,
              value: p.code,
            });
          if (current) await applyMovement(tx, { ...base, productId: p.id, quantity: new Prisma.Decimal(-current), note: 'Đưa tồn về 0 trước khi nhập lô AppSheet' });
          for (const l of ls) {
            await applyMovement(tx, {
              ...base,
              productId: p.id,
              quantity: new Prisma.Decimal(l.qty),
              unitCost: big(l.cost || Number(p.costPrice)),
              lotNo: l.lotNo,
              receivedAt: l.at,
              lotSource: 'DAU_KY',
              note: `Lô ${l.lotNo ?? '—'} (AppSheet)`,
            });
          }
          if (target !== undefined && target > inLots) {
            await applyMovement(tx, { ...base, productId: p.id, quantity: new Prisma.Decimal(target - inLots), lotSource: 'DAU_KY', note: 'Tồn AppSheet chưa ghi lô' });
          }
          created++;
          continue;
        }
        const delta = (target ?? 0) - current;
        if (Math.abs(delta) < 0.001) continue;
        await applyMovement(tx, { ...base, productId: p.id, quantity: new Prisma.Decimal(Math.round(delta * 100) / 100), lotSource: 'DAU_KY', note: `Tồn đầu kỳ AppSheet: ${target ?? 0}` });
        created++;
      }
      await this.addRefs(
        tx,
        ctx,
        'TON_KHO',
        keys.map((k) => ({ legacyId: k, entityId: doc.id })),
      );
    }
    return { created, skipped };
  }

  /** Khách lẻ của chi nhánh: nhận đơn cũ không xác định được khách */
  private async walkInCustomer(tx: Tx, ctx: StepCtx, branchCode: string, branchId: string, cache: Map<string, string>) {
    if (cache.has(branchCode)) return cache.get(branchCode)!;
    const ref = await tx.legacyRef.findUnique({ where: { tenantId_sheet_legacyId: { tenantId: ctx.tenantId, sheet: 'KHACH_LE', legacyId: branchCode } } });
    let id = ref?.entityId;
    if (!id) {
      const code = customerCode(await reserveNumbers(tx, ctx.tenantId, 'customer'));
      const name = `Khách lẻ ${branchCode} (dữ liệu cũ)`;
      id = (
        await tx.customer.create({
          data: {
            tenantId: ctx.tenantId,
            code,
            name,
            branchId,
            source: 'VANG_LAI',
            note: 'Gom các đơn AppSheet không xác định được khách',
            importBatchId: ctx.importId,
            createdBy: ctx.userId,
            searchText: customerSearchText({ code, name }),
          },
        })
      ).id;
      await this.addRefs(tx, ctx, 'KHACH_LE', [{ legacyId: branchCode, entityId: id }]);
    }
    cache.set(branchCode, id);
    return id;
  }

  private async stepOrders(tx: Tx, ctx: StepCtx) {
    const t = ctx.tenantId;
    const rows = this.orderRows(ctx.wb, ctx.issues);
    const branches = await this.branchMap(t, tx);
    const look = await this.lookups(tx, t);
    const existingCodes = new Set((await tx.repairOrder.findMany({ where: { tenantId: t, code: { in: rows.map((r) => r.code) } }, select: { code: true } })).map((o) => o.code));
    const products = new Map((await tx.product.findMany({ where: { tenantId: t }, select: { id: true, code: true } })).map((p) => [p.code, p.id]));
    const customers = new Map((await tx.customer.findMany({ where: { tenantId: t }, select: { id: true, name: true, phone: true } })).map((c) => [c.id, c]));
    const walkIns = new Map<string, string>();
    const openPlates = new Set<string>();
    let skipped = 0;
    const orders: Prisma.RepairOrderCreateManyInput[] = [];
    const items: Prisma.OrderItemCreateManyInput[] = [];
    const history: Prisma.OrderStatusHistoryCreateManyInput[] = [];
    let unmatched = 0;
    for (const o of rows) {
      if (existingCodes.has(o.code)) {
        skipped++;
        continue;
      }
      const branchId = branches.get(o.branchCode)!;
      const v = o.plate ? look.vehicleByPlate(o.plate) : undefined;
      let customerId = v?.ownerCustomerId ?? look.customerByOwner(o.owner);
      if (!customerId) {
        customerId = await this.walkInCustomer(tx, ctx, o.branchCode, branchId, walkIns);
        unmatched++;
      }
      // Mỗi xe chỉ một đơn đang mở: đơn mở thứ hai trên cùng xe nhập như đã giao
      const open = o.open && (!v || !openPlates.has(v.id));
      if (open && v) openPlates.add(v.id);
      const id = randomUUID();
      const c = customers.get(customerId);
      const done = o.deliveredAt ?? o.at;
      orders.push({
        id,
        tenantId: t,
        branchId,
        code: o.code,
        customerId,
        vehicleId: v?.id ?? null,
        status: open ? 'TIEP_NHAN' : 'DA_GIAO',
        odometerKm: o.km,
        note: clip([o.note, 'Đơn chuyển từ AppSheet'].filter(Boolean).join('\n'), 2000),
        subtotal: big(o.subtotal),
        orderDiscount: big(o.discount),
        vatTotal: 0n,
        total: big(o.total),
        // Đơn cũ coi như đã thu đủ: công nợ khách chuyển sang bằng "Công nợ ban đầu"
        paid: open ? 0n : big(o.total),
        receivedAt: o.at,
        completedAt: open ? null : done,
        deliveredAt: open ? null : done,
        createdBy: ctx.userId,
        createdAt: o.at,
        searchText: searchKey(o.code, c?.name, c?.phone, v ? plateOf(o.plate) : null),
      });
      history.push({ orderId: id, toStatus: open ? 'TIEP_NHAN' : 'DA_GIAO', note: 'Chuyển từ AppSheet', actorId: ctx.userId, createdAt: o.at });
      o.lines.forEach((l, i) => {
        const productId = l.code ? (products.get(l.code) ?? null) : null;
        items.push({
          orderId: id,
          kind: l.kind,
          productId,
          name: l.name,
          unit: l.unit,
          quantity: new Prisma.Decimal(l.qty),
          unitPrice: big(l.price),
          discount: big(Math.max(0, l.qty * l.price - l.amount)),
          amount: big(l.amount),
          costPrice: l.kind === 'PHU_TUNG' ? big(l.cost) : l.cost ? big(l.cost) : null,
          technicianName: l.tech,
          sortOrder: i,
        });
      });
    }
    if (unmatched)
      ctx.issues.push({ sheet: 'DON_HANG', row: 0, level: 'info', message: `${unmatched} đơn không khớp được khách (theo biển số / SĐT): gom vào "Khách lẻ … (dữ liệu cũ)" của chi nhánh` });
    for (const part of chunks(orders)) await tx.repairOrder.createMany({ data: part });
    for (const part of chunks(items, 1000)) await tx.orderItem.createMany({ data: part });
    for (const part of chunks(history, 1000)) await tx.orderStatusHistory.createMany({ data: part });
    await this.addRefs(
      tx,
      ctx,
      'DON_HANG',
      orders.map((o) => ({ legacyId: o.code, entityId: o.id! })),
    );
    return { created: orders.length, skipped };
  }

  private async stepCash(tx: Tx, ctx: StepCtx) {
    const t = ctx.tenantId;
    const rows = this.cashRows(ctx.wb, ctx.issues);
    const branches = await this.branchMap(t, tx);
    const have = new Set((await tx.cashEntry.findMany({ where: { tenantId: t, code: { in: rows.map((r) => r.code) } }, select: { code: true } })).map((e) => e.code));
    const data: Prisma.CashEntryCreateManyInput[] = rows
      .filter((r) => !have.has(r.code))
      .map((r) => ({
        tenantId: t,
        branchId: branches.get(r.branchCode)!,
        code: r.code,
        type: r.type,
        category: r.category,
        amount: big(r.amount),
        method: r.method,
        counterparty: r.counterparty,
        note: r.note,
        occurredAt: r.at,
        createdAt: r.at,
        createdBy: ctx.userId,
      }));
    for (const part of chunks(data, 1000)) await tx.cashEntry.createMany({ data: part });
    return { created: data.length, skipped: rows.length - data.length };
  }

  private async stepBookings(tx: Tx, ctx: StepCtx) {
    const t = ctx.tenantId;
    const rows = this.bookingRows(ctx.wb, ctx.issues);
    const done = await this.refs(tx, t, 'LICH_SUA_CHUA');
    const branches = await this.branchMap(t, tx);
    const look = await this.lookups(tx, t);
    let created = 0;
    let skipped = 0;
    for (const b of rows) {
      if (done.has(b.legacyId)) {
        skipped++;
        continue;
      }
      const v = look.vehicleByPlate(b.plate);
      if (!v?.ownerCustomerId) {
        ctx.issues.push({ sheet: 'LICH_SUA_CHUA', row: b.line, level: 'warning', message: `Lịch hẹn biển "${b.plate}" không tìm thấy xe / chủ xe: bỏ qua, cần tạo tay`, value: b.plate });
        skipped++;
        continue;
      }
      const code = `LH${String(await reserveNumbers(tx, t, 'booking')).padStart(6, '0')}`;
      const bk = await tx.booking.create({
        data: {
          tenantId: t,
          branchId: branches.get(b.branchCode)!,
          code,
          customerId: v.ownerCustomerId,
          vehicleId: v.id,
          scheduledAt: b.at,
          service: b.service,
          channel: 'GOI_DIEN',
          status: 'DA_XAC_NHAN',
          note: 'Chuyển từ AppSheet',
          createdBy: ctx.userId,
        },
      });
      await this.addRefs(tx, ctx, 'LICH_SUA_CHUA', [{ legacyId: b.legacyId, entityId: bk.id }]);
      created++;
    }
    return { created, skipped };
  }

  private async stepCalls(tx: Tx, ctx: StepCtx) {
    const t = ctx.tenantId;
    const rows = this.callRows(ctx.wb, ctx.issues);
    const branches = await this.branchMap(t, tx);
    const look = await this.lookups(tx, t);
    const data: Prisma.CareTaskCreateManyInput[] = [];
    let skipped = 0;
    for (const r of rows) {
      const v = look.vehicleByPlate(r.plate);
      const customerId = v?.ownerCustomerId ?? look.customerByOwner(r.owner);
      if (!customerId) {
        ctx.issues.push({ sheet: 'LICH_GOI', row: r.line, level: 'warning', message: `Cuộc gọi biển "${r.plate}" không tìm thấy xe / khách: bỏ qua`, value: r.plate });
        skipped++;
        continue;
      }
      data.push({
        tenantId: t,
        branchId: r.branchCode ? (branches.get(r.branchCode) ?? null) : null,
        customerId,
        vehicleId: v?.id ?? null,
        // KHAC: không nằm trong nhóm tự động nhắn tin (đăng kiểm / bảo hiểm / bảo dưỡng)
        kind: 'KHAC',
        refKey: `APPSHEET:${r.legacyId}`,
        title: r.title,
        dueDate: new Date(r.due.getTime() + 7 * 3600_000),
        createdBy: ctx.userId,
      });
    }
    let created = 0;
    for (const part of chunks(data)) created += (await tx.careTask.createMany({ data: part, skipDuplicates: true })).count;
    return { created, skipped: skipped + data.length - created };
  }
}

interface StepCtx {
  tenantId: string;
  userId: string;
  importId: string;
  wb: LegacyWorkbook;
  issues: LegacyIssue[];
}
