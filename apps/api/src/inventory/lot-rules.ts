/** Quản lý lô: xuất trước nhập trước (FIFO), giá vốn theo lô (thuần, test riêng) */

export interface LotLike {
  id: string;
  qtyLeft: number;
  unitCost: number;
}

/**
 * Lấy `qty` đơn vị từ các lô theo thứ tự đã sắp (lô vào kho sớm nhất trước).
 * Thiếu hàng trong lô (tồn âm như cách garage đang bán trước nhập sau) thì phần thiếu tính theo `fallbackCost`.
 */
export function allocateFifo(lots: LotLike[], qty: number, fallbackCost: number) {
  const takes: { lotId: string; qty: number; unitCost: number }[] = [];
  let need = qty;
  for (const l of lots) {
    if (need <= 0) break;
    if (l.qtyLeft <= 0) continue;
    const q = Math.min(l.qtyLeft, need);
    takes.push({ lotId: l.id, qty: q, unitCost: l.unitCost });
    need = round2(need - q);
  }
  const shortfall = Math.max(0, need);
  const totalCost = takes.reduce((s, t) => s + t.qty * t.unitCost, 0) + shortfall * fallbackCost;
  return { takes, shortfall, unitCost: qty > 0 ? Math.round(totalCost / qty) : fallbackCost };
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Giá vốn bình quân của phần tồn còn lại trong các lô (để định giá tồn kho) */
export function lotValue(lots: { qtyLeft: number; unitCost: number }[]) {
  return lots.reduce((s, l) => s + Math.max(0, l.qtyLeft) * l.unitCost, 0);
}

// ---------------------------------------------------------------- Lô date (ngày sản xuất)

export type MfgPrecision = 'WEEK' | 'MONTH' | 'DAY';
export interface LotMfg {
  /** Ngày (UTC 00:00). Tuần DOT → thứ Hai của tuần ISO; tháng → ngày 1 */
  date: Date;
  precision: MfgPrecision;
  /** Mã DOT 4 số (tuần + 2 số cuối năm) khi là lốp */
  dot: string | null;
}

const stripDiacritics = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

/** Sản phẩm là lốp (lô date theo tuần/năm – mã DOT): nhóm / nhóm cha / tên bắt đầu bằng "lốp" */
export function isTireProduct(p: { name: string; category?: string | null; parentCategory?: string | null }) {
  return [p.category, p.parentCategory, p.name].some((x) => !!x && /^lop(\s|$|-)/.test(stripDiacritics(x.trim())));
}

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const year4 = (y: number) => (y < 100 ? 2000 + y : y);

/** Thứ Hai của tuần ISO `week` năm `year` */
export function isoWeekMonday(year: number, week: number) {
  const jan4 = utc(year, 1, 4);
  const dow = jan4.getUTCDay() || 7;
  const monday1 = new Date(jan4.getTime() - (dow - 1) * 86_400_000);
  return new Date(monday1.getTime() + (week - 1) * 7 * 86_400_000);
}

function validDay(y: number, m: number, d: number) {
  const dt = utc(y, m, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Đọc lô date người dùng gõ.
 * - Lốp (mã DOT tuần/năm): "2625", "DOT 2625", "26/2025", "26/25" → tuần 26 năm 2025.
 * - Hàng khác: "15/06/2025", "15-06-2025", "2025-06-15" (ngày) hoặc "06/2025", "2025-06" (tháng).
 * Trống → null. Sai định dạng → ném lỗi (thông báo tiếng Việt).
 */
export function parseLotMfg(raw: string | null | undefined, tire: boolean, now = new Date()): LotMfg | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  const maxYear = now.getUTCFullYear() + 1;
  const okYear = (y: number) => y >= 1990 && y <= maxYear;
  if (tire) {
    const t = s.replace(/^dot[\s:.-]*/i, '').replace(/\s+/g, '');
    let week: number | null = null;
    let year: number | null = null;
    let m = /^(\d{2})(\d{2})$/.exec(t);
    if (m) [week, year] = [Number(m[1]), year4(Number(m[2]))];
    else if ((m = /^(?:w|t|tuan)?(\d{1,2})[/.-](\d{2}|\d{4})$/i.exec(t))) [week, year] = [Number(m[1]), year4(Number(m[2]))];
    if (week === null || year === null || week < 1 || week > 53 || !okYear(year)) throw new Error(`Mã DOT "${s}" không hợp lệ: lốp ghi tuần/năm, VD 2625 (tuần 26 năm 2025)`);
    const date = isoWeekMonday(year, week);
    if (date.getUTCFullYear() > year && week === 53) throw new Error(`Năm ${year} không có tuần 53`);
    return { date, precision: 'WEEK', dot: `${String(week).padStart(2, '0')}${String(year % 100).padStart(2, '0')}` };
  }
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (validDay(y, mo, d) && okYear(y)) return { date: utc(y, mo, d), precision: 'DAY', dot: null };
  } else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (validDay(y, mo, d) && okYear(y)) return { date: utc(y, mo, d), precision: 'DAY', dot: null };
  } else if ((m = /^(\d{1,2})[/.-](\d{4})$/.exec(s)) || (m = /^(\d{4})-(\d{1,2})$/.exec(s))) {
    const [mo, y] = m[1]!.length === 4 ? [Number(m[2]), Number(m[1])] : [Number(m[1]), Number(m[2])];
    if (mo >= 1 && mo <= 12 && okYear(y)) return { date: utc(y, mo, 1), precision: 'MONTH', dot: null };
  }
  throw new Error(`Lô date "${s}" không hợp lệ: ghi ngày/tháng/năm (15/06/2025) hoặc tháng/năm (06/2025)`);
}
