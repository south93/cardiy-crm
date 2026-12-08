import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

/** Sổ nhập liệu: dòng hàng + thu tiền + phiếu thu / chi + tồn quỹ; mã nhóm hàng viết tắt; CVDV khi tạo đơn */
describe('Sổ nhập liệu (xuất Đơn hoàn thành)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let sales: string;
  let kt: string;
  let cn1: string;
  const tag = `SJ${Date.now().toString().slice(-6)}`;
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    sales = (await login(app, PHONES.sales)).token;
    kt = (await login(app, PHONES.accountant)).token;
    cn1 = (await request(http).get('/api/branches').set(bearer(owner))).body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  it('mã nhóm hàng viết tắt: đặt, trùng thì báo, bỏ mã', async () => {
    const c = (await request(http).post('/api/product-categories').set(bearer(owner)).send({ name: `Ruột yếm ${tag}` }).expect(201)).body;
    await request(http).patch(`/api/product-categories/${c.id}`).set(bearer(owner)).send({ code: `ry${tag}` }).expect(200);
    const list = (await request(http).get('/api/product-categories').set(bearer(owner))).body as { id: string; code: string | null }[];
    expect(list.find((x) => x.id === c.id)!.code).toBe(`RY${tag}`);
    const d = (await request(http).post('/api/product-categories').set(bearer(owner)).send({ name: `Nhóm khác ${tag}` }).expect(201)).body;
    await request(http).patch(`/api/product-categories/${d.id}`).set(bearer(owner)).send({ code: `RY${tag}` }).expect(409);
    await request(http).patch(`/api/product-categories/${d.id}`).set(bearer(owner)).send({ code: 'có dấu' }).expect(400);
    await request(http).patch(`/api/product-categories/${d.id}`).set(bearer(owner)).send({ code: null }).expect(200);
  });

  it('dòng hàng theo đơn, thu tiền cùng ngày ghi trên dòng đầu, thu cọc đơn chưa xong là dòng riêng, phiếu chi; tồn quỹ khớp sổ quỹ', async () => {
    const cat = (await request(http).post('/api/product-categories').set(bearer(owner)).send({ name: `Lốp xe ${tag}` }).expect(201)).body;
    await request(http).patch(`/api/product-categories/${cat.id}`).set(bearer(owner)).send({ code: `LX${tag}` }).expect(200);
    const p = (await request(http).post('/api/products').set(bearer(owner)).send({ name: `Maxxis 650-16 ${tag}`, code: `${tag}-MX`, kind: 'PHU_TUNG', categoryId: cat.id, salePrice: 1_990_000 }).expect(201)).body;
    const staff = (await request(http).get('/api/orders/staff-options').query({ branchId: cn1 }).set(bearer(sales))).body as { id: string; name: string; roles: string[] }[];
    const advisor = staff.find((s) => s.roles.includes('QL')) ?? staff[0]!;
    const tech = staff.find((s) => s.roles.includes('KTV'))!;

    const plate = randomPlate();
    const c = (await request(http).post('/api/customers').set(bearer(sales)).send({ name: `Khách Sổ ${tag}`, phone: randomPhone(), vehicle: { plate } }).expect(201)).body;
    const cd = (await request(http).get(`/api/customers/${c.id}`).set(bearer(sales))).body;
    const o = (
      await request(http)
        .post('/api/orders')
        .set(bearer(sales))
        .send({
          branchId: cn1,
          customerId: c.id,
          vehicleId: cd.vehicles[0].id,
          advisorId: advisor.id,
          note: 'Mang mâm tới',
          items: [
            { kind: 'PHU_TUNG', name: `Maxxis 650-16 ${tag}`, productId: p.id, quantity: 2, unitPrice: 1_990_000, technicianId: tech.id },
            { kind: 'DICH_VU', name: 'Công thợ', quantity: 1, unitPrice: 30_000 },
          ],
        })
        .expect(201)
    ).body;
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request(http).post(`/api/orders/${o.id}/status`).set(bearer(sales)).send({ to }).expect(200);
    await request(http).post(`/api/orders/${o.id}/payments`).set(bearer(sales)).send({ amount: 1_000_000, method: 'TIEN_MAT' }).expect(201);
    await request(http).post(`/api/orders/${o.id}/payments`).set(bearer(sales)).send({ amount: 2_000_000, method: 'CHUYEN_KHOAN' }).expect(201);
    await request(http).post(`/api/orders/${o.id}/status`).set(bearer(sales)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);
    // Đơn đang làm thu cọc → dòng thu riêng
    const open = (await request(http).post('/api/orders').set(bearer(sales)).send({ branchId: cn1, customerId: c.id, items: [{ kind: 'DICH_VU', name: 'Đang làm', quantity: 1, unitPrice: 500_000 }] }).expect(201)).body;
    await request(http).post(`/api/orders/${open.id}/payments`).set(bearer(sales)).send({ amount: 200_000, method: 'TIEN_MAT', note: 'cọc' }).expect(201);
    // Phiếu chi tiền mặt
    await request(http).post('/api/finance/entries').set(bearer(kt)).send({ type: 'CHI', branchId: cn1, category: 'CHI_KHAC', amount: 150_000, method: 'TIEN_MAT', note: `Đi chợ ${tag}` }).expect(201);

    const j = (await request(http).get('/api/orders/journal').query({ from: today, to: today, branchId: cn1 }).set(bearer(kt)).expect(200)).body;
    expect(j.seesFund).toBe(true);
    const mine = j.rows.filter((r: { code: string }) => r.code === o.code);
    expect(mine.map((r: { group: string; productCode: string | null; qty: number; amount: number }) => [r.group, r.productCode, r.qty, r.amount])).toEqual([
      [`LX${tag}`, `${tag}-MX`, 2, 3_980_000],
      ['DV', null, 1, 30_000],
    ]);
    expect(mine[0]).toMatchObject({ plate: expect.stringMatching(/^BS: /), customer: expect.stringContaining(`Khách Sổ ${tag} - `), payment: 'TM + CK + CÔNG NỢ', thuTm: 1_000_000, thuCk: 2_000_000, congNo: 1_010_000, advisor: advisor.name, technician: tech.name, note: 'Mang mâm tới' });
    expect(mine[0].fundTm).toEqual(expect.any(Number));
    expect(mine[1]).toMatchObject({ payment: null, thuTm: null, fundTm: null });
    const coc = j.rows.find((r: { code: string; group: string }) => r.code === open.code && r.group === 'THU');
    expect(coc).toMatchObject({ name: `Thu cọc đơn ${open.code} · cọc`, payment: 'TM', thuTm: 200_000 });
    const chi = j.rows.find((r: { name: string }) => r.name.includes(`Đi chợ ${tag}`));
    expect(chi).toMatchObject({ group: 'CHI', chiTm: 150_000, payment: 'TM' });

    // Tồn quỹ cuối kỳ = sổ quỹ cùng kỳ, cùng chi nhánh
    const startIso = new Date(new Date(`${today}T00:00:00.000Z`).getTime() - 7 * 3_600_000).toISOString();
    const endIso = new Date(new Date(`${today}T00:00:00.000Z`).getTime() - 7 * 3_600_000 + 86_400_000).toISOString();
    const book = (await request(http).get('/api/finance/cashbook').query({ from: startIso, to: endIso, branchId: cn1 }).set(bearer(kt)).expect(200)).body;
    expect(j.closing.tm + j.closing.nh).toBe(book.closing);
    expect(j.closing.tm).toBe(book.byMethod.TIEN_MAT.closing);
    expect(j.opening.tm + j.opening.nh).toBe(book.opening);

    // Bán hàng (không xem thu chi): không có phiếu chi, không có tồn quỹ
    const s = (await request(http).get('/api/orders/journal').query({ from: today, to: today, branchId: cn1 }).set(bearer(sales)).expect(200)).body;
    expect(s.seesFund).toBe(false);
    expect(s.rows.some((r: { group: string }) => r.group === 'CHI')).toBe(false);
    expect(s.rows.every((r: { fundTm: number | null }) => r.fundTm === null)).toBe(true);
    await request(http).get('/api/orders/journal').query({ from: today, to: '2020-01-01' }).set(bearer(kt)).expect(400);
  });
});
