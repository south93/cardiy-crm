import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/** Giá vốn / giá nhập: chỉ chủ garage và quản lý chi nhánh xem & sửa (quyền cost.view) */
describe('Quyền giá vốn', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let ql: string;
  let tk: string;
  let kt: string;
  let cn1: string;
  const tag = `G${Date.now()}`;

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    ql = (await login(app, PHONES.managerCn1)).token;
    tk = (await login(app, PHONES.storekeeper)).token;
    kt = (await login(app, PHONES.accountant)).token;
    cn1 = (await request(http).get('/api/branches').set(bearer(owner))).body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  it('thủ kho / kế toán không thấy, không sửa giá vốn; quản lý chi nhánh sửa được; nhập hàng của thủ kho lấy giá vốn hiện có', async () => {
    // Thủ kho tạo sản phẩm kèm giá vốn: bỏ qua giá vốn
    const p = (await request(http).post('/api/products').set(bearer(tk)).send({ name: `Lọc dầu ${tag}`, kind: 'PHU_TUNG', salePrice: 200_000, costPrice: 99_000 }).expect(201)).body;
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(owner))).body.costPrice).toBe(0);
    // Quản lý chi nhánh sửa giá vốn (không cần quyền sửa sản phẩm)
    await request(http).patch(`/api/products/${p.id}/cost`).set(bearer(ql)).send({ costPrice: 120_000 }).expect(200);
    await request(http).patch(`/api/products/${p.id}/cost`).set(bearer(tk)).send({ costPrice: 1 }).expect(403);
    await request(http).patch(`/api/products/${p.id}`).set(bearer(tk)).send({ costPrice: 1 }).expect(200);
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(ql))).body.costPrice).toBe(120_000);
    // Thủ kho, kế toán không thấy giá vốn
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(tk))).body.costPrice).toBeNull();
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(kt))).body.costPrice).toBeNull();

    // Thủ kho nhập hàng: giá nhập gửi lên bị bỏ qua, dùng giá vốn hiện có; phiếu không hiện tiền với thủ kho
    const pn = (await request(http).post('/api/stock-documents').set(bearer(tk)).send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 2, unitCost: 1 }] }).expect(201)).body;
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(owner))).body.costPrice).toBe(120_000);
    expect((await request(http).get(`/api/stock-documents/${pn.id}`).set(bearer(tk))).body.total).toBeNull();
    expect((await request(http).get(`/api/stock-documents/${pn.id}`).set(bearer(ql))).body.total).toBe(240_000);
    // Quản lý chi nhánh lập phiếu nhập có giá
    await request(http).post('/api/stock-documents').set(bearer(ql)).send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 1, unitCost: 130_000 }] }).expect(201);
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(owner))).body.costPrice).toBe(130_000);

    // Báo cáo: kế toán không thấy lãi gộp / giá trị tồn theo giá vốn; quản lý thấy
    const rk = (await request(http).get('/api/reports/garage').set(bearer(kt)).expect(200)).body;
    expect(rk.summary.grossProfit).toBeNull();
    expect(rk.inventory.stockCostValue).toBeNull();
    const rq = (await request(http).get('/api/reports/garage').set(bearer(ql)).expect(200)).body;
    expect(typeof rq.summary.grossProfit).toBe('number');
  });
});
