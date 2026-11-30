import type { Tone } from '@cardiy/ui';

// ---------------- Hồ sơ xe & nhắc hạn giấy tờ ----------------

export type DocKind = 'DANG_KIEM' | 'BAO_HIEM' | 'PHU_HIEU';
export type DocState = 'QUA_HAN' | 'SAP_HET' | 'CON_HAN' | 'CHUA_CO';

export const DOC_KINDS: { value: DocKind; label: string }[] = [
  { value: 'DANG_KIEM', label: 'Đăng kiểm' },
  { value: 'BAO_HIEM', label: 'Bảo hiểm' },
  { value: 'PHU_HIEU', label: 'Phù hiệu' },
];

export const DOC_STATE: Record<DocState, { label: string; tone: Tone }> = {
  QUA_HAN: { label: 'Đã hết hạn', tone: 'rose' },
  SAP_HET: { label: 'Sắp hết hạn', tone: 'peach' },
  CON_HAN: { label: 'Còn hạn', tone: 'mint' },
  CHUA_CO: { label: 'Chưa nhập', tone: 'slate' },
};

export interface DocInfo {
  label: string;
  expiry: string | null;
  remindDays: number;
  customRemind: boolean;
  daysLeft: number | null;
  state: DocState;
}

export interface ComplianceRow {
  vehicle: { id: string; plate: string; make: string | null; model: string | null };
  owner: { id: string; name: string; phone: string | null } | null;
  badgeNo: string | null;
  docs: Record<DocKind, DocInfo>;
  state: DocState;
}

export interface ComplianceBoard {
  defaults: { registrationDays: number; insuranceDays: number; badgeDays: number };
  counts: Record<'can-xu-ly' | 'qua-han' | 'sap-het' | 'con-han' | 'chua-co' | 'tat-ca', number>;
  total: number;
  page: number;
  pageSize: number;
  items: ComplianceRow[];
}

/** "Còn 12 ngày" / "Hôm nay hết hạn" / "Quá hạn 3 ngày" */
export function docText(d: Pick<DocInfo, 'daysLeft' | 'state'>): string {
  if (d.daysLeft === null) return DOC_STATE.CHUA_CO.label;
  if (d.daysLeft < 0) return `Quá hạn ${-d.daysLeft} ngày`;
  if (d.daysLeft === 0) return 'Hết hạn hôm nay';
  return `Còn ${d.daysLeft} ngày`;
}

// ---------------- Theo dõi sử dụng & nhắc bảo dưỡng ----------------

export type MaintAlert = 'QUA_HAN' | 'SAP_DEN_HAN' | 'BINH_THUONG';
export const MAINT_STATE: Record<MaintAlert, { label: string; tone: Tone }> = {
  QUA_HAN: { label: 'Đến hạn / quá hạn', tone: 'rose' },
  SAP_DEN_HAN: { label: 'Sắp đến hạn', tone: 'peach' },
  BINH_THUONG: { label: 'Bình thường', tone: 'mint' },
};

export interface MaintRow {
  id: string;
  categoryCode: string;
  itemName: string;
  installedAt: string;
  installedKm: number | null;
  intervalKm: number | null;
  intervalMonths: number | null;
  nextDueKm: number | null;
  nextDueDate: string | null;
  currentKm: number | null;
  kmDriven: number | null;
  kmRemaining: number | null;
  daysRemaining: number | null;
  alertState: MaintAlert;
  reasonText: string;
  vehicle: { id: string; plate: string; make: string | null; model: string | null };
  owner: { id: string; name: string; phone: string | null } | null;
}

export interface MaintenanceBoard {
  categories: { code: string; name: string }[];
  counts: Record<'can-xu-ly' | 'qua-han' | 'sap-den' | 'binh-thuong' | 'tat-ca', number>;
  total: number;
  page: number;
  pageSize: number;
  items: MaintRow[];
}

export const fmtKm = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${n.toLocaleString('vi-VN')} km`);
