import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

const uniq = () => Math.random().toString(36).slice(2, 7).toUpperCase();
type Cat = { id: string; name: string; code: string | null; count: number; children: Cat[] };

describe('Xoá nhóm sản phẩm', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let sales: string;
  let tk: string;

  const cats = async () => (await request(http).get('/api/product-categories').set(bearer(owner)).expect(200)).body as Cat[];
  const flat = (list: Cat[]) => list.flatMap((c) => [c, ...c.children]);
  const newCat = async (name: string, parentId: string | null = null) =>
    (await request(http).post('/api/product-categories').set(bearer(tk)).send({ name, parentId }).expect(201)).body as { id: string };
  const newProduct = async (categoryId: string) =>
    (await request(http).post('/api/products').set(bearer(owner)).send({ name: `Hàng thử ${uniq()}`, kind: 'PHU_TUNG', unit: 'cái', salePrice: 100_000, categoryId }).expect(201)).body as { id: string };

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    sales = (await login(app, PHONES.sales)).token;
    tk = (await login(app, PHONES.storekeeper)).token;
    await cats(); // lần đầu mở danh mục: sinh bộ nhóm mẫu trước khi tạo nhóm thử
  });
  afterAll(() => app.close());

  it('nhóm trống xoá được (kèm mã viết tắt, có nhật ký); bán hàng không có quyền', async () => {
    const tag = uniq();
    const c = await newCat(`Nhóm trống ${tag}`);
    await request(http).patch(`/api/product-categories/${c.id}`).set(bearer(tk)).send({ code: `NT${tag}` }).expect(200);
    await request(http).post(`/api/product-categories/${c.id}/delete`).set(bearer(sales)).send({}).expect(403);
    const r = await request(http).post(`/api/product-categories/${c.id}/delete`).set(bearer(tk)).send({}).expect(200);
    expect(r.body).toMatchObject({ status: 'ok', moved: 0 });
    expect(flat(await cats()).some((x) => x.id === c.id)).toBe(false);
    // Mã viết tắt đã giải phóng: nhóm khác dùng lại được
    const c2 = await newCat(`Nhóm mới ${tag}`);
    await request(http).patch(`/api/product-categories/${c2.id}`).set(bearer(tk)).send({ code: `NT${tag}` }).expect(200);
    const audit = await request(http).get('/api/audit-logs').query({ action: 'product_category.deleted' }).set(bearer(owner)).expect(200);
    expect(JSON.stringify(audit.body)).toContain(`Nhóm trống ${tag}`);
    await request(http).post(`/api/product-categories/${c.id}/delete`).set(bearer(tk)).send({}).expect(404);
  });

  it('nhóm còn nhóm con: không cho xoá; xoá nhóm con trước rồi xoá nhóm cha', async () => {
    const tag = uniq();
    const parent = await newCat(`Nhóm cha ${tag}`);
    const child = await newCat(`Nhóm con ${tag}`, parent.id);
    const r = await request(http).post(`/api/product-categories/${parent.id}/delete`).set(bearer(tk)).send({}).expect(409);
    expect(r.body.message).toContain('1 nhóm con');
    await request(http).post(`/api/product-categories/${child.id}/delete`).set(bearer(tk)).send({}).expect(200);
    await request(http).post(`/api/product-categories/${parent.id}/delete`).set(bearer(tk)).send({}).expect(200);
  });

  it('nhóm còn sản phẩm: bắt buộc chọn nhóm nhận, sản phẩm được chuyển sang; sản phẩm đã xoá chỉ bỏ liên kết', async () => {
    const tag = uniq();
    const from = await newCat(`Nhóm trùng ${tag}`);
    const to = await newCat(`Nhóm chuẩn ${tag}`);
    const p1 = await newProduct(from.id);
    const p2 = await newProduct(from.id);
    const gone = await newProduct(from.id);
    await request(http).delete(`/api/products/${gone.id}`).set(bearer(owner)).expect(200);

    const noTarget = await request(http).post(`/api/product-categories/${from.id}/delete`).set(bearer(tk)).send({}).expect(409);
    expect(noTarget.body.message).toContain('2 sản phẩm');
    await request(http).post(`/api/product-categories/${from.id}/delete`).set(bearer(tk)).send({ moveTo: from.id }).expect(400);
    await request(http).post(`/api/product-categories/${from.id}/delete`).set(bearer(tk)).send({ moveTo: '00000000-0000-4000-8000-000000000000' }).expect(400);

    const r = await request(http).post(`/api/product-categories/${from.id}/delete`).set(bearer(tk)).send({ moveTo: to.id }).expect(200);
    expect(r.body.moved).toBe(2);
    for (const p of [p1, p2]) {
      const d = await request(http).get(`/api/products/${p.id}`).set(bearer(owner)).expect(200);
      expect(d.body.categoryId).toBe(to.id);
    }
    const list = flat(await cats());
    expect(list.some((x) => x.id === from.id)).toBe(false);
    expect(list.find((x) => x.id === to.id)?.count).toBe(2);
  });
});
