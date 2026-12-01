import { allocateFifo, isTireProduct, lotValue, parseLotMfg } from './lot-rules';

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

describe('Lô date', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const ymd = (d: Date) => d.toISOString().slice(0, 10);

  it('lốp đọc mã DOT tuần/năm', () => {
    for (const raw of ['2625', 'DOT 2625', 'dot2625', '26/2025', '26/25']) {
      const r = parseLotMfg(raw, true, now)!;
      expect(r).toMatchObject({ precision: 'WEEK', dot: '2625' });
      expect(ymd(r.date)).toBe('2025-06-23'); // thứ Hai tuần ISO 26/2025
    }
    expect(ymd(parseLotMfg('0126', true, now)!.date)).toBe('2025-12-29'); // tuần 1/2026 bắt đầu từ cuối 2025
    expect(() => parseLotMfg('5425', true, now)).toThrow('DOT');
    expect(() => parseLotMfg('15/06/2025', true, now)).toThrow('DOT');
  });

  it('hàng khác đọc ngày/tháng/năm hoặc tháng/năm', () => {
    expect(parseLotMfg('15/06/2025', false, now)).toMatchObject({ precision: 'DAY', dot: null });
    expect(ymd(parseLotMfg('15-06-2025', false, now)!.date)).toBe('2025-06-15');
    expect(ymd(parseLotMfg('2025-06-15', false, now)!.date)).toBe('2025-06-15');
    expect(parseLotMfg('06/2025', false, now)).toMatchObject({ precision: 'MONTH' });
    expect(ymd(parseLotMfg('6/2025', false, now)!.date)).toBe('2025-06-01');
    expect(ymd(parseLotMfg('2025-06', false, now)!.date)).toBe('2025-06-01');
    expect(parseLotMfg('', false, now)).toBeNull();
    expect(() => parseLotMfg('31/02/2025', false, now)).toThrow('không hợp lệ');
    expect(() => parseLotMfg('13/2025', false, now)).toThrow('không hợp lệ');
    expect(() => parseLotMfg('01/01/2030', false, now)).toThrow('không hợp lệ');
  });

  it('nhận diện lốp theo nhóm / tên', () => {
    expect(isTireProduct({ name: 'Michelin 215/55R17', category: 'Lốp du lịch', parentCategory: 'Lốp xe' })).toBe(true);
    expect(isTireProduct({ name: 'Lốp Bridgestone 185/60R15' })).toBe(true);
    expect(isTireProduct({ name: 'Ruột xe 15', category: 'RUỘT - YẾM' })).toBe(false);
    expect(isTireProduct({ name: 'Ắc quy GS 45Ah', category: 'BÌNH ẮC QUY' })).toBe(false);
  });
});
