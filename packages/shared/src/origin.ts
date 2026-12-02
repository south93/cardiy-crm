import { removeDiacritics } from './text';

/** Xuất xứ (nước sản xuất) gợi ý khi nhập sản phẩm */
export const ORIGIN_COUNTRIES = [
  'Thái Lan',
  'Việt Nam',
  'Nhật Bản',
  'Indonesia',
  'Hàn Quốc',
  'Trung Quốc',
  'Malaysia',
  'Đài Loan',
  'Ấn Độ',
  'Philippines',
  'Đức',
  'Mỹ',
  'Pháp',
  'Ý',
  'Anh',
  'Singapore',
] as const;

/** Cách ghi tắt / không dấu thường gặp → tên nước chuẩn */
const ALIASES: Record<string, string> = {
  'thai lan': 'Thái Lan',
  thai: 'Thái Lan',
  'viet nam': 'Việt Nam',
  vn: 'Việt Nam',
  nhat: 'Nhật Bản',
  'nhat ban': 'Nhật Bản',
  japan: 'Nhật Bản',
  indo: 'Indonesia',
  indonesia: 'Indonesia',
  'han quoc': 'Hàn Quốc',
  han: 'Hàn Quốc',
  korea: 'Hàn Quốc',
  'trung quoc': 'Trung Quốc',
  tq: 'Trung Quốc',
  china: 'Trung Quốc',
  malaysia: 'Malaysia',
  'dai loan': 'Đài Loan',
  'an do': 'Ấn Độ',
  philippines: 'Philippines',
  duc: 'Đức',
  my: 'Mỹ',
  phap: 'Pháp',
  y: 'Ý',
  anh: 'Anh',
  singapore: 'Singapore',
};

const key = (s: string) => removeDiacritics(s).toLowerCase().replace(/[.\s]+/g, ' ').trim();

/** Chuẩn hoá tên nước người dùng gõ ("thai lan", "Indo" → "Thái Lan", "Indonesia"); không nhận ra thì giữ nguyên */
export function normalizeOrigin(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  return ALIASES[key(s)] ?? s;
}

/**
 * Xuất xứ ở đuôi tên sản phẩm kiểu AppSheet: "Michelin 155/65R13 73T Energy XM 2+ - Thái Lan" → "Thái Lan".
 * Chỉ nhận khi phần sau dấu " - " cuối cùng là tên nước đã biết.
 */
export function originFromName(name: string | null | undefined): string | null {
  const m = /\s[-–]\s*([^-–]+?)\s*$/.exec(name ?? '');
  if (!m) return null;
  return ALIASES[key(m[1]!)] ?? null;
}
