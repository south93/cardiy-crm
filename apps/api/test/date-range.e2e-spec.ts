import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

/** yyyy-mm-dd theo giờ Việt Nam, cách hôm nay `days` ngày */
const vnDay = (days = 0) => new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

describe('Lọc danh sách theo khoảng ngày (hôm nay / tuần / tháng / tuỳ chọn)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let prisma: PrismaService;
  let owner: string;
  let cn1: string;

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);
    owner = (await login(app, PHONES.owner)).token;
    cn1 = (await request(http).get('/api/branches').set(bearer(owner))).body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  const newOrder = async () => {
    const c = await request(http)
      .post('/api/customers')
      .set(bearer(owner))
      .send({ name: 'Khách lọc ngày', phone: randomPhone(), vehicle: { plate: randomPlate() } })
      .expect(201);
    const cust = (await request(http).get(`/api/customers/${c.body.id}`).set(bearer(owner)).expect(200)).body;
    return (
      await request(http)
        .post('/api/orders')
        .set(bearer(owner))
        .send({ branchId: cn1, customerId: c.body.id, vehicleId: cust.vehicles[0].id, items: [{ kind: 'DICH_VU', name: 'Rửa xe', quantity: 1, unitPrice: 50_000 }] })
        .expect(201)
    ).body as { id: string; code: string };
  };
  const codes = async (qs: string) => ((await request(http).get(`/api/orders?${qs}&pageSize=100`).set(bearer(owner)).expect(200)).body.items as { code: string }[]).map((o) => o.code);

  it('đơn đã giao lọc theo ngày giao xe; đơn đang làm theo ngày nhận xe; số đếm theo khoảng ngày', async () => {
    const done = await newOrder();
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request(http).post(`/api/orders/${done.id}/status`).set(bearer(owner)).send({ to }).expect(200);
    await request(http).post(`/api/orders/${done.id}/status`).set(bearer(owner)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);
    const open = await newOrder();
    // Đơn đang làm nhận xe từ 40 ngày trước
    await prisma.repairOrder.update({ where: { id: open.id }, data: { receivedAt: new Date(Date.now() - 40 * 86_400_000) } });

    expect(await codes(`view=done&q=${done.code}&from=${vnDay()}&to=${vnDay()}`)).toEqual([done.code]);
    expect(await codes(`view=done&q=${done.code}&from=${vnDay(-1)}&to=${vnDay(-1)}`)).toEqual([]);
    expect(await codes(`view=done&q=${done.code}&from=${vnDay(-30)}`)).toEqual([done.code]);
    expect(await codes(`view=open&q=${open.code}&from=${vnDay(-7)}&to=${vnDay()}`)).toEqual([]);
    expect(await codes(`view=open&q=${open.code}&from=${vnDay(-45)}&to=${vnDay(-35)}`)).toEqual([open.code]);
    // Số đếm trạng thái theo khoảng ngày
    const counts = (await request(http).get(`/api/orders?view=done&q=${done.code}&from=${vnDay(-1)}&to=${vnDay(-1)}`).set(bearer(owner)).expect(200)).body.counts;
    expect(counts.DA_GIAO ?? 0).toBe(0);
    await request(http).get(`/api/orders?view=done&from=2026-13-01`).set(bearer(owner)).expect(400);
  });

  it('phiếu kho lọc theo ngày lập', async () => {
    const p = (await request(http).post('/api/products').set(bearer(owner)).send({ name: `SP lọc ngày ${Date.now()}`, kind: 'PHU_TUNG', salePrice: 10_000 }).expect(201)).body;
    const doc = (await request(http).post('/api/stock-documents').set(bearer(owner)).send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 1, unitCost: 5_000 }] }).expect(201)).body;
    const list = async (qs: string) => ((await request(http).get(`/api/stock-documents?branchId=${cn1}&pageSize=100&${qs}`).set(bearer(owner)).expect(200)).body.items as { id: string }[]).map((d) => d.id);
    expect(await list(`from=${vnDay()}&to=${vnDay()}`)).toContain(doc.id);
    expect(await list(`from=${vnDay(-10)}&to=${vnDay(-1)}`)).not.toContain(doc.id);
  });
});
