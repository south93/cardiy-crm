import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

/** Đã cọc, dư nợ cũ, dòng thêm dưới phần tổng (dữ liệu giả) */
describe('Đơn hàng: thu cọc, dư nợ cũ, dòng thêm dưới tổng', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let sales: string;
  let cn1: string;

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    sales = (await login(app, PHONES.sales)).token;
    cn1 = (await request(http).get('/api/branches').set(bearer(sales))).body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  const customer = async () => {
    const c = (await request(http).post('/api/customers').set(bearer(sales)).send({ name: 'Khách cọc nợ cũ', phone: randomPhone(), vehicle: { plate: randomPlate() } }).expect(201)).body;
    const d = (await request(http).get(`/api/customers/${c.id}`).set(bearer(sales)).expect(200)).body;
    return { id: c.id as string, vehicleId: d.vehicles[0].id as string };
  };
  const item = (unitPrice: number) => ({ kind: 'DICH_VU', name: 'Công thay lốp', quantity: 1, unitPrice });

  it('tạo đơn có dòng thêm + thu cọc; phiếu in: dư nợ cũ, đã cọc, tổng thanh toán, còn lại', async () => {
    const c = await customer();
    // Đơn cũ giao xe còn nợ 400.000 → dư nợ cũ
    const old = (await request(http).post('/api/orders').set(bearer(sales)).send({ branchId: cn1, customerId: c.id, items: [item(400_000)] }).expect(201)).body;
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request(http).post(`/api/orders/${old.id}/status`).set(bearer(sales)).send({ to }).expect(200);
    await request(http).post(`/api/orders/${old.id}/status`).set(bearer(sales)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);

    // Cọc lớn hơn tổng / dòng giảm làm âm tổng → từ chối
    await request(http)
      .post('/api/orders')
      .set(bearer(sales))
      .send({ branchId: cn1, customerId: c.id, vehicleId: c.vehicleId, items: [item(1_000_000)], deposit: { amount: 2_000_000, method: 'TIEN_MAT' } })
      .expect(400);
    await request(http)
      .post('/api/orders')
      .set(bearer(sales))
      .send({ branchId: cn1, customerId: c.id, vehicleId: c.vehicleId, items: [item(1_000_000)], adjustments: [{ label: 'Giảm thêm', amount: -1_500_000 }] })
      .expect(400);

    const o = (
      await request(http)
        .post('/api/orders')
        .set(bearer(sales))
        .send({
          branchId: cn1,
          customerId: c.id,
          vehicleId: c.vehicleId,
          items: [item(6_000_000)],
          adjustments: [
            { label: 'Phí cứu hộ', amount: 300_000 },
            { label: 'Giảm thêm', amount: -265_000 },
          ],
          deposit: { amount: 1_000_000, method: 'CHUYEN_KHOAN' },
        })
        .expect(201)
    ).body;
    const d = (await request(http).get(`/api/orders/${o.id}`).set(bearer(sales)).expect(200)).body;
    expect(d).toMatchObject({ subtotal: 6_000_000, total: 6_035_000, paid: 1_000_000, due: 5_035_000 });
    expect(d.adjustments.map((x: { label: string; amount: number }) => [x.label, x.amount])).toEqual([
      ['Phí cứu hộ', 300_000],
      ['Giảm thêm', -265_000],
    ]);
    expect(d.payments[0]).toMatchObject({ amount: 1_000_000, method: 'CHUYEN_KHOAN', note: 'Đặt cọc' });

    const p = (await request(http).get(`/api/orders/${o.id}/print`).query({ form: 'bao-gia' }).set(bearer(sales)).expect(200)).body;
    // TỔNG THANH TOÁN = 6.035.000 + nợ cũ 400.000 − cọc 1.000.000
    expect(p).toMatchObject({ oldDebt: 400_000, deposit: 1_000_000, grandTotal: 5_435_000, paidLater: 0, remaining: 5_435_000 });

    // Sửa dòng thêm: tổng tính lại; không được thấp hơn số đã thu
    await request(http).put(`/api/orders/${o.id}/adjustments`).set(bearer(sales)).send({ adjustments: [{ label: 'Phí cứu hộ', amount: 500_000 }] }).expect(200);
    expect((await request(http).get(`/api/orders/${o.id}`).set(bearer(sales))).body.total).toBe(6_500_000);
    await request(http).put(`/api/orders/${o.id}/adjustments`).set(bearer(sales)).send({ adjustments: [{ label: 'Giảm', amount: -5_600_000 }] }).expect(409);
    // Sửa hạng mục giữ dòng thêm
    await request(http).put(`/api/orders/${o.id}/items`).set(bearer(sales)).send({ items: [item(7_000_000)] }).expect(200);
    expect((await request(http).get(`/api/orders/${o.id}`).set(bearer(sales))).body.total).toBe(7_500_000);

    // Giao xe, thu thêm sau giao: "Đã thanh toán" chỉ tính tiền thu từ lúc giao
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request(http).post(`/api/orders/${o.id}/status`).set(bearer(sales)).send({ to }).expect(200);
    await request(http).post(`/api/orders/${o.id}/status`).set(bearer(sales)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);
    await request(http).post(`/api/orders/${o.id}/payments`).set(bearer(sales)).send({ amount: 2_000_000, method: 'TIEN_MAT' }).expect(201);
    const inv = (await request(http).get(`/api/orders/${o.id}/print`).query({ form: 'hoa-don' }).set(bearer(sales)).expect(200)).body;
    expect(inv).toMatchObject({ oldDebt: 400_000, deposit: 1_000_000, grandTotal: 6_900_000, paidLater: 2_000_000, remaining: 4_900_000 });
    // Công nợ khách = nợ đơn cũ + phần còn lại đơn này
    expect((await request(http).get(`/api/customers/${c.id}`).set(bearer(sales))).body.debt).toBe(400_000 + 4_500_000);
  });
});
