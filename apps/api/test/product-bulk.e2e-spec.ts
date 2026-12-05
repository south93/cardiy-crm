import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/** Chuẩn hoá tên sản phẩm + xoá hàng loạt (dữ liệu giả) */
describe('Sản phẩm: chuẩn hoá tên, xoá hàng loạt', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let cn1: string;
  const tag = `M${Date.now()}`; // có số: giữ nguyên khi chuẩn hoá

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    cn1 = (await request(http).get('/api/branches').set(bearer(owner))).body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  const product = async (name: string) => (await request(http).post('/api/products').set(bearer(owner)).send({ name, kind: 'PHU_TUNG', salePrice: 100_000 }).expect(201)).body as { id: string; code: string };

  it('gợi ý tên chuẩn (hoa chữ đầu, giữ size / mã / hãng) → đổi tên hàng loạt, tìm kiếm theo tên mới', async () => {
    const a = await product(`LỐP MICHELIN 185/65R15 ENERGY XM2+ ${tag}`);
    const b = await product(`Dầu máy chuẩn ${tag}`);
    const s = (await request(http).get('/api/products/name-suggestions').set(bearer(owner)).expect(200)).body;
    const hit = s.items.find((i: { id: string }) => i.id === a.id);
    expect(hit.suggested).toBe(`Lốp Michelin 185/65R15 energy XM2+ ${tag}`);
    expect(s.items.some((i: { id: string }) => i.id === b.id)).toBe(false); // đã chuẩn
    const r = (await request(http).post('/api/products/rename').set(bearer(owner)).send({ items: [{ id: a.id, name: `Lốp Michelin 185/65R15 Energy XM2+ ${tag}` }] }).expect(200)).body;
    expect(r.renamed).toBe(1);
    expect((await request(http).get(`/api/products/${a.id}`).set(bearer(owner))).body.name).toBe(`Lốp Michelin 185/65R15 Energy XM2+ ${tag}`);
    const found = (await request(http).get('/api/products').query({ q: `lop michelin 185/65r15 energy xm2+ ${tag}` }).set(bearer(owner)).expect(200)).body.items;
    expect(found.map((p: { id: string }) => p.id)).toContain(a.id);
    await request(http).post('/api/products/rename').set(bearer(owner)).send({ items: [{ id: a.id, name: '  ' }] }).expect(400);
  });

  it('xoá hàng loạt: sản phẩm còn tồn được giữ lại, báo lý do; bán hàng không được xoá', async () => {
    const x = await product(`Xoá được 1 ${tag}`);
    const y = await product(`Xoá được 2 ${tag}`);
    const z = await product(`Còn tồn ${tag}`);
    await request(http).post('/api/stock-documents').set(bearer(owner)).send({ type: 'NHAP', branchId: cn1, lines: [{ productId: z.id, quantity: 1, unitCost: 1 }] }).expect(201);
    const sales = (await login(app, PHONES.sales)).token;
    await request(http).post('/api/products/bulk-delete').set(bearer(sales)).send({ ids: [x.id] }).expect(403);
    const r = (await request(http).post('/api/products/bulk-delete').set(bearer(owner)).send({ ids: [x.id, y.id, z.id] }).expect(200)).body;
    expect(r.deleted).toBe(2);
    expect(r.skipped.map((s: { id: string }) => s.id)).toEqual([z.id]);
    await request(http).get(`/api/products/${x.id}`).set(bearer(owner)).expect(404);
    await request(http).get(`/api/products/${z.id}`).set(bearer(owner)).expect(200);
    // Mã đã xoá dùng lại được cho sản phẩm mới
    await request(http).post('/api/products').set(bearer(owner)).send({ code: x.code, name: 'Dùng lại mã', kind: 'PHU_TUNG', salePrice: 1 }).expect(201);
  });
});
