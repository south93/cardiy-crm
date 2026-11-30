import { vnDayRange } from './date-range';

describe('Khoảng ngày theo giờ Việt Nam', () => {
  it('gồm trọn ngày đầu và ngày cuối', () => {
    expect(vnDayRange('2026-11-01', '2026-11-30')).toEqual({ gte: new Date('2026-10-31T17:00:00.000Z'), lt: new Date('2026-11-30T17:00:00.000Z') });
    expect(vnDayRange('2026-11-30', '2026-11-30')).toEqual({ gte: new Date('2026-11-29T17:00:00.000Z'), lt: new Date('2026-11-30T17:00:00.000Z') });
  });
  it('chỉ một đầu, không có gì, đảo ngược', () => {
    expect(vnDayRange('2026-11-01')).toEqual({ gte: new Date('2026-10-31T17:00:00.000Z') });
    expect(vnDayRange(undefined, '2026-11-01')).toEqual({ lt: new Date('2026-11-01T17:00:00.000Z') });
    expect(vnDayRange()).toBeUndefined();
    expect(vnDayRange('2026-11-30', '2026-11-01')).toEqual(vnDayRange('2026-11-01', '2026-11-30'));
  });
});
