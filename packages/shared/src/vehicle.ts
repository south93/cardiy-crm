/**
 * Biển số xe Việt Nam.
 * - Lưu dạng chuẩn hoá (khoá so trùng): chữ in hoa, chỉ chữ + số. VD "30A12345".
 * - Hiển thị dạng quen thuộc: "30A-123.45", "51F-2223", "29H1-123.45".
 * Chấp nhận người dùng gõ: "30a-123.45", "30A 12345", "30A.123.45"…
 */

/**
 * Mẫu biển dân sự: 2 số tỉnh + seri 1–2 chữ (có thể kèm 1 số) + 4–5 số.
 * Thử theo thứ tự ưu tiên đuôi 5 số để "30A12345" ra "30A-123.45" (không phải "30A1-2345").
 */
const CIVIL_PATTERNS = [
  /^(\d{2})([A-Z]{1,2})(\d{5})$/,
  /^(\d{2})([A-Z]{1,2}\d)(\d{5})$/,
  /^(\d{2})([A-Z]{1,2})(\d{4})$/,
  /^(\d{2})([A-Z]{1,2}\d)(\d{4})$/,
];

function matchCivil(normalized: string): RegExpExecArray | null {
  for (const re of CIVIL_PATTERNS) {
    const m = re.exec(normalized);
    if (m) return m;
  }
  return null;
}

/** Chuẩn hoá để so trùng. Trả về null nếu rỗng hoặc độ dài vô lý. */
export function normalizePlate(input: string): string | null {
  const s = input
    .normalize('NFKC')
    .toUpperCase()
    .replace(/Đ/g, 'D')
    .replace(/[^A-Z0-9]/g, '');
  return s.length >= 5 && s.length <= 12 ? s : null;
}

/** Biển có đúng mẫu biển dân sự không (biển ngoại giao, quân đội vẫn lưu được nhưng không định dạng). */
export function isCivilPlate(normalized: string): boolean {
  return matchCivil(normalized) !== null;
}

/** Định dạng hiển thị: "30A12345" → "30A-123.45", "51F2223" → "51F-2223". */
export function formatPlate(normalized: string): string {
  const m = matchCivil(normalized);
  if (!m) return normalized;
  const [, province, series, num] = m;
  const tail = num!.length === 5 ? `${num!.slice(0, 3)}.${num!.slice(3)}` : num!;
  return `${province}${series}-${tail}`;
}

/** Số VIN: 17 ký tự, chữ + số, không có I, O, Q. */
export function normalizeVin(input: string): string | null {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(s) ? s : null;
}

/** Hãng xe hay gặp ở garage (màn Tiếp nhận xe); "Khác" để gõ tay */
export const VEHICLE_MAKES = [
  'Toyota', 'Hyundai', 'Kia', 'Mazda', 'Ford', 'Honda', 'Mitsubishi', 'VinFast', 'Suzuki', 'Nissan', 'Chevrolet', 'Isuzu', 'Hino', 'Thaco',
  'Mercedes-Benz', 'BMW', 'Lexus', 'Audi', 'Volkswagen', 'Peugeot', 'Subaru', 'MG', 'BYD', 'Daewoo', 'Dongfeng', 'Howo', 'Fuso', 'Veam',
] as const;

/** Màu xe (chấm màu trên màn Tiếp nhận xe) */
export const VEHICLE_COLORS: { name: string; hex: string | null }[] = [
  { name: 'Trắng', hex: '#ffffff' },
  { name: 'Đen', hex: '#111827' },
  { name: 'Bạc', hex: '#cbd5e1' },
  { name: 'Xám', hex: '#6b7280' },
  { name: 'Đỏ', hex: '#dc2626' },
  { name: 'Xanh', hex: '#2563eb' },
  { name: 'Nâu', hex: '#78350f' },
  { name: 'Cam', hex: '#f97316' },
  { name: 'Vàng', hex: '#facc15' },
  { name: 'Khác', hex: null },
];

/** Loại dầu nhớt và chu kỳ thay (mốc nào đến trước) để tính hạn bảo dưỡng tiếp theo */
export const OIL_TYPES = [
  { code: 'KHOANG', label: 'Dầu khoáng, bán tổng hợp', intervalKm: 5000, intervalMonths: 3 },
  { code: 'TONG_HOP', label: 'Dầu tổng hợp', intervalKm: 7500, intervalMonths: 6 },
  { code: 'TONG_HOP_CAO_CAP', label: 'Tổng hợp toàn phần cao cấp', intervalKm: 10000, intervalMonths: 6 },
  { code: 'DIESEL', label: 'Xe tải / máy dầu (diesel)', intervalKm: 5000, intervalMonths: 3 },
] as const;
export type OilTypeCode = (typeof OIL_TYPES)[number]['code'];

/** Hạn bảo dưỡng tiếp theo: cộng chu kỳ km và tháng vào lần bảo dưỡng gần nhất */
export function nextOilChange(last: { date?: string | null; km?: number | null }, oil: { intervalKm: number; intervalMonths: number }) {
  let dueDate: string | null = null;
  if (last.date && /^\d{4}-\d{2}-\d{2}$/.test(last.date)) {
    const [y, m, d] = last.date.split('-').map(Number) as [number, number, number];
    const t = new Date(Date.UTC(y, m - 1 + oil.intervalMonths, 1));
    // Giữ ngày trong tháng, ngày 31 sang tháng ít ngày hơn thì lấy ngày cuối tháng
    const lastDay = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, lastDay));
    dueDate = t.toISOString().slice(0, 10);
  }
  return { dueKm: last.km != null ? last.km + oil.intervalKm : null, dueDate };
}
