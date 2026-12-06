import { searchKey } from '@cardiy/shared';
import { analyzeOrderLines, type OrderImportProduct } from './order-import-rules';

const P = (id: string, code: string, name: string, kind: 'PHU_TUNG' | 'DICH_VU' = 'PHU_TUNG', salePrice = 0): OrderImportProduct => ({ id, code, name, kind, unit: 'Cái', salePrice, searchText: searchKey(`${code} ${name}`) });
const products = [
  P('p1', 'LOP-MICH-2155517', 'Michelin 215/55R17 94V Primacy 5 - Thái Lan'),
  P('p2', 'R82520MX', 'Ruột 825-20 MX'),
  P('p3', 'RUOT-MAX-50012', 'Ruột Maxxis 500-12', 'PHU_TUNG', 91000),
  P('p4', 'CAN-MAM', 'Cân mâm bấm chì', 'DICH_VU'),
  P('p5', 'LOP-MICH-2156016', 'Michelin 215/60R16 99V Primacy 5 - Thái Lan'),
];
const headers = ['Tên sản phẩm', 'ĐVT', 'Giá bán', 'Số lượng', 'Thành tiền', 'Giá vốn', 'Số lô'];

describe('Nhập dòng hàng vào đơn từ file', () => {
  it('đọc file chi tiết đơn kiểu AppSheet: khớp tên, mã sau dấu |, gần đúng; bỏ giá vốn / số lô', () => {
    const r = analyzeOrderLines(
      headers,
      [
        ['Michelin 215/55R17 94V Primacy 5 - Thái Lan', 'Cái', '3.070.000', '2,00', '6.140.000', '6.160.000', '3726_011226'],
        ['RUỘT 825-20 MX | R82520MX', 'Cái', '328000', '1,00', '328000', '0', ''],
        ['RUỘT MAXXIS 500-12', 'Cái', '91.000', '5,00', '455.000', '409.068', ''],
        ['Michelin 215/60R16 99V Prima...', 'Cái', '2771000', '1', '2771000', '2670000', '2526_210926'],
        ['Vỏ cũ', 'Cái', '20.000', '3', '60.000', '', ''],
        ['Ra vào lốp', 'Lần', '50.000', '1', '50.000', '', ''],
      ],
      products,
    );
    expect(r.lines[5]).toMatchObject({ kind: 'DICH_VU', matched: null });
    expect(r.lines.slice(0, 5).map((l) => [l.productId, l.matched, l.quantity, l.unitPrice, l.discount])).toEqual([
      ['p1', 'name', 2, 3_070_000, 0],
      ['p2', 'code', 1, 328_000, 0],
      ['p3', 'name', 5, 91_000, 0],
      ['p5', 'fuzzy', 1, 2_771_000, 0],
      [null, null, 3, 20_000, 0],
    ]);
    expect(r.lines[4]).toMatchObject({ name: 'Vỏ cũ', kind: 'PHU_TUNG', unit: 'Cái' });
    expect(r.lines[1]!.name).toBe('Ruột 825-20 MX');
    expect(r.summary).toMatchObject({ lines: 6, matched: 4, manual: 2, total: 6_140_000 + 328_000 + 455_000 + 2_771_000 + 60_000 + 50_000 });
    expect(JSON.stringify(r.lines)).not.toContain('6160000');
  });

  it('thiếu đơn giá thì tính từ thành tiền; thành tiền thấp hơn thì ghi giảm giá; bỏ dòng thanh toán âm / số lượng sai', () => {
    const r = analyzeOrderLines(
      ['Mã hàng', 'Tên hàng', 'SL', 'Đơn giá', 'Thành tiền'],
      [
        ['CAN-MAM', '', '2', '', '200.000'],
        ['', 'Ruột Maxxis 500-12', '5', '91.000', '400.000'],
        ['', 'Thanh toán chuyển khoản', '1', '(50.000.000)', '(50.000.000)'],
        ['', 'Lốp lạ', 'abc', '100', '100'],
        ['XYZ-KHONG-CO', 'Hàng ngoài', '1', '50000', ''],
      ],
      products,
    );
    expect(r.lines.map((l) => [l.name, l.kind, l.unitPrice, l.discount])).toEqual([
      ['Cân mâm bấm chì', 'DICH_VU', 100_000, 0],
      ['Ruột Maxxis 500-12', 'PHU_TUNG', 91_000, 55_000],
      ['Hàng ngoài', 'PHU_TUNG', 50_000, 0],
    ]);
    expect(r.issues.map((i) => i.level)).toEqual(expect.arrayContaining(['error', 'warning', 'info']));
    expect(r.issues.find((i) => i.message.includes('giá âm'))).toBeTruthy();
  });

  it('báo lỗi khi không có cột tên / mã', () => {
    expect(() => analyzeOrderLines(['A', 'B'], [['1', '2']], products)).toThrow('Không nhận ra file');
  });
});
