import type { INestApplication } from '@nestjs/common';
import { buildXlsx } from '@cardiy/shared';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/** Nhập dòng hàng vào đơn từ file Excel (chi tiết đơn kiểu AppSheet): đọc + khớp danh mục, chưa ghi gì */
describe('Nhập dòng hàng vào đơn từ Excel', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let sales: string;
  let tech: string;
  const tag = `NL${Date.now().toString().slice(-6)}`;

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    sales = (await login(app, PHONES.sales)).token;
    tech = (await login(app, PHONES.tech)).token;
    await request(http).post('/api/products').set(bearer(owner)).send({ name: `Lốp Kumho 175/60R15 ECO ${tag}`, code: `${tag}-KH`, kind: 'PHU_TUNG', unit: 'Cái', salePrice: 1_100_000 }).expect(201);
    await request(http).post('/api/products').set(bearer(owner)).send({ name: `Ruột Maxxis 500-12 ${tag}`, code: `${tag}-RM`, kind: 'PHU_TUNG', unit: 'Cái', salePrice: 91_000 }).expect(201);
  });
  afterAll(() => app.close());

  it('file .xlsx: khớp tên / mã sau dấu |, giữ dòng ngoài danh mục, bỏ giá vốn & số lô', async () => {
    type R = { name: string; unit: string; price: number; qty: number; amount: number; cost: number; lot: string };
    const xlsx = buildXlsx(
      'Chi tiết đơn',
      [
        { header: 'Tên sản phẩm', value: (r: R) => r.name },
        { header: 'ĐVT', value: (r) => r.unit },
        { header: 'Giá bán', value: (r) => r.price },
        { header: 'Số lượng', value: (r) => r.qty },
        { header: 'Thành tiền', value: (r) => r.amount },
        { header: 'Giá vốn', value: (r) => r.cost },
        { header: 'Số lô', value: (r) => r.lot },
      ],
      [
        { name: `Lốp Kumho 175/60R15 ECO ${tag}`, unit: 'Cái', price: 1_089_000, qty: 2, amount: 2_178_000, cost: 1_973_160, lot: '1426 - Tồn: 2' },
        { name: `RUỘT MAXXIS | ${tag}-RM`, unit: 'Cái', price: 91_000, qty: 5, amount: 455_000, cost: 409_068, lot: '' },
        { name: 'Vỏ cũ thu lại', unit: 'Cái', price: 20_000, qty: 3, amount: 60_000, cost: 0, lot: '' },
      ],
    );
    const r = (await request(http).post('/api/orders/import-lines').set(bearer(sales)).attach('file', Buffer.from(xlsx), 'don.xlsx').expect(200)).body;
    expect(r.summary).toMatchObject({ lines: 3, matched: 2, manual: 1, total: 2_693_000 });
    expect(r.lines.map((l: { code: string | null; matched: string | null; quantity: number; unitPrice: number }) => [l.code, l.matched, l.quantity, l.unitPrice])).toEqual([
      [`${tag}-KH`, 'name', 2, 1_089_000],
      [`${tag}-RM`, 'code', 5, 91_000],
      [null, null, 3, 20_000],
    ]);
    expect(JSON.stringify(r)).not.toContain('1973160');

    // Dòng đọc được tạo đơn bình thường (có productId → giao xe trừ kho)
    const cn1 = (await request(http).get('/api/branches').set(bearer(owner))).body.find((b: { code: string }) => b.code === 'CN1').id;
    const c = (await request(http).post('/api/customers').set(bearer(sales)).send({ name: `Khách nhập dòng ${tag}` }).expect(201)).body;
    const o = await request(http)
      .post('/api/orders')
      .set(bearer(sales))
      .send({ branchId: cn1, customerId: c.id, items: r.lines.map((l: { kind: string; name: string; unit: string | null; quantity: number; unitPrice: number; discount: number; productId: string | null }) => ({ kind: l.kind, name: l.name, unit: l.unit, quantity: String(l.quantity), unitPrice: l.unitPrice, discount: l.discount, productId: l.productId })) })
      .expect(201);
    expect((await request(http).get(`/api/orders/${o.body.id}`).set(bearer(sales))).body.total).toBe(2_693_000);
  });

  it('file CSV; quyền tạo đơn; file không nhận ra', async () => {
    const csv = `Mã hàng,Tên hàng,SL,Đơn giá,Thành tiền\n${tag}-RM,,"5,00",91.000,400.000\n`;
    const r = (await request(http).post('/api/orders/import-lines').set(bearer(sales)).attach('file', Buffer.from(csv, 'utf8'), 'dong.csv').expect(200)).body;
    expect(r.lines[0]).toMatchObject({ code: `${tag}-RM`, quantity: 5, unitPrice: 91_000, discount: 55_000 });
    await request(http).post('/api/orders/import-lines').set(bearer(tech)).attach('file', Buffer.from(csv, 'utf8'), 'dong.csv').expect(403);
    const bad = await request(http).post('/api/orders/import-lines').set(bearer(sales)).attach('file', Buffer.from('A,B\n1,2\n', 'utf8'), 'x.csv').expect(400);
    expect(bad.body.message).toContain('Không nhận ra file');
  });
});
