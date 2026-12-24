import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

describe('Quỹ đầu kỳ chi nhánh & công nợ phải trả nhà cung cấp', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let kt: string;
  let tk: string;
  let sales: string;
  let cn1: string;
  const tag = () => Math.random().toString(36).slice(2, 7);

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    kt = (await login(app, PHONES.accountant)).token;
    tk = (await login(app, PHONES.storekeeper)).token;
    sales = (await login(app, PHONES.sales)).token;
    const branches = await request(http).get('/api/branches').set(bearer(owner));
    cn1 = branches.body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  it('quỹ đầu kỳ: mỗi chi nhánh một phiếu, vào sổ quỹ tiền mặt; huỷ để nhập lại', async () => {
    const cur = await request(http).get('/api/finance/opening-fund').query({ branchId: cn1 }).set(bearer(kt)).expect(200);
    if (cur.body.fund) await request(http).post(`/api/finance/entries/${cur.body.fund.id}/void`).set(bearer(kt)).send({ reason: 'Nhập lại khi chạy test' }).expect(200);

    const at = new Date(Date.now() - 60_000).toISOString();
    const e = await request(http)
      .post('/api/finance/entries')
      .set(bearer(kt))
      .send({ type: 'THU', branchId: cn1, category: 'QUY_DAU_KY', amount: 18_000_000, method: 'TIEN_MAT', occurredAt: at, note: 'Ký quỹ đầu kỳ' })
      .expect(201);
    await request(http).post('/api/finance/entries').set(bearer(kt)).send({ type: 'THU', branchId: cn1, category: 'QUY_DAU_KY', amount: 1, method: 'TIEN_MAT' }).expect(409);
    const f = await request(http).get('/api/finance/opening-fund').query({ branchId: cn1 }).set(bearer(kt)).expect(200);
    expect(f.body.fund).toMatchObject({ id: e.body.id, amount: 18_000_000, method: 'TIEN_MAT' });

    const book = await request(http)
      .get('/api/finance/cashbook')
      .query({ branchId: cn1, from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 3_600_000).toISOString() })
      .set(bearer(kt))
      .expect(200);
    expect(book.body.rows.find((r: { id: string }) => r.id === e.body.id)).toMatchObject({ category: 'Quỹ đầu kỳ chi nhánh (ký quỹ)', amount: 18_000_000 });

    await request(http).post(`/api/finance/entries/${e.body.id}/void`).set(bearer(kt)).send({ reason: 'Nhập sai số' }).expect(200);
    expect((await request(http).get('/api/finance/opening-fund').query({ branchId: cn1 }).set(bearer(kt)).expect(200)).body.fund).toBeNull();
    await request(http).post('/api/finance/entries').set(bearer(kt)).send({ type: 'THU', branchId: cn1, category: 'QUY_DAU_KY', amount: 15_000_000, method: 'TIEN_MAT', occurredAt: at }).expect(201);
  });

  it('công nợ NCC = nợ đầu kỳ + phiếu nhập − phiếu chi trả; không trả quá nợ; huỷ phiếu chi thì nợ quay lại', async () => {
    const name = `NCC Lốp ${tag()}`;
    const sup = await request(http).post('/api/suppliers').set(bearer(tk)).send({ name, phone: '0283777666', openingPayable: 5_000_000 }).expect(201);
    const p = await request(http)
      .post('/api/products')
      .set(bearer(owner))
      .send({ name: `Lốp NCC ${tag()}`, kind: 'PHU_TUNG', unit: 'cái', salePrice: 2_000_000, costPrice: 1_500_000 })
      .expect(201);
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner)) // phiếu nhập có giá hoá đơn NCC: người có quyền giá vốn lập
      .send({ type: 'NHAP', branchId: cn1, supplierId: sup.body.id, refNo: 'HD-NCC-1', lines: [{ productId: p.body.id, quantity: '4', unitCost: 1_500_000 }] })
      .expect(201);

    const list = await request(http).get('/api/finance/payables').query({ q: name }).set(bearer(kt)).expect(200);
    expect(list.body.items[0]).toMatchObject({ id: sup.body.id, opening: 5_000_000, purchased: 6_000_000, paid: 0, balance: 11_000_000 });
    await request(http).get('/api/finance/payables').set(bearer(sales)).expect(403);

    // Phiếu chi trả NCC bắt buộc chọn NCC và không vượt số nợ
    await request(http).post('/api/finance/entries').set(bearer(kt)).send({ type: 'CHI', branchId: cn1, category: 'CHI_NHA_CUNG_CAP', amount: 100_000, method: 'TIEN_MAT' }).expect(400);
    await request(http).post(`/api/finance/payables/${sup.body.id}/pay`).set(bearer(kt)).send({ amount: 12_000_000, method: 'CHUYEN_KHOAN', branchId: cn1 }).expect(400);
    const pay = await request(http).post(`/api/finance/payables/${sup.body.id}/pay`).set(bearer(kt)).send({ amount: 7_000_000, method: 'CHUYEN_KHOAN', branchId: cn1, note: 'Trả đợt 1' }).expect(201);
    expect(pay.body.code).toMatch(/^PCH\d{6}$/);

    const d = await request(http).get(`/api/finance/payables/${sup.body.id}`).set(bearer(kt)).expect(200);
    expect(d.body).toMatchObject({ opening: 5_000_000, purchased: 6_000_000, paid: 7_000_000, balance: 4_000_000 });
    expect(d.body.rows.map((r: { kind: string; balance: number }) => [r.kind, r.balance])).toEqual([
      ['TRA', 4_000_000],
      ['NHAP', 11_000_000],
    ]);
    const sups = await request(http).get('/api/suppliers').query({ q: name }).set(bearer(tk)).expect(200);
    expect(sups.body[0]).toMatchObject({ openingPayable: 5_000_000, paid: 7_000_000, balance: 4_000_000 });

    await request(http).post(`/api/finance/entries/${pay.body.id}/void`).set(bearer(kt)).send({ reason: 'Chuyển nhầm tài khoản' }).expect(200);
    expect((await request(http).get(`/api/finance/payables/${sup.body.id}`).set(bearer(kt)).expect(200)).body.balance).toBe(11_000_000);

    // Trả hết thì không còn trong danh sách nợ (trừ khi xem tất cả)
    await request(http).post(`/api/finance/payables/${sup.body.id}/pay`).set(bearer(kt)).send({ amount: 11_000_000, method: 'TIEN_MAT', branchId: cn1 }).expect(201);
    expect((await request(http).get('/api/finance/payables').query({ q: name }).set(bearer(kt)).expect(200)).body.items).toHaveLength(0);
    expect((await request(http).get('/api/finance/payables').query({ q: name, all: 'true' }).set(bearer(kt)).expect(200)).body.items).toHaveLength(1);
  });

  it('xoá NCC: chỉ xoá khi hết nợ; giữ chứng từ cũ; huỷ phiếu chi thì NCC hiện lại; bán hàng không xoá được', async () => {
    const t = tag();
    const mk = async (name: string, openingPayable = 0) => (await request(http).post('/api/suppliers').set(bearer(tk)).send({ name: `${name} ${t}`, openingPayable }).expect(201)).body.id as string;
    const list = async () => ((await request(http).get('/api/suppliers').query({ q: t }).set(bearer(tk)).expect(200)).body as { id: string }[]).map((s) => s.id).sort();
    const del = (ids: string[], token = tk) => request(http).post('/api/suppliers/bulk-delete').set(bearer(token)).send({ ids });
    const blank = await mk('NCC Trống');
    const owing = await mk('NCC Nợ', 700_000);
    const settled = await mk('NCC Trả hết', 300_000);
    const pay = await request(http).post(`/api/finance/payables/${settled}/pay`).set(bearer(kt)).send({ amount: 300_000, method: 'TIEN_MAT', branchId: cn1 }).expect(201);

    await del([blank], (await login(app, PHONES.sales)).token).expect(403);
    const r = (await del([blank, owing, settled, blank]).expect(200)).body;
    expect(r.deleted).toBe(2);
    expect(r.skipped).toEqual([expect.objectContaining({ id: owing, reason: 'Còn nợ 700.000 đ' })]);
    expect(await list()).toEqual([owing]);
    expect((await del([blank]).expect(200)).body).toEqual({ deleted: 0, skipped: [] });
    const opts = (await request(http).get('/api/suppliers/options').set(bearer(tk)).expect(200)).body as { id: string }[];
    expect(opts.some((o) => o.id === blank)).toBe(false);

    // Huỷ phiếu chi của NCC đã xoá: nợ phát sinh lại nên NCC phải hiện lại
    await request(http).post(`/api/finance/entries/${pay.body.id}/void`).set(bearer(owner)).send({ reason: 'Nhập nhầm phiếu' }).expect((x) => expect(x.status).toBeLessThan(300));
    expect(await list()).toEqual([owing, settled].sort());
    const back = (await request(http).get('/api/finance/payables').query({ q: t }).set(bearer(kt)).expect(200)).body;
    expect(back.items.find((x: { id: string }) => x.id === settled).balance).toBe(300_000);
  });

  it('sổ chi tiết công nợ NCC theo từng mặt hàng: số dư luỹ kế, lọc kỳ, ẩn giá nhập với người không có quyền giá vốn', async () => {
    const t = tag();
    const sup = await request(http).post('/api/suppliers').set(bearer(tk)).send({ name: `NCC Chi tiết ${t}`, openingPayable: 1_000_000 }).expect(201);
    const mk = (name: string) => request(http).post('/api/products').set(bearer(owner)).send({ name: `${name} ${t}`, kind: 'PHU_TUNG', unit: 'cái', salePrice: 900_000 }).expect(201);
    const a = (await mk('Lốp chi tiết A')).body;
    const b = (await mk('Ruột chi tiết B')).body;
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner))
      .send({ type: 'NHAP', branchId: cn1, supplierId: sup.body.id, refNo: 'HD-CT-1', lines: [{ productId: a.id, quantity: '2', unitCost: 1_069_000 }, { productId: b.id, quantity: '3', unitCost: 82_000 }] })
      .expect(201);
    await request(http).post(`/api/finance/payables/${sup.body.id}/pay`).set(bearer(kt)).send({ amount: 500_000, method: 'TIEN_MAT', branchId: cn1, note: 'Trả bớt' }).expect(201);

    const d = (await request(http).get(`/api/finance/payables/${sup.body.id}/lines`).set(bearer(owner)).expect(200)).body;
    expect(d).toMatchObject({ seesCost: true, opening: 1_000_000, purchased: 2_384_000, paid: 500_000, closing: 2_884_000 });
    expect(d.rows.map((r: { kind: string; description: string; qty: number | null; unitPrice: number | null; amount: number | null; paid: number | null; balance: number }) => [r.kind, r.description.replace(` ${t}`, ''), r.qty, r.unitPrice, r.amount, r.paid, r.balance])).toEqual([
      ['NHAP', 'Lốp chi tiết A', 2, 1_069_000, 2_138_000, null, 3_138_000],
      ['NHAP', 'Ruột chi tiết B', 3, 82_000, 246_000, null, 3_384_000],
      ['TRA', expect.stringContaining('Trả tiền NCC (tiền mặt) · Trả bớt'), null, null, null, 500_000, 2_884_000],
    ]);
    expect(d.rows[0]).toMatchObject({ code: expect.stringMatching(/^PN/), refNo: 'HD-CT-1', branch: 'CN1', by: expect.any(String) });

    // Kế toán (không có quyền giá vốn): thấy SL, tổng phiếu ở dòng cuối, không thấy đơn giá từng mặt hàng
    const k = (await request(http).get(`/api/finance/payables/${sup.body.id}/lines`).set(bearer(kt)).expect(200)).body;
    expect(k.seesCost).toBe(false);
    expect(k.rows.map((r: { unitPrice: number | null; amount: number | null; docTotal: number | null; balance: number | null }) => [r.unitPrice, r.amount, r.docTotal, r.balance])).toEqual([
      [null, null, null, null],
      [null, null, 2_384_000, 3_384_000],
      [null, null, null, 2_884_000],
    ]);

    // Lọc kỳ: từ ngày mai → số dư đầu kỳ đã gồm mọi phát sinh trước đó, không còn dòng nào
    const tomorrow = new Date(Date.now() + 7 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
    const f = (await request(http).get(`/api/finance/payables/${sup.body.id}/lines`).query({ from: tomorrow }).set(bearer(owner)).expect(200)).body;
    expect(f).toMatchObject({ opening: 2_884_000, purchased: 0, paid: 0, closing: 2_884_000, rows: [] });
    await request(http).get(`/api/finance/payables/${sup.body.id}/lines`).query({ from: 'abc' }).set(bearer(owner)).expect(400);
    await request(http).get(`/api/finance/payables/${sup.body.id}/lines`).set(bearer(sales)).expect(403);
  });

  it('quản lý chi nhánh lập phiếu nhập có chọn NCC + giá nhập → vào công nợ; bán hàng không lấy được danh sách NCC', async () => {
    const ql = (await login(app, PHONES.managerCn1)).token;
    const t = tag();
    const sup = await request(http).post('/api/suppliers').set(bearer(tk)).send({ name: `NCC Quản Lý ${t}` }).expect(201);
    const opts = (await request(http).get('/api/suppliers/options').set(bearer(ql)).expect(200)).body as { id: string; name: string }[];
    expect(opts.find((o) => o.id === sup.body.id)).toMatchObject({ name: `NCC Quản Lý ${t}` });
    expect(Object.keys(opts[0]!).sort()).toEqual(['code', 'id', 'name']);
    await request(http).get('/api/suppliers/options').set(bearer(sales)).expect(403);
    await request(http).get('/api/suppliers/options').set(bearer(tk)).expect(200);

    const p = (await request(http).post('/api/products').set(bearer(owner)).send({ name: `Lốp QL ${t}`, kind: 'PHU_TUNG', unit: 'cái', salePrice: 1_000_000 }).expect(201)).body;
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(ql))
      .send({ type: 'NHAP', branchId: cn1, supplierId: sup.body.id, refNo: 'HD-QL-1', lines: [{ productId: p.id, quantity: '3', unitCost: 700_000 }] })
      .expect(201);
    const d = (await request(http).get(`/api/finance/payables/${sup.body.id}/lines`).set(bearer(owner)).expect(200)).body;
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]).toMatchObject({ refNo: 'HD-QL-1', qty: 3, unitPrice: 700_000, amount: 2_100_000, balance: 2_100_000 });
  });
});
