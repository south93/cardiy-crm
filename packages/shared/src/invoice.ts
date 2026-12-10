/** Thông tin xuất hoá đơn của khách: danh mục tỉnh / thành (34 đơn vị từ 01/07/2025), ngân hàng, kiểm tra MST / CCCD */

export const INVOICE_KINDS = [
  { value: 'CA_NHAN', label: 'Cá nhân / Hộ kinh doanh' },
  { value: 'DOANH_NGHIEP', label: 'Doanh nghiệp' },
] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number]['value'];

/** 34 tỉnh, thành phố sau sắp xếp đơn vị hành chính (hiệu lực 01/07/2025) */
export const VN_PROVINCES = [
  'Hà Nội', 'TP. Hồ Chí Minh', 'Hải Phòng', 'Đà Nẵng', 'Cần Thơ', 'Huế',
  'An Giang', 'Bắc Ninh', 'Cà Mau', 'Cao Bằng', 'Đắk Lắk', 'Điện Biên', 'Đồng Nai', 'Đồng Tháp', 'Gia Lai', 'Hà Tĩnh',
  'Hưng Yên', 'Khánh Hòa', 'Lai Châu', 'Lâm Đồng', 'Lạng Sơn', 'Lào Cai', 'Nghệ An', 'Ninh Bình', 'Phú Thọ', 'Quảng Ngãi',
  'Quảng Ninh', 'Quảng Trị', 'Sơn La', 'Tây Ninh', 'Thái Nguyên', 'Thanh Hóa', 'Tuyên Quang', 'Vĩnh Long',
] as const;

/** Ngân hàng hay dùng (mã viết tắt theo NAPAS / VietQR) */
export const VN_BANKS = [
  { code: 'VCB', name: 'Vietcombank' },
  { code: 'ICB', name: 'VietinBank' },
  { code: 'BIDV', name: 'BIDV' },
  { code: 'VBA', name: 'Agribank' },
  { code: 'TCB', name: 'Techcombank' },
  { code: 'MB', name: 'MB Bank' },
  { code: 'ACB', name: 'ACB' },
  { code: 'VPB', name: 'VPBank' },
  { code: 'STB', name: 'Sacombank' },
  { code: 'TPB', name: 'TPBank' },
  { code: 'HDB', name: 'HDBank' },
  { code: 'VIB', name: 'VIB' },
  { code: 'SHB', name: 'SHB' },
  { code: 'SSB', name: 'SeABank' },
  { code: 'MSB', name: 'MSB' },
  { code: 'OCB', name: 'OCB' },
  { code: 'EIB', name: 'Eximbank' },
  { code: 'LPB', name: 'LPBank' },
  { code: 'NAB', name: 'Nam A Bank' },
  { code: 'BAB', name: 'Bac A Bank' },
  { code: 'ABB', name: 'ABBANK' },
  { code: 'VAB', name: 'VietABank' },
  { code: 'KLB', name: 'KienlongBank' },
  { code: 'PVCB', name: 'PVcomBank' },
  { code: 'BVB', name: 'BaoVietBank' },
  { code: 'SGICB', name: 'Saigonbank' },
  { code: 'NCB', name: 'NCB' },
  { code: 'PGB', name: 'PGBank' },
  { code: 'VIETBANK', name: 'VietBank' },
  { code: 'VCCB', name: 'BVBank (Bản Việt)' },
  { code: 'GPB', name: 'GPBank' },
  { code: 'OCEANBANK', name: 'MBV (OceanBank)' },
  { code: 'CBB', name: 'VCBNeo (CBBank)' },
  { code: 'DOB', name: 'DongA Bank' },
  { code: 'SCB', name: 'SCB' },
  { code: 'SHBVN', name: 'Shinhan Bank' },
  { code: 'WVN', name: 'Woori Bank' },
  { code: 'HLBVN', name: 'Hong Leong Bank' },
  { code: 'UOB', name: 'UOB' },
  { code: 'SCVN', name: 'Standard Chartered' },
  { code: 'CIMB', name: 'CIMB' },
  { code: 'CAKE', name: 'Cake by VPBank' },
  { code: 'TIMO', name: 'Timo' },
] as const;

/** Mã số thuế: 10 số, hoặc 10 số + "-" + 3 số (chi nhánh); chấp nhận gõ liền 13 số */
export function normalizeTaxCode(raw: string): string | null {
  const s = raw.replace(/\s/g, '');
  if (/^\d{10}$/.test(s) || /^\d{10}-\d{3}$/.test(s)) return s;
  if (/^\d{13}$/.test(s)) return `${s.slice(0, 10)}-${s.slice(10)}`;
  return null;
}

/** Số CCCD (12 số) hoặc CMND cũ (9 số) */
export function isCitizenId(raw: string): boolean {
  return /^(\d{9}|\d{12})$/.test(raw.replace(/\s/g, ''));
}
