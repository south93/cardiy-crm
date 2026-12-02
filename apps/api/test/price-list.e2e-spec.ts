import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/** Bảng giá tra cứu + xuất xứ sản phẩm (dữ liệu giả) */
describe('Bảng giá & xuất xứ', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let sales: string;
  let cn1: string;
  let cn2: string;
  let tireCat: string;
  const tag = Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    sales = (await login(app, PHONES.sales)).token; // bán hàng chỉ thuộc CN1
    const br = (await request(http).get('/api/branches').set(bearer(owner))).body as { id: string; code: string }[];
    cn1 = br.find((b) => b.code === 'CN1')!.id;
    cn2 = br.find((b) => b.code === 'CN2')!.id;
    const cats = (await request(http).get('/api/product-categories').set(bearer(owner)).expect(200)).body as { children: { id: string; name: string }[] }[];
    tireCat = cats.flatMap((c) => c.children).find((c) => c.name === 'Lốp du lịch')!.id;
  });
  afterAll(() => app.close());

  it('xuất xứ: lấy từ đuôi tên khi để trống, chuẩn hoá tên nước, sửa được', async () => {
    const a = (await request(http).post('/api/products').set(bearer(owner)).send({ name: `Lốp Mẫu ${tag} 155/65R13 - Thái Lan`, kind: 'PHU_TUNG', salePrice: 1_000_000, categoryId: tireCat }).expect(201)).body;
    expect((await request(http).get(`/api/products/${a.id}`).set(bearer(owner))).body.origin).toBe('Thái Lan');
    const b = (await request(http).post('/api/products').set(bearer(owner)).send({ name: `Dầu Mẫu ${tag}`, kind: 'PHU_TUNG', salePrice: 1, origin: 'indo' }).expect(201)).body;
    expect((await request(http).get(`/api/products/${b.id}`).set(bearer(owner))).body.origin).toBe('Indonesia');
    await request(http).patch(`/api/products/${b.id}`).set(bearer(owner)).send({ origin: 'Nhật' }).expect(200);
    expect((await request(http).get(`/api/products/${b.id}`).set(bearer(owner))).body.origin).toBe('Nhật Bản');
  });

  it('bán hàng xem giá BD/BP/VAT + tồn tất cả chi nhánh + DOT đang còn; không thấy giá vốn; lọc xuất xứ / còn hàng', async () => {
    const p = (
      await request(http)
        .post('/api/products')
        .set(bearer(owner))
        .send({ name: `Lốp Bảng Giá ${tag} 185/60R15 - Nhật`, kind: 'PHU_TUNG', salePrice: 1_330_000, salePriceBd: 1_280_000, vatPrice: 1_544_000, costPrice: 1_000_000, categoryId: tireCat })
        .expect(201)
    ).body;
    const empty = (await request(http).post('/api/products').set(bearer(owner)).send({ name: `Lốp Hết Hàng ${tag} - Nhật`, kind: 'PHU_TUNG', salePrice: 1, categoryId: tireCat }).expect(201)).body;
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner))
      .send({ type: 'NHAP', branchId: cn1, lines: [{ productId: p.id, quantity: 2, unitCost: 1_000_000, mfg: '2625' }] })
      .expect(201);
    await request(http)
      .post('/api/stock-documents')
      .set(bearer(owner))
      .send({ type: 'NHAP', branchId: cn2, lines: [{ productId: p.id, quantity: 4, unitCost: 1_000_000, mfg: '2625' }, { productId: p.id, quantity: 1, unitCost: 1_000_000, mfg: '4824' }] })
      .expect(201);

    const r = (await request(http).get('/api/price-list').query({ q: tag, origin: 'Nhật Bản' }).set(bearer(sales)).expect(200)).body;
    expect(r.branches.map((b: { code: string }) => b.code)).toEqual(expect.arrayContaining(['CN1', 'CN2', 'CN3']));
    expect(r.origins).toContain('Nhật Bản');
    const row = r.items.find((i: { id: string }) => i.id === p.id);
    expect(row).toMatchObject({ priceBd: 1_280_000, priceBp: 1_330_000, vatPrice: 1_544_000, costPrice: null, total: 7, tire: true, origin: 'Nhật Bản' });
    // Bán hàng CN1 vẫn thấy tồn CN2
    expect(row.stock[cn1]).toBe(2);
    expect(row.stock[cn2]).toBe(5);
    // DOT gộp theo lô, lô cũ trước
    expect(row.lots.map((l: { lotNo: string; qty: number }) => [l.lotNo, l.qty])).toEqual([['4824', 1], ['2625', 6]]);
    expect(row.lots[1].branches).toEqual({ [cn1]: 2, [cn2]: 4 });

    const only = (await request(http).get('/api/price-list').query({ q: tag, inStock: 'true' }).set(bearer(sales)).expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(only).toContain(p.id);
    expect(only).not.toContain(empty.id);
    // Bán hàng không nhận giá vốn ở cả danh mục sản phẩm / chi tiết
    const pl = (await request(http).get('/api/products').query({ q: tag }).set(bearer(sales)).expect(200)).body.items;
    expect(pl.length).toBeGreaterThan(0);
    expect(pl.every((i: { costPrice: number | null }) => i.costPrice === null)).toBe(true);
    const det = (await request(http).get(`/api/products/${p.id}`).set(bearer(sales)).expect(200)).body;
    expect(det.costPrice).toBeNull();
    expect(det.lots.every((l: { unitCost: number | null }) => l.unitCost === null)).toBe(true);
    // Chủ garage thấy giá vốn
    const own = (await request(http).get('/api/price-list').query({ q: tag }).set(bearer(owner)).expect(200)).body.items.find((i: { id: string }) => i.id === p.id);
    expect(own.costPrice).toBe(1_000_000);
    // Tìm theo size
    expect((await request(http).get('/api/price-list').query({ q: '185/60R15' }).set(bearer(sales)).expect(200)).body.items.some((i: { id: string }) => i.id === p.id)).toBe(true);
  });

  it('KTV không có quyền xem kho → không xem bảng giá; đối tác chỉ thấy hàng của mình', async () => {
    await request(http).get('/api/price-list').set(bearer((await login(app, PHONES.tech)).token)).expect(403);
    const partner = (await login(app, PHONES.partnerOwner)).token;
    const res = await request(http).get('/api/price-list').query({ q: tag }).set(bearer(partner));
    if (res.status === 200) expect(res.body.items).toEqual([]);
    else expect(res.status).toBe(403);
  });
});
