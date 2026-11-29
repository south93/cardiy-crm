import { callDone, cashCategory, itemKind, isLotProduct, mapBranch, orderTime, ownerKey, parseNumber, parseVnDateTime, paymentMethod, slotStart } from './legacy-rules';

describe('luật chuyển dữ liệu AppSheet', () => {
  it('chi nhánh: CN5 gộp vào CN1, CN6–CN11 bỏ', () => {
    expect(['CN1', ' cn2 ', 'CN3', 'CN5', 'CN6', 'CN11', ''].map(mapBranch)).toEqual(['CN1', 'CN2', 'CN3', 'CN1', null, null, null]);
  });

  it('ngày giờ theo giờ Việt Nam; giờ tạo đơn đọc từ mã đơn', () => {
    expect(parseVnDateTime('26/05/2026')?.toISOString()).toBe('2026-05-25T17:00:00.000Z');
    expect(parseVnDateTime('26/05/2026 15:05:23')?.toISOString()).toBe('2026-05-26T08:05:23.000Z');
    expect(parseVnDateTime('31/02/2026')).toBeNull();
    expect(parseVnDateTime('2026-05-26')).toBeNull();
    expect(orderTime('DHB1505232605261', '26/05/2026')?.toISOString()).toBe('2026-05-26T08:05:23.000Z');
    // Ngày trong mã lệch ngày tạo → 12:00 ngày tạo
    expect(orderTime('DHB1505230101269', '26/05/2026')?.toISOString()).toBe('2026-05-26T05:00:00.000Z');
    expect(orderTime('DH-CU', '')).toBeNull();
  });

  it('số tiền, loại hạng mục, hình thức thanh toán', () => {
    expect([parseNumber('1250000'), parseNumber('-62205670'), parseNumber('1.250.000'), parseNumber('2,5'), parseNumber(''), parseNumber('abc')]).toEqual([1250000, -62205670, 1250000, 2.5, 0, 0]);
    expect([itemKind('Dịch vụ'), itemKind('Hàng hóa'), itemKind('QL lô/date')]).toEqual(['DICH_VU', 'PHU_TUNG', 'PHU_TUNG']);
    expect([isLotProduct('QL lô/date'), isLotProduct('Hàng hóa')]).toEqual([true, false]);
    expect([paymentMethod('CK'), paymentMethod('TM'), paymentMethod('')]).toEqual(['CHUYEN_KHOAN', 'TIEN_MAT', 'TIEN_MAT']);
  });

  it('khoản mục thu chi: thu bán hàng / công nợ / trả NCC tách riêng, nhóm tự đặt gom về khoản mục chuẩn', () => {
    expect(['Thu tiền bán hàng', 'Thu công nợ KH', 'Thu cọc', 'Khác'].map((g) => cashCategory('THU', g))).toEqual(['CU_THU_BAN_HANG', 'CU_THU_CONG_NO', 'THU_KHAC', 'THU_KHAC']);
    expect(
      ['TT ĐỐI TÁC NCC', 'Trả NCC', 'Tiền lương', 'Lương + Thưởng', 'Trích hoa hồng ( V.A.T ) tài xế', 'NHÀ XE. ABC', 'Giao Nhận xe X', 'Tiền điện', 'Tiền thuê nhà', 'CHI VẬN HÀNH', 'Khác'].map(
        (g) => cashCategory('CHI', g),
      ),
    ).toEqual(['CU_TRA_NCC', 'CU_TRA_NCC', 'LUONG', 'LUONG', 'LUONG', 'VAN_CHUYEN', 'VAN_CHUYEN', 'DIEN_NUOC', 'MAT_BANG', 'CHI_KHAC', 'CHI_KHAC']);
  });

  it('giờ hẹn, cuộc gọi đã xong, tách tên – SĐT', () => {
    expect([slotStart('8h-10h'), slotStart('14h30'), slotStart('8:15'), slotStart('chiều')]).toEqual([
      { h: 8, m: 0 },
      { h: 14, m: 30 },
      { h: 8, m: 15 },
      { h: 8, m: 0 },
    ]);
    expect([callDone('5. Đã sử dụng'), callDone('3. Đã báo giá'), callDone('')]).toEqual([true, false, false]);
    expect(ownerKey('Anh Test - 0900 123 456')).toEqual({ name: 'Anh Test', phoneDigits: '0900123456' });
    expect(ownerKey('Khách lẻ')).toEqual({ name: 'Khách lẻ', phoneDigits: '' });
  });
});
