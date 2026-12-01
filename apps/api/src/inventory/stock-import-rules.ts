/**
 * Nhập tồn kho từ file (CSV / Excel): mỗi dòng = mã / tên hàng + số lượng (+ giá vốn, số lô / DOT, lô date, chi nhánh).
 * Hàm thuần: đối chiếu sản phẩm, kiểm lô date, gom theo chi nhánh. Ghi kho làm bằng phiếu nhập như bình thường.
 */
import { searchKey } from '@cardiy/shared';
import { mapHeaders, parseMoney, type Issue } from '../imports/appsheet';
import { isTireProduct, parseLotMfg } from './lot-rules';

export const STOCK_COLUMNS: Record<string, string[]> = {
  code: ['ma hang', 'ma sp', 'ma san pham', 'ma', 'sku', 'ma_sp', 'ma_hang', 'ma hang hoa'],
  name: ['ten hang', 'ten san pham', 'san pham', 'ten sp', 'ten_sp', 'ten_hang', 'ten hang hoa'],
  qty: ['so luong', 'sl', 'so_luong', 'sl nhap', 'sl_trong_kho', 'ton', 'ton kho', 'so luong ton'],
  cost: ['gia von', 'gia nhap', 'don gia', 'don gia nhap', 'gia_von', 'gia_nhap'],
  lotNo: ['so lo', 'ma lo', 'lo', 'so_lo', 'ma_lo', 'dot', 'ma dot'],
  mfg: ['lo date', 'lo_date', 'nsx', 'ngay san xuat', 'ngay sx', 'ngay_sx', 'nam san xuat', 'tuan/nam', 'tuan nam', 'date'],
  branch: ['chi nhanh', 'ma chi nhanh', 'chi_nhanh', 'cn'],
};

export interface StockProductRef {
  id: string;
  code: string;
  name: string;
  kind: 'PHU_TUNG' | 'DICH_VU';
  trackLots?: boolean;
  category: string | null;
  parentCategory: string | null;
}

export interface StockImportLine {
  row: number;
  productId: string;
  code: string;
  name: string;
  branchId: string;
  quantity: number;
  unitCost: number | null;
  lotNo: string | null;
  /** Lô date như người dùng ghi (đã kiểm hợp lệ); server đọc lại khi tạo phiếu */
  mfg: string | null;
  tire: boolean;
}

const cell = (row: string[], i: number | undefined) => (i === undefined ? '' : (row[i] ?? '').trim());

function parseQty(raw: string): number | null {
  const s = raw.replace(/\s/g, '');
  if (!s) return null;
  // "1.234" (nghìn) hoặc "2,5" (thập phân)
  const n = /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function analyzeStockRows(
  headers: string[],
  rows: string[][],
  ctx: { products: StockProductRef[]; branches: { id: string; code: string }[]; defaultBranchId: string | null; now?: Date },
) {
  const col = mapHeaders(headers, STOCK_COLUMNS);
  if (col.qty === undefined || (col.code === undefined && col.name === undefined)) {
    throw new Error('Không nhận ra file tồn kho. Cần cột "Mã hàng" (hoặc "Tên hàng") và "Số lượng"; nên có "Giá vốn", "Số lô", "Lô date".');
  }
  const byCode = new Map(ctx.products.map((p) => [p.code.toUpperCase(), p]));
  const byName = new Map<string, StockProductRef | null>();
  for (const p of ctx.products) {
    const k = searchKey(p.name);
    byName.set(k, byName.has(k) ? null : p); // trùng tên → không tự đoán
  }
  const branchByCode = new Map(ctx.branches.map((b) => [b.code.toUpperCase(), b.id]));
  const issues: Issue[] = [];
  const lines: StockImportLine[] = [];

  rows.forEach((row, i) => {
    const line = i + 2;
    const code = cell(row, col.code);
    const name = cell(row, col.name);
    if (!code && !name) return;
    const p = (code && byCode.get(code.toUpperCase())) || (name ? byName.get(searchKey(name)) : undefined) || null;
    if (!p) {
      issues.push({ row: line, level: 'error', message: `Không tìm thấy sản phẩm "${code || name}" trong danh mục: bỏ qua (thêm sản phẩm trước rồi nhập lại)`, value: code || name });
      return;
    }
    if (p.kind === 'DICH_VU') {
      issues.push({ row: line, level: 'error', message: `${p.code} là dịch vụ, không có tồn kho: bỏ qua`, value: p.code });
      return;
    }
    const qty = parseQty(cell(row, col.qty));
    if (qty === null || qty <= 0) {
      issues.push({ row: line, level: 'error', message: `${p.code}: số lượng "${cell(row, col.qty)}" không hợp lệ: bỏ qua`, value: cell(row, col.qty) });
      return;
    }
    const rawBranch = cell(row, col.branch).toUpperCase();
    const branchId = rawBranch ? (branchByCode.get(rawBranch) ?? null) : ctx.defaultBranchId;
    if (!branchId) {
      issues.push({ row: line, level: 'error', message: rawBranch ? `Chi nhánh "${rawBranch}" không có hoặc bạn không làm việc ở đó: bỏ qua` : `${p.code}: chưa chọn chi nhánh nhập kho`, value: rawBranch });
      return;
    }
    const rawCost = cell(row, col.cost);
    // Ô số Excel có thể lẻ (245454.55) → làm tròn; chữ "1.250.000 đ" → bỏ dấu chấm
    const unitCost = rawCost ? (/^\d+(\.\d+)?$/.test(rawCost) ? Math.round(Number(rawCost)) : parseMoney(rawCost)) : null;
    const tire = isTireProduct({ name: p.name, category: p.category, parentCategory: p.parentCategory });
    let lotNo = cell(row, col.lotNo) || null;
    let mfg = cell(row, col.mfg) || null;
    // Lốp: cột số lô ghi mã DOT 4 số mà không có cột lô date → dùng làm lô date
    if (tire && !mfg && lotNo && /^(dot\s*)?\d{4}$/i.test(lotNo)) mfg = lotNo;
    if (mfg) {
      try {
        const r = parseLotMfg(mfg, tire, ctx.now);
        if (tire && r?.dot && !lotNo) lotNo = r.dot;
      } catch (e) {
        issues.push({ row: line, level: 'warning', message: `${p.code}: ${(e as Error).message}. Vẫn nhập, bỏ trống lô date`, value: mfg });
        mfg = null;
      }
    }
    if (lotNo && !mfg && !p.trackLots) {
      issues.push({ row: line, level: 'info', message: `${p.code} chưa quản lý theo lô: số lô "${lotNo}" bỏ qua (ghi thêm lô date để theo dõi theo lô)`, value: lotNo });
      lotNo = null;
    }
    lines.push({ row: line, productId: p.id, code: p.code, name: p.name, branchId, quantity: qty, unitCost, lotNo, mfg, tire });
  });

  const branches = [...new Set(lines.map((l) => l.branchId))];
  return {
    lines,
    issues,
    summary: {
      rows: rows.length,
      lines: lines.length,
      products: new Set(lines.map((l) => l.productId)).size,
      quantity: lines.reduce((s, l) => s + l.quantity, 0),
      withLotDate: lines.filter((l) => l.mfg).length,
      branches: branches.length,
      skipped: issues.filter((i) => i.level === 'error').length,
    },
  };
}
