import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

describe('Quản lý lô, giá vốn theo dòng, KTV theo dòng, khách trả trước', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let tk: string;
  let sales: string;
  let cn1: string;
  let cn2: string;
  let tag: string;

  beforeAll(async () => {
    tag = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    tk = (await login(app, PHONES.storekeeper)).token;
    sales = (await login(app, PHONES.sales)).token;
    const branches = await request(http).get('/api/branches').set(bearer(owner));
    cn1 = branches.body.find((b: { code: string }) => b.code === 'CN1').id;
    cn2 = branches.body.find((b: { code: string }) => b.code === 'CN2').id;
  });
  afterAll(() => app.close());

  const product = (id: string) => request(http).get(`/api/products/${id}`).set(bearer(owner)).expect(200);

  it('nhập 2 lô giá khác nhau → chuyển kho giữ đúng lô → giao xe lấy giá vốn lô nhập trước (FIFO)', async () => {
    const p = (
      await request(http)
        .post('/api/products')
        .set(bearer(owner))
        .send({ name: `Ắc quy lô ${tag}`, kind: 'PHU_TUNG', unit: 'bình', salePrice: 2_000_000, costPrice: 1_300_000, trackLots: true })
        .expect(201)
    ).body;
    const dv = (
      await request(http)
        .post('/api/products')
        .set(bearer(tk))
        .send({ name: `Dịch vụ lô ${tag}`, kind: 'DICH_VU', salePrice: 100_000, trackLots: true })
        .expect(201)
    ).body;
    expect((await product(dv.id)).body.trackLots).toBe(false); // dịch vụ không quản lý lô

    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner))
      .send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 3, unitCost: 1_000_000, lotNo: `L1-${tag}` }] })
      .expect(201);
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner))
      .send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 5, unitCost: 1_200_000, lotNo: `L2-${tag}` }] })
      .expect(201);
    let d = (await product(p.id)).body;
    expect(d.trackLots).toBe(true);
    expect(d.lots.map((l: { lotNo: string; qtyLeft: number; unitCost: number }) => `${l.lotNo}:${l.qtyLeft}:${l.unitCost}`)).toEqual([`L1-${tag}:3:1000000`, `L2-${tag}:5:1200000`]);

    // Chuyển 4 sang CN2: lấy hết lô 1 (3) + 1 của lô 2; CN2 nhận đúng 2 lô đó, giá vốn trung bình 1.050.000
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(tk))
      .send({ type: 'CHUYEN', branchId: cn1, toBranchId: cn2, lines: [{ productId: p.id, quantity: 4 }] })
      .expect(201);
    d = (await product(p.id)).body;
    const at = (b: string) => d.lots.filter((l: { branchId: string }) => l.branchId === b).map((l: { lotNo: string; qtyLeft: number }) => `${l.lotNo}:${l.qtyLeft}`);
    expect(at(cn1)).toEqual([`L2-${tag}:4`]);
    expect(at(cn2)).toEqual([`L1-${tag}:3`, `L2-${tag}:1`]);
    const moves = d.movements.map((m: { kind: string; unitCost: number | null }) => `${m.kind}:${m.unitCost}`);
    expect(moves.slice(0, 2)).toEqual(['CHUYEN_DEN:1050000', 'CHUYEN_DI:1050000']);

    // Đơn ở CN2 bán 2 bình + dịch vụ → giao xe: xuất từ lô 1 giá 1.000.000
    const c = await request(http)
      .post('/api/customers')
      .set(bearer(sales))
      .send({ name: `Khách lô ${tag}`, phone: randomPhone(), branchId: cn2, vehicle: { plate: randomPlate(), make: 'Kia' } })
      .expect(201);
    const cust = (await request(http).get(`/api/customers/${c.body.id}`).set(bearer(owner)).expect(200)).body;
    const staff = await request(http).get(`/api/orders/staff-options?branchId=${cn2}`).set(bearer(owner)).expect(200);
    const ktv = staff.body.find((s: { roles: string[] }) => s.roles.includes('KTV')) ?? staff.body[0];
    const items = [
      { kind: 'PHU_TUNG', productId: p.id, name: p.code, quantity: 2, unitPrice: 2_000_000, technicianId: ktv.id },
      { kind: 'DICH_VU', productId: dv.id, name: 'Công lắp', quantity: 1, unitPrice: 100_000, technicianName: 'KTV cũ AppSheet' },
    ];
    await request(http)
      .post('/api/orders')
      .set(bearer(owner))
      .send({ branchId: cn2, customerId: c.body.id, vehicleId: cust.vehicles[0].id, items: [{ ...items[0], technicianId: '00000000-0000-4000-8000-000000000000' }] })
      .expect(400);
    const o = (await request(http).post('/api/orders').set(bearer(owner)).send({ branchId: cn2, customerId: c.body.id, vehicleId: cust.vehicles[0].id, items }).expect(201)).body;
    let od = (await request(http).get(`/api/orders/${o.id}`).set(bearer(owner)).expect(200)).body;
    expect(od.items.map((i: { technicianId: string | null; technicianName: string | null }) => [i.technicianId, i.technicianName])).toEqual([
      [ktv.id, ktv.name],
      [null, 'KTV cũ AppSheet'],
    ]);

    await request(http).post(`/api/orders/${o.id}/status`).set(bearer(owner)).send({ to: 'DANG_SUA' }).expect(200);
    await request(http).post(`/api/orders/${o.id}/status`).set(bearer(owner)).send({ to: 'HOAN_THANH' }).expect(200);
    await request(http).post(`/api/orders/${o.id}/status`).set(bearer(owner)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);
    d = (await product(p.id)).body;
    expect(at(cn2)).toEqual([`L1-${tag}:1`, `L2-${tag}:1`]);
    expect(d.movements[0]).toMatchObject({ kind: 'XUAT_BAN', quantity: -2, unitCost: 1_000_000 });
    od = (await request(http).get(`/api/orders/${o.id}`).set(bearer(owner)).expect(200)).body;
    expect(od.items[0].technicianName).toBe(ktv.name);
  });

  it('hàng không quản lý lô vẫn xuất kho bình thường, giá vốn lấy theo sản phẩm', async () => {
    const p = (
      await request(http)
        .post('/api/products')
        .set(bearer(tk))
        .send({ name: `Lọc gió ${tag}`, kind: 'PHU_TUNG', salePrice: 200_000, costPrice: 120_000 })
        .expect(201)
    ).body;
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner))
      .send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 2, unitCost: 120_000, lotNo: 'BO-QUA' }] })
      .expect(201);
    const d = (await product(p.id)).body;
    expect(d.trackLots).toBe(false);
    expect(d.lots).toEqual([]);
    expect(d.stock.find((s: { branch: { id: string } }) => s.branch.id === cn1).quantity).toBe(2);
  });

  it('công nợ ban đầu âm = khách trả trước, trừ vào nợ đơn', async () => {
    const c = await request(http)
      .post('/api/customers')
      .set(bearer(sales))
      .send({ name: `Khách trả trước ${tag}`, phone: randomPhone(), branchId: cn1 })
      .expect(201);
    // Công nợ đầu kỳ chỉ ghi khi nhập dữ liệu cũ (AppSheet), không sửa qua màn hình
    await app.get(PrismaService).customer.update({ where: { id: c.body.id }, data: { openingDebt: -500_000n } });
    const cust = (await request(http).get(`/api/customers/${c.body.id}`).set(bearer(owner)).expect(200)).body;
    expect(cust).toMatchObject({ openingDebt: -500_000, openingLeft: -500_000, debt: -500_000 });
    const debt = (await request(http).get(`/api/finance/debts/${c.body.id}`).set(bearer(owner)).expect(200)).body;
    expect(debt).toMatchObject({ openingLeft: -500_000, total: -500_000 });
  });
});
