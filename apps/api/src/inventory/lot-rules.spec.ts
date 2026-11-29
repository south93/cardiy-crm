import { allocateFifo, lotValue } from './lot-rules';

describe('Quản lý lô: xuất trước nhập trước', () => {
  const lots = [
    { id: 'cu', qtyLeft: 2, unitCost: 1_000_000 },
    { id: 'rong', qtyLeft: 0, unitCost: 5 },
    { id: 'moi', qtyLeft: 4, unitCost: 1_200_000 },
  ];
  it('lấy lô cũ trước, bỏ lô đã hết; giá vốn bình quân theo lô thực xuất', () => {
    const r = allocateFifo(lots, 3, 999);
    expect(r.takes).toEqual([
      { lotId: 'cu', qty: 2, unitCost: 1_000_000 },
      { lotId: 'moi', qty: 1, unitCost: 1_200_000 },
    ]);
    expect(r.shortfall).toBe(0);
    expect(r.unitCost).toBe(Math.round((2 * 1_000_000 + 1_200_000) / 3));
  });
  it('không đủ hàng trong lô: phần thiếu tính theo giá vốn sản phẩm', () => {
    const r = allocateFifo(lots, 8, 1_100_000);
    expect(r.shortfall).toBe(2);
    expect(r.unitCost).toBe(Math.round((2 * 1_000_000 + 4 * 1_200_000 + 2 * 1_100_000) / 8));
  });
  it('số lẻ (lít dầu) và giá trị tồn', () => {
    const r = allocateFifo(
      [
        { id: 'a', qtyLeft: 1.5, unitCost: 100_000 },
        { id: 'b', qtyLeft: 4, unitCost: 120_000 },
      ],
      2.25,
      0,
    );
    expect(r.takes.map((t) => t.qty)).toEqual([1.5, 0.75]);
    expect(
      lotValue([
        { qtyLeft: 2, unitCost: 10 },
        { qtyLeft: -1, unitCost: 99 },
      ]),
    ).toBe(20);
  });
});
