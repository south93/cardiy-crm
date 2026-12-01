import { analyzeStockRows, type StockProductRef } from './stock-import-rules';

const P: StockProductRef[] = [
  { id: 'lop', code: 'LOP001', name: 'Lốp Mẫu 185/60R15', kind: 'PHU_TUNG', category: 'Lốp du lịch', parentCategory: 'Lốp xe' },
  { id: 'dau', code: 'DAU001', name: 'Dầu máy mẫu 4L', kind: 'PHU_TUNG', category: 'Dầu nhớt', parentCategory: null },
  { id: 'dv', code: 'DV001', name: 'Công thay dầu', kind: 'DICH_VU', category: null, parentCategory: null },
];
const ctx = { products: P, branches: [{ id: 'cn1', code: 'CN1' }, { id: 'cn2', code: 'CN2' }], defaultBranchId: 'cn1', now: new Date('2026-12-01T00:00:00Z') };

describe('Nhập tồn kho từ file', () => {
  it('khớp theo mã / tên, lốp lấy DOT làm số lô & lô date, hàng khác ngày hoặc tháng/năm', () => {
    const r = analyzeStockRows(
      ['Mã hàng', 'Tên hàng', 'Số lượng', 'Giá vốn', 'Số lô', 'Lô date', 'Chi nhánh'],
      [
        ['LOP001', '', '4', '1.250.000', '', '2625', ''],
        ['lop001', '', '2', '1250000', 'DOT 4824', '', 'CN2'],
        ['', 'Dầu máy mẫu 4L', '10', '245454.55', 'L01', '15/06/2025', ''],
        ['DAU001', '', '1,5', '', '', '06/2025', ''],
        ['DV001', '', '1', '', '', '', ''],
        ['KHONGCO', '', '1', '', '', '', ''],
        ['DAU001', '', '0', '', '', '', ''],
        ['DAU001', '', '3', '', '', '31/02/2025', ''],
        ['LOP001', '', '1', '', '', '', 'CN9'],
      ],
      ctx,
    );
    expect(r.lines).toHaveLength(5);
    expect(r.lines[0]).toMatchObject({ productId: 'lop', branchId: 'cn1', quantity: 4, unitCost: 1250000, lotNo: '2625', mfg: '2625', tire: true });
    expect(r.lines[1]).toMatchObject({ branchId: 'cn2', lotNo: 'DOT 4824', mfg: 'DOT 4824' });
    expect(r.lines[2]).toMatchObject({ productId: 'dau', quantity: 10, unitCost: 245455, lotNo: 'L01', mfg: '15/06/2025', tire: false });
    expect(r.lines[3]).toMatchObject({ quantity: 1.5, mfg: '06/2025' });
    // Lô date sai: vẫn nhập, cảnh báo
    expect(r.lines[4]).toMatchObject({ quantity: 3, mfg: null });
    expect(r.issues.map((i) => i.level)).toEqual(['error', 'error', 'error', 'warning', 'error']);
    expect(r.summary).toMatchObject({ lines: 5, products: 2, withLotDate: 4, branches: 2, skipped: 4 });
  });

  it('thiếu cột bắt buộc → báo không nhận ra file', () => {
    expect(() => analyzeStockRows(['Tên hàng', 'Giá'], [], ctx)).toThrow('Không nhận ra file tồn kho');
  });
});
