import type { Tone } from '@cardiy/ui';
import type { ItemKind } from './orders';

export interface Category {
  id: string;
  name: string;
  /** Mã viết tắt (VD DVL, PTBD) dùng trên sổ nhập liệu */
  code?: string | null;
  count: number;
  children: { id: string; name: string; code?: string | null; count: number }[];
}

export interface ProductRow {
  id: string;
  code: string;
  name: string;
  kind: ItemKind;
  brand: string | null;
  /** Xuất xứ (tên nước) */
  origin?: string | null;
  unit: string | null;
  category: { id: string; name: string } | null;
  salePrice: number;
  salePriceBd?: number | null;
  vatPrice?: number | null;
  /** Giá áp dụng ở chi nhánh đang chọn (theo bảng giá của chi nhánh) */
  price?: number;
  costPrice: number | null;
  vehicleMakes: string[];
  active: boolean;
  /** Quản lý theo lô (ghi số lô khi nhập) */
  trackLots?: boolean;
  /** Lốp: lô date theo tuần/năm (mã DOT) */
  tire?: boolean;
  /** Ảnh chính (link có hạn) */
  imageUrl?: string | null;
  minStock: number | null;
  mfgMonth: number | null;
  mfgYear: number | null;
  stock: number | null;
}

export type DocType = 'NHAP' | 'CHUYEN' | 'DIEU_CHINH';
export const DOC_TYPES: Record<DocType, { label: string; tone: Tone; title: string }> = {
  NHAP: { label: 'Nhập hàng', tone: 'mint', title: 'Phiếu nhập hàng' },
  CHUYEN: { label: 'Chuyển kho', tone: 'sky', title: 'Phiếu chuyển kho' },
  DIEU_CHINH: { label: 'Kiểm kê', tone: 'peach', title: 'Phiếu kiểm kê (điều chỉnh tồn)' },
};

export const MOVE_KINDS: Record<string, string> = {
  NHAP_HANG: 'Nhập hàng',
  XUAT_BAN: 'Xuất bán',
  CHUYEN_DI: 'Chuyển đi',
  CHUYEN_DEN: 'Chuyển đến',
  DIEU_CHINH: 'Kiểm kê',
};

/** Tháng / năm sản xuất: "09/2026" hoặc "2026" */
export const fmtMfg = (m: number | null | undefined, y: number | null | undefined) => (y ? (m ? `${String(m).padStart(2, '0')}/${y}` : String(y)) : null);

export const fmtQty = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }));

export type MfgPrecision = 'WEEK' | 'MONTH' | 'DAY';

/** Tuần ISO của một ngày (UTC) */
function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { week: Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7), year: t.getUTCFullYear() };
}

/** Lô date: lốp "DOT 2625 (T26/2025)", hàng khác "15/06/2025" hoặc "06/2025" */
export function fmtLotMfg(date: string | null | undefined, precision: string | null | undefined) {
  if (!date) return null;
  const d = new Date(date);
  const p = (n: number) => String(n).padStart(2, '0');
  if (precision === 'WEEK') {
    const { week, year } = isoWeek(d);
    return `DOT ${p(week)}${p(year % 100)} (T${p(week)}/${year})`;
  }
  if (precision === 'MONTH') return `${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** Tuổi lô tính từ lô date: "1 năm 3 tháng", "5 tháng", "dưới 1 tháng" */
export function lotAge(date: string | null | undefined, now = new Date()) {
  if (!date) return null;
  const d = new Date(date);
  const months = (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + now.getUTCMonth() - d.getUTCMonth() - (now.getUTCDate() < d.getUTCDate() ? 1 : 0);
  if (months < 1) return { months: 0, text: 'dưới 1 tháng' };
  const y = Math.floor(months / 12);
  const m = months % 12;
  return { months, text: [y ? `${y} năm` : '', m ? `${m} tháng` : ''].filter(Boolean).join(' ') };
}

/** Gợi ý ô lô date: lốp ghi mã DOT tuần/năm; hàng khác ngày hoặc tháng/năm */
export const lotMfgHint = (tire: boolean | undefined) => (tire ? 'Lô date (DOT tuần/năm, VD 2625)' : 'Lô date (15/06/2025 hoặc 06/2025)');
