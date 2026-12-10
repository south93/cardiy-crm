import type { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { bearer, createApp, login, PHONES, randomPhone } from './helpers';

/** Khách hàng: Facebook + thông tin xuất hoá đơn (cá nhân / doanh nghiệp), tra cứu MST */
describe('Khách hàng: Facebook & thông tin xuất hoá đơn', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let sales: string;
  let owner: string;
  let fake: Server;

  beforeAll(async () => {
    // Dịch vụ tra cứu MST giả (dạng VietQR): 0100109106 có, mã khác không có
    fake = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url?.endsWith('/0100109106')) res.end(JSON.stringify({ code: '00', data: { name: 'CÔNG TY TNHH MẪU VIỆT NAM', shortName: 'MẪU VN', address: '1 Đường Mẫu, Phường Mẫu, Hà Nội' } }));
      else res.end(JSON.stringify({ code: '52', desc: 'Không tìm thấy', data: null }));
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
    app = await createApp({ TAX_LOOKUP_URL: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/business/{mst}` });
    http = app.getHttpServer();
    sales = (await login(app, PHONES.sales)).token;
    owner = (await login(app, PHONES.owner)).token;
  });
  afterAll(async () => {
    await app.close();
    fake.close();
  });

  it('tra cứu MST: kiểm định dạng, có / không có doanh nghiệp', async () => {
    const r = (await request(http).get('/api/customers/tax-lookup').query({ mst: '0100109106' }).set(bearer(sales)).expect(200)).body;
    expect(r).toMatchObject({ taxCode: '0100109106', name: 'CÔNG TY TNHH MẪU VIỆT NAM', address: '1 Đường Mẫu, Phường Mẫu, Hà Nội' });
    await request(http).get('/api/customers/tax-lookup').query({ mst: '0312345678' }).set(bearer(sales)).expect(404);
    await request(http).get('/api/customers/tax-lookup').query({ mst: '123' }).set(bearer(sales)).expect(400);
  });

  it('doanh nghiệp: bắt buộc MST, tên công ty, địa chỉ; lưu và đọc lại; đổi sang cá nhân; xoá thông tin hoá đơn', async () => {
    const base = { type: 'COMPANY', name: 'Công ty Vận tải Mẫu', phone: randomPhone(), facebook: 'facebook.com/vantaimau' };
    const dn = { kind: 'DOANH_NGHIEP', name: 'CÔNG TY TNHH VẬN TẢI MẪU', address: '12 Đường Số 3', province: 'Đồng Nai', ward: 'Phường Trấn Biên', buyerName: 'Chị Lan', budgetCode: '1234567', email: 'ketoan@mau.vn', phone: '0283 999 888', bankCode: 'VCB', bankAccount: '0071 0000 12345' };
    await request(http).post('/api/customers').set(bearer(sales)).send({ ...base, invoice: dn }).expect(400); // thiếu MST
    await request(http).post('/api/customers').set(bearer(sales)).send({ ...base, taxCode: '0312', invoice: dn }).expect(400);
    await request(http).post('/api/customers').set(bearer(sales)).send({ ...base, phone: randomPhone(), taxCode: '0312345678', invoice: { ...dn, address: '' } }).expect(400);
    const c = (await request(http).post('/api/customers').set(bearer(sales)).send({ ...base, phone: randomPhone(), taxCode: '0312345678001', invoice: dn }).expect(201)).body;

    const g = (await request(http).get(`/api/customers/${c.id}`).set(bearer(sales)).expect(200)).body;
    expect(g).toMatchObject({ taxCode: '0312345678-001', facebook: 'facebook.com/vantaimau' });
    expect(g.invoice).toMatchObject({ kind: 'DOANH_NGHIEP', name: 'CÔNG TY TNHH VẬN TẢI MẪU', province: 'Đồng Nai', budgetCode: '1234567', phone: '0283999888', bankCode: 'VCB', bankAccount: '0071000012345', idNumber: null });

    // Cá nhân: CCCD 12 số; sai thì chặn
    await request(http).patch(`/api/customers/${c.id}`).set(bearer(sales)).send({ invoice: { kind: 'CA_NHAN', idNumber: '12345' } }).expect(400);
    await request(http).patch(`/api/customers/${c.id}`).set(bearer(sales)).send({ invoice: { kind: 'CA_NHAN', name: 'Hộ KD Mẫu', idNumber: '001099012345', passportNo: 'c1234567', budgetCode: 'bỏ' } }).expect(200);
    const p = (await request(http).get(`/api/customers/${c.id}`).set(bearer(sales))).body;
    expect(p.invoice).toMatchObject({ kind: 'CA_NHAN', name: 'Hộ KD Mẫu', idNumber: '001099012345', passportNo: 'C1234567', budgetCode: null });
    expect(p.facebook).toBe('facebook.com/vantaimau');

    // Nhật ký không chứa số CCCD
    const logs = (await request(http).get('/api/audit-logs').query({ entityId: c.id }).set(bearer(owner))).body;
    expect(JSON.stringify(logs)).not.toContain('001099012345');

    // Xoá thông tin hoá đơn; sửa Facebook
    await request(http).patch(`/api/customers/${c.id}`).set(bearer(sales)).send({ invoice: null, facebook: '' }).expect(200);
    const z = (await request(http).get(`/api/customers/${c.id}`).set(bearer(sales))).body;
    expect(z.invoice).toBeNull();
    expect(z.facebook).toBeNull();
    await request(http).patch(`/api/customers/${c.id}`).set(bearer(sales)).send({ invoice: { kind: 'CA_NHAN', bankCode: 'XYZ' } }).expect(400);
  });
});
