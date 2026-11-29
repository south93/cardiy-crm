/** Khoản mục thu / chi và luật phân bổ thu nợ (thuần, test riêng). */
export const CATEGORIES = {
  THU: [
    { code: 'QUY_DAU_KY', label: 'Quỹ đầu kỳ chi nhánh (ký quỹ)' },
    { code: 'THU_NO_DAU_KY', label: 'Thu công nợ đầu kỳ (AppSheet)' },
    { code: 'THU_THUE_XE', label: 'Thu tiền cho thuê xe' },
    { code: 'THU_KIEM_DINH', label: 'Thu phí kiểm định xe cũ' },
    { code: 'THU_KHAC', label: 'Thu khác' },
  ],
  CHI: [
    { code: 'CHI_NHA_CUNG_CAP', label: 'Trả nhà cung cấp' },
    { code: 'LUONG', label: 'Lương, thưởng' },
    { code: 'DIEN_NUOC', label: 'Điện, nước, internet' },
    { code: 'MAT_BANG', label: 'Thuê mặt bằng' },
    { code: 'CONG_CU', label: 'Công cụ, dụng cụ' },
    { code: 'VAN_CHUYEN', label: 'Vận chuyển' },
    { code: 'CHI_KHAC', label: 'Chi khác' },
  ],
} as const;

/** Khoản mục chỉ có ở phiếu chuyển từ AppSheet (không chọn được khi lập phiếu mới, không gắn khách / NCC) */
export const LEGACY_CATEGORIES = [
  { code: 'CU_THU_BAN_HANG', label: 'Thu tiền bán hàng (dữ liệu cũ)' },
  { code: 'CU_THU_CONG_NO', label: 'Thu công nợ khách (dữ liệu cũ)' },
  { code: 'CU_TRA_NCC', label: 'Trả nhà cung cấp (dữ liệu cũ)' },
] as const;

export const categoryLabel = (code: string) => [...CATEGORIES.THU, ...CATEGORIES.CHI, ...LEGACY_CATEGORIES].find((c) => c.code === code)?.label ?? code;
export const isCategory = (type: 'THU' | 'CHI', code: string) => CATEGORIES[type].some((c) => c.code === code);

/**
 * Chia số tiền thu nợ: trả các đơn nợ cũ nhất trước, còn lại trừ vào công nợ đầu kỳ.
 * Không được thu quá tổng nợ.
 */
export function allocateDebt(amount: number, orders: { id: string; due: number }[], openingLeft: number) {
  const total = orders.reduce((s, o) => s + o.due, 0) + openingLeft;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError('Số tiền phải lớn hơn 0');
  if (amount > total) throw new RangeError(`Số tiền lớn hơn tổng nợ (${total.toLocaleString('vi-VN')} đ)`);
  let left = amount;
  const toOrders: { id: string; amount: number }[] = [];
  for (const o of orders) {
    if (left <= 0) break;
    const x = Math.min(left, o.due);
    if (x > 0) toOrders.push({ id: o.id, amount: x });
    left -= x;
  }
  return { toOrders, toOpening: left };
}
