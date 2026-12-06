/**
 * Nhập dòng hàng vào đơn từ file Excel / CSV (VD chi tiết đơn xuất từ AppSheet):
 * Tên sản phẩm, ĐVT, Giá bán, Số lượng, Thành tiền (+ mã hàng, giảm giá). Giá vốn, số lô trong file bỏ qua.
 * Hàm thuần: đọc cột, khớp sản phẩm trong danh mục, tính đơn giá / giảm giá. Chưa ghi gì: trang web điền vào đơn để người dùng xem lại rồi lưu.
 */
import { searchKey } from '@cardiy/shared';
import { mapHeaders, parseMoney, type Issue } from '../imports/appsheet';

export const ORDER_LINE_COLUMNS: Record<string, string[]> = {
  code: ['ma hang', 'ma sp', 'ma san pham', 'ma', 'sku', 'ma_sp', 'ma_hang', 'ma hang hoa'],
  name: ['ten san pham', 'ten hang', 'san pham', 'ten sp', 'ten_sp', 'ten hang hoa', 'hang muc', 'dien giai', 'noi dung', 'ten dich vu', 'ten'],
  unit: ['dvt', 'don vi', 'don vi tinh', 'dv'],
  price: ['gia ban', 'don gia', 'gia', 'gia_ban', 'don gia ban', 'gia ban le'],
  qty: ['so luong', 'sl', 'so_luong'],
  amount: ['thanh tien', 'thanh_tien', 'tong tien'],
  discount: ['giam gia', 'chiet khau', 'ck', 'giam'],
  kind: ['loai', 'loai hang', 'phan loai'],
};

export interface OrderImportProduct {
  id: string;
  code: string;
  name: string;
  kind: 'PHU_TUNG' | 'DICH_VU';
  unit: string | null;
  salePrice: number;
  searchText: string;
}

export interface OrderImportLine {
  row: number;
  productId: string | null;
  code: string | null;
  kind: 'PHU_TUNG' | 'DICH_VU';
  name: string;
  /** Tên như trong file (để đối chiếu khi đã khớp sang tên trong danh mục) */
  fileName: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  discount: number;
  /** Khớp danh mục theo: mã / tên / gần đúng; null = dòng nhập tay */
  matched: 'code' | 'name' | 'fuzzy' | null;
}

const cell = (row: string[], i: number | undefined) => (i === undefined ? '' : (row[i] ?? '').trim());

function parseNum(raw: string): number | null {
  const s = raw.replace(/\s/g, '');
  if (!s) return null;
  // "1.234" (nghìn) / "2,00" (thập phân) / "2.5"
  const n = /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Ô tiền: số Excel (có thể lẻ) hoặc chữ "1.250.000 đ" / "(8.061.000)" */
function parseAmount(raw: string): number | null {
  if (!raw) return null;
  const neg = /^\(.*\)$/.test(raw.trim()) || raw.trim().startsWith('-');
  const t = raw.trim().replace(/^[(-]|\)$/g, '').replace(/\s|đ|vnđ|vnd/gi, '');
  let v: number;
  // "91.000" / "1.250.000" (dấu chấm hàng nghìn) ≠ "991120.5" (số Excel lẻ)
  if (/^\d{1,3}(\.\d{3})+$/.test(t) || /^\d{1,3}(,\d{3})+$/.test(t)) v = Number(t.replace(/[.,]/g, ''));
  else if (/^\d+([.,]\d+)?$/.test(t)) v = Math.round(Number(t.replace(',', '.')));
  else v = Math.abs(parseMoney(raw));
  return Number.isNaN(v) ? null : neg ? -v : v;
}

export function analyzeOrderLines(headers: string[], rows: string[][], products: OrderImportProduct[]) {
  const col = mapHeaders(headers, ORDER_LINE_COLUMNS);
  if (col.name === undefined && col.code === undefined) {
    throw new Error('Không nhận ra file. Cần cột "Tên sản phẩm" (hoặc "Mã hàng"); nên có "Số lượng", "Giá bán" / "Thành tiền".');
  }
  const byCode = new Map(products.map((p) => [p.code.toUpperCase(), p]));
  const byName = new Map<string, OrderImportProduct | null>();
  for (const p of products) {
    const k = searchKey(p.name);
    byName.set(k, byName.has(k) ? null : p); // trùng tên → không tự đoán
  }
  const issues: Issue[] = [];
  const lines: OrderImportLine[] = [];

  rows.forEach((row, i) => {
    const line = i + 2;
    const rawName = cell(row, col.name);
    let code = cell(row, col.code).toUpperCase();
    if (!rawName && !code) return;
    // AppSheet hay ghép "Tên | MÃ" (VD "RUỘT 825-20 MX | R82520MX")
    const piped = /^(.*?)\s*\|\s*([A-Za-z0-9._-]{2,40})\s*$/.exec(rawName);
    const name = (piped ? piped[1]! : rawName).trim() || rawName;
    if (!code && piped && byCode.has(piped[2]!.toUpperCase())) code = piped[2]!.toUpperCase();

    let p: OrderImportProduct | null = null;
    let matched: OrderImportLine['matched'] = null;
    if (code && byCode.has(code)) {
      p = byCode.get(code)!;
      matched = 'code';
    } else if (name && byName.get(searchKey(name))) {
      p = byName.get(searchKey(name))!;
      matched = 'name';
    } else if (name) {
      // Gần đúng: sản phẩm duy nhất chứa đủ mọi từ của tên trong file (bỏ "...", dấu câu)
      const words = searchKey(name.replace(/\.{2,}|…/g, ' '))
        .split(/\s+/)
        .filter((w) => w.length >= 2);
      if (words.length >= 2) {
        const cands = products.filter((x) => words.every((w) => x.searchText.includes(w)));
        if (cands.length === 1) {
          p = cands[0]!;
          matched = 'fuzzy';
        }
      }
    }
    if (code && !p) issues.push({ row: line, level: 'warning', message: `Mã "${code}" không có trong danh mục: thêm thành dòng nhập tay`, value: code });

    const qtyRaw = cell(row, col.qty);
    const qty = qtyRaw ? parseNum(qtyRaw) : 1;
    if (qty === null || qty <= 0) {
      issues.push({ row: line, level: 'error', message: `${name || code}: số lượng "${qtyRaw}" không hợp lệ: bỏ qua`, value: qtyRaw });
      return;
    }
    const price = parseAmount(cell(row, col.price));
    const amount = parseAmount(cell(row, col.amount));
    const disc = parseAmount(cell(row, col.discount));
    let unitPrice = price ?? (amount !== null ? Math.round(amount / qty) : null) ?? p?.salePrice ?? 0;
    if (unitPrice < 0) {
      issues.push({ row: line, level: 'error', message: `${name || code}: giá âm (thanh toán / cấn trừ?) không phải dòng hàng: bỏ qua`, value: cell(row, col.price) });
      return;
    }
    let discount = disc !== null && disc > 0 ? disc : 0;
    // Có cả đơn giá và thành tiền: thành tiền thấp hơn → phần chênh là giảm giá dòng
    if (price !== null && amount !== null && disc === null) {
      const diff = Math.round(price * qty) - amount;
      if (diff > 0) {
        discount = diff;
        issues.push({ row: line, level: 'info', message: `${name}: thành tiền thấp hơn đơn giá × SL, ghi giảm giá ${diff.toLocaleString('vi-VN')}đ`, value: String(amount) });
      } else if (diff < 0) {
        unitPrice = Math.round(amount / qty);
        issues.push({ row: line, level: 'info', message: `${name}: dùng đơn giá theo thành tiền (${unitPrice.toLocaleString('vi-VN')}đ)`, value: String(amount) });
      }
    }
    if (price === null && amount === null && !p) issues.push({ row: line, level: 'warning', message: `${name}: không có giá, ghi 0đ (sửa trong đơn)`, value: name });

    const kindRaw = searchKey(cell(row, col.kind));
    // Dòng nhập tay: cột loại ghi dịch vụ, hoặc ĐVT kiểu "lần / công / gói" → dịch vụ
    const unitKey = searchKey(cell(row, col.unit));
    const kind: OrderImportLine['kind'] = p?.kind ?? (/dich vu|cong|dv/.test(kindRaw) || /^(lan|cong|goi|luot|ca)$/.test(unitKey) ? 'DICH_VU' : 'PHU_TUNG');
    lines.push({
      row: line,
      productId: p?.id ?? null,
      code: p?.code ?? null,
      kind,
      name: (p?.name ?? name).slice(0, 200),
      fileName: name.slice(0, 200),
      unit: (cell(row, col.unit) || p?.unit || null)?.slice(0, 20) ?? null,
      quantity: Math.round(qty * 100) / 100,
      unitPrice,
      discount: Math.min(discount, Math.round(unitPrice * qty)),
      matched,
    });
  });

  return {
    lines: lines.slice(0, 200),
    issues: [...issues, ...(lines.length > 200 ? [{ row: 0, level: 'warning' as const, message: `File có ${lines.length} dòng, chỉ lấy 200 dòng đầu (giới hạn một đơn)`, value: '' }] : [])],
    summary: {
      rows: rows.length,
      lines: Math.min(lines.length, 200),
      matched: lines.filter((l) => l.matched).length,
      manual: lines.filter((l) => !l.matched).length,
      total: lines.slice(0, 200).reduce((s, l) => s + Math.round(l.unitPrice * l.quantity) - l.discount, 0),
    },
  };
}
