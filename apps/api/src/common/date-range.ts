import { z } from 'zod';

const VN_OFFSET = 7 * 3_600_000;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Tham số lọc ngày dùng chung cho các danh sách: from / to dạng YYYY-MM-DD (theo giờ Việt Nam, tính cả 2 đầu) */
const isRealDay = (v: string) => {
  const m = DAY.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};
const dayParam = z.string().refine(isRealDay, 'Ngày không hợp lệ (dạng YYYY-MM-DD)').optional();
export const dateRangeQuery = { from: dayParam, to: dayParam };

/** 00:00 giờ Việt Nam của ngày YYYY-MM-DD → thời điểm UTC */
function vnStart(day: string): Date {
  const [, y, m, d] = DAY.exec(day)!;
  return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)) - VN_OFFSET);
}

/**
 * Khoảng ngày (giờ VN, gồm cả ngày đầu và ngày cuối) → điều kiện Prisma { gte, lt } trên cột thời điểm.
 * Không có from / to → undefined (không lọc). Ngày cuối trước ngày đầu thì đổi chỗ.
 */
export function vnDayRange(from?: string, to?: string): { gte?: Date; lt?: Date } | undefined {
  if (!from && !to) return undefined;
  let a = from ? vnStart(from) : undefined;
  let b = to ? new Date(vnStart(to).getTime() + 86_400_000) : undefined;
  if (a && b && b <= a) [a, b] = [new Date(b.getTime() - 86_400_000), new Date(a.getTime() + 86_400_000)];
  return { ...(a ? { gte: a } : {}), ...(b ? { lt: b } : {}) };
}
