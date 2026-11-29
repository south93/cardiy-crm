/** Luật chuyển dữ liệu AppSheet → CRM (thuần, test riêng). */
import { searchKey } from '@cardiy/shared';

/** Giờ Việt Nam (UTC+7, không đổi giờ mùa hè) */
const VN_OFFSET_MS = 7 * 3600_000;

/** Chi nhánh cũ → chi nhánh CRM. CN5 (đã gộp) → CN1; CN6–CN11 chưa hoạt động → bỏ (null). */
export function mapBranch(raw: string): string | null {
  const code = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (code === 'CN1' || code === 'CN2' || code === 'CN3') return code;
  if (code === 'CN5') return 'CN1';
  return null;
}

/** Ngày giờ theo giờ Việt Nam → thời điểm UTC */
export function vnDate(y: number, m: number, d: number, hh = 0, mm = 0, ss = 0): Date | null {
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 && hh < 24 && mm < 60 && ss < 60)) return null;
  const t = Date.UTC(y, m - 1, d, hh, mm, ss) - VN_OFFSET_MS;
  const back = new Date(t + VN_OFFSET_MS);
  return back.getUTCDate() === d ? new Date(t) : null; // loại 31/02...
}

/** "26/05/2026" hoặc "26/05/2026 15:05:23" (giờ Việt Nam) → Date */
export function parseVnDateTime(raw: string): Date | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec((raw ?? '').trim());
  if (!m) return null;
  return vnDate(Number(m[3]), Number(m[2]), Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
}

/**
 * Thời điểm tạo đơn: mã AppSheet "DHB" + HHmmss + ddMMyy (+ số phụ), VD DHB1505232605261 = 15:05:23 ngày 26/05/26.
 * Ngày trong mã khác ngày tạo (ngay_tao) thì lấy ngày tạo lúc 12:00.
 */
export function orderTime(code: string, createdDate: string): Date | null {
  const day = parseVnDateTime(createdDate);
  const m = /^[A-Z]+(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(code.trim());
  if (m) {
    const t = vnDate(2000 + Number(m[6]), Number(m[5]), Number(m[4]), Number(m[1]), Number(m[2]), Number(m[3]));
    if (t && (!day || Math.abs(t.getTime() - day.getTime()) < 86_400_000)) return t;
  }
  return day ? new Date(day.getTime() + 12 * 3600_000) : null;
}

/** Số tiền / số lượng: "1.250.000", "-62205670", "2,5" */
export function parseNumber(raw: string): number {
  const s = (raw ?? '').trim();
  if (!s) return 0;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  const n = Number(s.replace(/[.\s]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/** Hạng mục: "Dịch vụ" → công; "Hàng hóa" / "QL lô/date" → phụ tùng */
export function itemKind(loaiHang: string): 'DICH_VU' | 'PHU_TUNG' {
  return searchKey(loaiHang).startsWith('dich vu') ? 'DICH_VU' : 'PHU_TUNG';
}

/** Sản phẩm AppSheet quản lý theo lô */
export const isLotProduct = (loaiHang: string) => searchKey(loaiHang).includes('lo/date') || searchKey(loaiHang).startsWith('ql lo');

export function paymentMethod(raw: string): 'TIEN_MAT' | 'CHUYEN_KHOAN' {
  return raw.trim().toUpperCase() === 'CK' ? 'CHUYEN_KHOAN' : 'TIEN_MAT';
}

/**
 * Khoản mục phiếu thu / chi cũ. Thu bán hàng, thu công nợ, trả NCC dùng khoản mục riêng "dữ liệu cũ" và KHÔNG gắn
 * khách / NCC: công nợ đầu kỳ đã lấy theo số còn lại trên AppSheet, gắn vào sẽ bị trừ hai lần.
 */
export function cashCategory(type: 'THU' | 'CHI', group: string): string {
  const g = searchKey(group);
  if (type === 'THU') {
    if (g.startsWith('thu tien ban hang')) return 'CU_THU_BAN_HANG';
    if (g.startsWith('thu cong no')) return 'CU_THU_CONG_NO';
    return 'THU_KHAC';
  }
  if (g.includes('ncc')) return 'CU_TRA_NCC';
  if (g.includes('luong') || g.startsWith('trich hoa hong')) return 'LUONG';
  if (g.startsWith('nha xe') || g.startsWith('chanh') || g.startsWith('giao nhan') || g.startsWith('kim manh') || g.includes('ba gac')) return 'VAN_CHUYEN';
  if (/^tien (dien|nuoc|internet)/.test(g)) return 'DIEN_NUOC';
  if (g.startsWith('tien thue nha') || g.startsWith('thue mat bang')) return 'MAT_BANG';
  return 'CHI_KHAC';
}

/** "8h-10h", "14h30", "8:00" → giờ phút bắt đầu; không đọc được thì 8:00 */
export function slotStart(raw: string): { h: number; m: number } {
  const m = /(\d{1,2})\s*(?:h|:|giờ)\s*(\d{2})?/i.exec(raw ?? '');
  const h = m ? Number(m[1]) : 8;
  const min = m?.[2] ? Number(m[2]) : 0;
  return h >= 0 && h < 24 && min < 60 ? { h, m: min } : { h: 8, m: 0 };
}

/** Cuộc gọi AppSheet đã xong (khách đã dùng dịch vụ) thì không cần tạo việc chăm sóc */
export const callDone = (status: string) => /^5\./.test(status.trim()) || searchKey(status).includes('da su dung');

/** "Tên - 0901234567" → phần SĐT (chuỗi số) để khớp khách */
export function ownerKey(raw: string): { name: string; phoneDigits: string } {
  const i = raw.lastIndexOf(' - ');
  const name = (i >= 0 ? raw.slice(0, i) : raw).trim();
  const phoneDigits = (i >= 0 ? raw.slice(i + 3) : '').replace(/\D/g, '');
  return { name, phoneDigits };
}
