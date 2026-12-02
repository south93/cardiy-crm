import { adjustmentsSum, checkAdjustments, intakeUpdateError, lineAmount, orderTotals, paymentState, photoDeleteError, photoUploadError, quantityHundredths, transitionError } from './order-rules';

describe('Luật đơn hàng', () => {
  it('số lượng: tối đa 2 số lẻ, dấu phẩy hoặc chấm, phải > 0', () => {
    expect(quantityHundredths('1')).toBe(100);
    expect(quantityHundredths('1,5')).toBe(150);
    expect(quantityHundredths(0.25)).toBe(25);
    expect(quantityHundredths('0')).toBeNull();
    expect(quantityHundredths('1.234')).toBeNull();
    expect(quantityHundredths('-1')).toBeNull();
    expect(quantityHundredths('abc')).toBeNull();
  });

  it('thành tiền dòng: làm tròn đồng, trừ giảm giá dòng', () => {
    expect(lineAmount({ quantity: 4, unitPrice: 1_850_000 })).toBe(7_400_000);
    expect(lineAmount({ quantity: '4.5', unitPrice: 135_000, discount: 7_500 })).toBe(600_000);
    expect(lineAmount({ quantity: '0.33', unitPrice: 10_001 })).toBe(3_300);
    expect(() => lineAmount({ quantity: 1, unitPrice: 100, discount: 101 })).toThrow('Giảm giá dòng');
    expect(() => lineAmount({ quantity: 1, unitPrice: -1 })).toThrow('Đơn giá');
  });

  it('tổng đơn = tổng dòng − giảm giá đơn; giảm giá không vượt tổng', () => {
    const items = [
      { quantity: 1, unitPrice: 350_000 },
      { quantity: 4, unitPrice: 1_850_000, discount: 400_000 },
    ];
    expect(orderTotals(items, 50_000)).toEqual({ subtotal: 7_350_000, vat: 0, total: 7_300_000 });
    expect(orderTotals([], 0)).toEqual({ subtotal: 0, vat: 0, total: 0 });
    expect(() => orderTotals(items, 8_000_000)).toThrow('Giảm giá đơn');
  });

  it('VAT theo % từng dòng, chiết khấu đơn chia theo tỷ lệ trước khi tính thuế', () => {
    const items = [
      { quantity: 4, unitPrice: 2_000_000, vatRate: 8 }, // 8.000.000
      { quantity: 1, unitPrice: 2_000_000, vatRate: 0 }, // 2.000.000
    ];
    expect(orderTotals(items, 0)).toEqual({ subtotal: 10_000_000, vat: 640_000, total: 10_640_000 });
    // CK đơn 1.000.000 = 10% → dòng 1 còn 7.200.000 → VAT 576.000
    expect(orderTotals(items, 1_000_000)).toEqual({ subtotal: 10_000_000, vat: 576_000, total: 9_576_000 });
    expect(() => orderTotals([{ quantity: 1, unitPrice: 1, vatRate: 101 }], 0)).toThrow('% thuế');
  });

  it('chuyển trạng thái: đúng mũi tên và đúng quyền', () => {
    const ktv = new Set(['ro.view', 'ro.task.update']);
    const bh = new Set(['ro.view', 'ro.manage']);
    const ql = new Set(['ro.view', 'ro.manage', 'ro.approve']);
    expect(transitionError('TIEP_NHAN', 'DANG_SUA', ktv)).toBeNull();
    expect(transitionError('DANG_SUA', 'HOAN_THANH', ktv)).toBeNull();
    expect(transitionError('HOAN_THANH', 'DA_GIAO', ktv)).toMatch(/không có quyền/);
    expect(transitionError('HOAN_THANH', 'DA_GIAO', bh)).toBeNull();
    expect(transitionError('TIEP_NHAN', 'HUY', bh)).toMatch(/không có quyền/);
    expect(transitionError('TIEP_NHAN', 'HUY', ql)).toBeNull();
    expect(transitionError('TIEP_NHAN', 'DA_GIAO', ql)).toMatch(/Không chuyển được/);
    expect(transitionError('DA_GIAO', 'HUY', ql)).toMatch(/Không chuyển được/);
  });

  it('trạng thái tiền', () => {
    expect(paymentState(100, 0)).toBe('CHUA_THU');
    expect(paymentState(100, 40)).toBe('THU_MOT_PHAN');
    expect(paymentState(100, 100)).toBe('DA_THU_DU');
    expect(paymentState(0, 0)).toBe('DA_THU_DU');
  });

  it('hiện trạng tiếp nhận & hình ảnh 2 đầu: CVDV quản lý ảnh tiếp nhận, KTV chỉ tải/xoá ảnh kiểm tra & hoàn tất trên xe mình làm', () => {
    const bh = new Set(['ro.view', 'ro.manage', 'file.upload']);
    const ktv = new Set(['ro.view', 'ro.task.update', 'file.upload']);
    const cs = new Set(['ro.view', 'file.upload']);

    // Hiện trạng tiếp nhận
    expect(intakeUpdateError('TIEP_NHAN', bh)).toBeNull();
    expect(intakeUpdateError('TIEP_NHAN', ktv)?.kind).toBe('forbidden');
    expect(intakeUpdateError('DA_GIAO', bh)?.kind).toBe('conflict');

    // Tải ảnh tiếp nhận: chỉ CVDV/QL (ro.manage)
    expect(photoUploadError({ status: 'TIEP_NHAN', stage: 'TIEP_NHAN', permissions: bh, technicianId: null, membershipId: 'm-bh' })).toBeNull();
    expect(photoUploadError({ status: 'TIEP_NHAN', stage: 'TIEP_NHAN', permissions: ktv, technicianId: 'm-ktv1', membershipId: 'm-ktv1' })?.kind).toBe('forbidden');

    // Tải ảnh kiểm tra & hoàn tất dịch vụ: KTV phụ trách (hoặc chưa giao KTV) và CVDV đều được tải
    expect(photoUploadError({ status: 'DANG_SUA', stage: 'KIEM_TRA', permissions: ktv, technicianId: null, membershipId: 'm-ktv1' })).toBeNull();
    expect(photoUploadError({ status: 'DANG_SUA', stage: 'HOAN_TAT', permissions: ktv, technicianId: 'm-ktv1', membershipId: 'm-ktv1' })).toBeNull();
    expect(photoUploadError({ status: 'DANG_SUA', stage: 'HOAN_TAT', permissions: ktv, technicianId: 'm-ktv2', membershipId: 'm-ktv1' })?.kind).toBe('forbidden');
    expect(photoUploadError({ status: 'DANG_SUA', stage: 'HOAN_TAT', permissions: cs, technicianId: null, membershipId: 'm-cs' })?.kind).toBe('forbidden');
    expect(photoUploadError({ status: 'DA_GIAO', stage: 'HOAN_TAT', permissions: bh, technicianId: 'm-ktv1', membershipId: 'm-bh' })?.kind).toBe('conflict');

    // Xoá ảnh: KTV không xoá được ảnh tiếp nhận của CVDV và không xoá được ảnh của người khác
    expect(photoDeleteError({ status: 'DANG_SUA', stage: 'TIEP_NHAN', permissions: ktv, technicianId: 'm-ktv1', membershipId: 'm-ktv1', uploadedBy: 'u-bh', userId: 'u-ktv1' })?.kind).toBe('forbidden');
    expect(photoDeleteError({ status: 'DANG_SUA', stage: 'HOAN_TAT', permissions: ktv, technicianId: 'm-ktv1', membershipId: 'm-ktv1', uploadedBy: 'u-bh', userId: 'u-ktv1' })?.kind).toBe('forbidden');
    expect(photoDeleteError({ status: 'DANG_SUA', stage: 'HOAN_TAT', permissions: ktv, technicianId: 'm-ktv1', membershipId: 'm-ktv1', uploadedBy: 'u-ktv1', userId: 'u-ktv1' })).toBeNull();
    expect(photoDeleteError({ status: 'DANG_SUA', stage: 'HOAN_TAT', permissions: bh, technicianId: 'm-ktv1', membershipId: 'm-bh', uploadedBy: 'u-ktv1', userId: 'u-bh' })).toBeNull();
    expect(photoDeleteError({ status: 'HUY', stage: 'TIEP_NHAN', permissions: bh, technicianId: null, membershipId: 'm-bh', uploadedBy: 'u-bh', userId: 'u-bh' })?.kind).toBe('conflict');
  });
});


describe('Dòng thêm dưới phần tổng (phí khác / giảm thêm)', () => {
  const items = [{ quantity: '2', unitPrice: 500_000, discount: 0, vatRate: 10 }];
  it('cộng thẳng vào tổng, không tính VAT', () => {
    expect(orderTotals(items, 0, 300_000)).toEqual({ subtotal: 1_000_000, vat: 100_000, total: 1_400_000 });
    expect(orderTotals(items, 0, -100_000).total).toBe(1_000_000);
    expect(() => orderTotals(items, 0, -2_000_000)).toThrow('nhỏ hơn 0');
  });
  it('kiểm tên / số tiền / số dòng', () => {
    expect(checkAdjustments([{ label: ' Phí cứu hộ ', amount: 300_000 }])).toEqual([{ label: 'Phí cứu hộ', amount: 300_000 }]);
    expect(() => checkAdjustments([{ label: '', amount: 1 }])).toThrow('Tên');
    expect(() => checkAdjustments([{ label: 'X', amount: 0 }])).toThrow('Số tiền');
    expect(() => checkAdjustments(Array.from({ length: 11 }, () => ({ label: 'X', amount: 1 })))).toThrow('10');
    expect(adjustmentsSum([{ amount: 300_000 }, { amount: -100_000n }])).toBe(200_000);
  });
});
