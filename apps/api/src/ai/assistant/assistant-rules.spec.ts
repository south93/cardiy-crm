import { checkBaseUrl, checkHeaders, cleanRoleLimits, extractJson, isPrivateIp, matchSafetyItem, normalizeOcr, ocrToInspection, userLimitOf } from './assistant-rules';

const dns = (ips: string[]) => async () => ips;

describe('Base URL nhà cung cấp AI', () => {
  it('nhận https tên miền công khai, bỏ dấu / cuối', async () => {
    await expect(checkBaseUrl('https://api.example.com/v1/', false, dns(['93.184.216.34']))).resolves.toBe('https://api.example.com/v1');
  });
  it('chặn http, localhost, IP nội bộ, tên miền trỏ về mạng nội bộ', async () => {
    await expect(checkBaseUrl('http://api.example.com/v1', false, dns(['93.184.216.34']))).rejects.toThrow('https');
    await expect(checkBaseUrl('https://localhost:8080/v1', false, dns(['127.0.0.1']))).rejects.toThrow('nội bộ');
    await expect(checkBaseUrl('https://10.0.0.5/v1', false, dns([]))).rejects.toThrow('nội bộ');
    await expect(checkBaseUrl('https://[::1]/v1', false, dns([]))).rejects.toThrow('nội bộ');
    await expect(checkBaseUrl('https://evil.example.com', false, dns(['169.254.169.254']))).rejects.toThrow('nội bộ');
    await expect(checkBaseUrl('https://u:p@api.example.com', false, dns(['93.184.216.34']))).rejects.toThrow('mật khẩu');
  });
  it('cho phép mạng nội bộ khi máy chủ bật AI_ALLOW_PRIVATE_URL', async () => {
    await expect(checkBaseUrl('http://127.0.0.1:11434/v1', true, dns([]))).resolves.toBe('http://127.0.0.1:11434/v1');
  });
  it('nhận diện IP nội bộ', () => {
    expect(['192.168.1.2', '172.20.0.1', '100.64.1.1', '::ffff:10.0.0.1', 'fd00::1'].every(isPrivateIp)).toBe(true);
    expect(['8.8.8.8', '172.32.0.1', '2606:4700::1111'].some(isPrivateIp)).toBe(false);
  });
});

describe('Header thêm', () => {
  it('kiểm tên và giá trị', () => {
    expect(checkHeaders([{ name: ' X-Api-Key ', value: ' abc ' }])).toEqual({ 'X-Api-Key': 'abc' });
    expect(() => checkHeaders([{ name: 'Bad Header', value: 'x' }])).toThrow('không hợp lệ');
    expect(() => checkHeaders([{ name: 'X-A', value: 'a\r\nInjected: 1' }])).toThrow('không hợp lệ');
    expect(() => checkHeaders([{ name: 'Host', value: 'x' }])).toThrow('Host');
  });
});

describe('Hạn mức theo vai trò', () => {
  it('lấy mức cao nhất của các vai trò có đặt riêng, không thì mặc định', () => {
    expect(userLimitOf(['KTV'], { KTV: 10, CG: 200 }, 30)).toBe(10);
    expect(userLimitOf(['KTV', 'QL'], { KTV: 10, QL: 50 }, 30)).toBe(50);
    expect(userLimitOf(['BH'], { KTV: 10 }, 30)).toBe(30);
    expect(userLimitOf(['BH'], { BH: 0 }, 30)).toBe(0);
  });
  it('làm sạch hạn mức nhập từ form', () => {
    expect(cleanRoleLimits({ CG: '200', KTV: 5, 'x y': 3, BH: -1, KT: '' })).toEqual({ CG: 200, KTV: 5 });
  });
});

describe('Đọc ảnh phiếu kiểm tra', () => {
  const sample = {
    docType: 'phieu_kiem_tra',
    customerName: 'Khách Mẫu',
    plate: '30A99999',
    odometerKm: '65.567',
    tyres: { FL: { size: '225/55R19', brand: 'Kumho', tread: 7.1, pressure: 2.5, dot: '1926' }, RR: { tread: '7,5', pressure: 99 } },
    safety: [
      { item: 'Lốp', level: 'TOT', note: null },
      { item: 'Má phanh', level: 'CHU_Y', note: '6mm 4mm' },
      { item: 'Lọc gió điều hòa', level: 'CHU_Y', note: 'Dơ' },
      { item: 'Hạng mục lạ', level: 'XAU', note: null },
    ],
    note: 'Đĩa trước + sau phải sọc',
    lines: [
      { group: 'Phanh', description: 'Bố thắng', quantity: 1, unitPrice: 520, amount: null },
      { group: 'Dầu động cơ', description: 'Q9000', quantity: 4.5, unitPrice: 215, amount: 967 },
    ],
    total: 1467,
  };

  it('chuẩn hoá số liệu, nhân nghìn khi phiếu ghi giá tắt', () => {
    const r = normalizeOcr(sample);
    expect(r.odometerKm).toBe(65567);
    expect(r.tyres.FL).toMatchObject({ size: '225/55R19', tread: 7.1, pressure: 2.5, dot: '1926' });
    expect(r.tyres.RR).toMatchObject({ tread: 7.5, pressure: null });
    expect(r.moneyInThousands).toBe(true);
    expect(r.lines[0]).toMatchObject({ unitPrice: 520_000 });
    expect(r.total).toBe(1_467_000);
    expect(r.safety[3]!.level).toBeNull();
  });

  it('không nhân nghìn khi giá đã ghi đủ', () => {
    const r = normalizeOcr({ lines: [{ description: 'Thay dầu', unitPrice: 450000 }], total: 450000 });
    expect(r.moneyInThousands).toBe(false);
    expect(r.total).toBe(450000);
  });

  it('khớp hạng mục an toàn trên phiếu giấy với hệ thống', () => {
    expect(matchSafetyItem('Lốp')).toBe('Lốp xe');
    expect(matchSafetyItem('Má phanh')).toBe('Má phanh');
    expect(matchSafetyItem('Lọc gió máy lạnh')).toBe('Lọc gió điều hòa');
    expect(matchSafetyItem('Không có')).toBeNull();
  });

  it('đổi sang dữ liệu phiếu kiểm tra', () => {
    const d = ocrToInspection(normalizeOcr(sample));
    expect(d.tyres?.FL).toEqual({ brand: '225/55R19 Kumho DOT 1926', tread: 7.1, pressure: 2.5 });
    expect(d.safety).toEqual({ 'Lốp xe': 'TOT', 'Má phanh': 'CHU_Y', 'Lọc gió điều hòa': 'CHU_Y' });
    expect(d.recommendation).toContain('Má phanh: 6mm 4mm');
    expect(d.suggestions).toContain('Bố thắng');
  });

  it('lấy JSON trong câu trả lời có bọc ```json', () => {
    expect(extractJson('Đây:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('không có json')).toBeNull();
  });
});
