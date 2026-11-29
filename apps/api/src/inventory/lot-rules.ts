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
