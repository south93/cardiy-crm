import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/** PNG 1x1 hợp lệ */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

describe('Ảnh sản phẩm', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let tk: string;
  let tag: string;

  beforeAll(async () => {
    tag = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
    app = await createApp();
    http = app.getHttpServer();
    tk = (await login(app, PHONES.storekeeper)).token;
  });
  afterAll(() => app.close());

  const upload = async (token: string, buf = PNG, name = 'anh.png') => (await request(http).post('/api/files').set(bearer(token)).attach('file', buf, name).expect(201)).body.id as string;

  it('thêm sản phẩm kèm nhiều ảnh (ảnh đầu = ảnh chính); sửa: đổi ảnh chính, xoá ảnh; danh sách có ảnh chính', async () => {
    const [a, b, c] = [await upload(tk), await upload(tk), await upload(tk)];
    const p = (
      await request(http)
        .post('/api/products')
        .set(bearer(tk))
        .send({ name: `Lốp có ảnh ${tag}`, kind: 'PHU_TUNG', salePrice: 1_000_000, imageFileIds: [a, b, c] })
        .expect(201)
    ).body;
    let d = (await request(http).get(`/api/products/${p.id}`).set(bearer(tk)).expect(200)).body;
    expect(d.images.map((i: { fileId: string }) => i.fileId)).toEqual([a, b, c]);
    expect(d.images[0].url).toContain(`/api/files/raw/${a}`);

    const list = (await request(http).get(`/api/products?q=${tag}`).set(bearer(tk)).expect(200)).body;
    expect(list.items[0].imageUrl).toContain(`/api/files/raw/${a}`);

    // Đổi ảnh chính (c lên đầu), bỏ ảnh b
    await request(http)
      .patch(`/api/products/${p.id}`)
      .set(bearer(tk))
      .send({ imageFileIds: [c, a] })
      .expect(200);
    d = (await request(http).get(`/api/products/${p.id}`).set(bearer(tk)).expect(200)).body;
    expect(d.images.map((i: { fileId: string }) => i.fileId)).toEqual([c, a]);

    // Sửa thông tin khác không gửi ảnh: giữ nguyên ảnh
    await request(http).patch(`/api/products/${p.id}`).set(bearer(tk)).send({ salePrice: 1_100_000 }).expect(200);
    d = (await request(http).get(`/api/products/${p.id}`).set(bearer(tk)).expect(200)).body;
    expect(d.images).toHaveLength(2);

    // Xoá hết ảnh
    await request(http).patch(`/api/products/${p.id}`).set(bearer(tk)).send({ imageFileIds: [] }).expect(200);
    expect((await request(http).get(`/api/products/${p.id}`).set(bearer(tk)).expect(200)).body.images).toEqual([]);
  });

  it('chặn file không phải ảnh, ảnh của garage khác, quá 8 ảnh', async () => {
    const pdf = await upload(tk, PDF, 'hoa-don.pdf');
    await request(http)
      .post('/api/products')
      .set(bearer(tk))
      .send({ name: `SP pdf ${tag}`, kind: 'PHU_TUNG', salePrice: 1, imageFileIds: [pdf] })
      .expect(400);
    const partner = (await login(app, PHONES.partnerOwner)).token;
    const foreign = await upload(partner);
    await request(http)
      .post('/api/products')
      .set(bearer(tk))
      .send({ name: `SP lạ ${tag}`, kind: 'PHU_TUNG', salePrice: 1, imageFileIds: [foreign] })
      .expect(404);
    const nine = Array.from({ length: 9 }, () => '00000000-0000-4000-8000-000000000000');
    await request(http)
      .post('/api/products')
      .set(bearer(tk))
      .send({ name: `SP 9 ảnh ${tag}`, kind: 'PHU_TUNG', salePrice: 1, imageFileIds: nine })
      .expect(400);
    // Không tạo sản phẩm khi ảnh lỗi
    expect(
      (
        await request(http)
          .get(`/api/products?q=${encodeURIComponent('SP lạ ' + tag)}`)
          .set(bearer(tk))
          .expect(200)
      ).body.items,
    ).toHaveLength(0);
  });
});
