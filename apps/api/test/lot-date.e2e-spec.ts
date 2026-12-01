import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/** Lô date (ngày sản xuất) trên lô hàng + nhập tồn kho từ file (dữ liệu giả) */
describe('Lô date & nhập tồn kho từ file', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let cn1: string;
  let cn2: string;
  let tireCat: string;
  const tag = () => Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    const br = (await request(http).get('/api/branches').set(bearer(owner))).body as { id: string; code: string }[];
    cn1 = br.find((b) => b.code === 'CN1')!.id;
    cn2 = br.find((b) => b.code === 'CN2')!.id;
    const cats = (await request(http).get('/api/product-categories').set(bearer(owner)).expect(200)).body as { name: string; children: { id: string; name: string }[] }[];
    tireCat = cats.flatMap((c) => c.children).find((c) => c.name === 'Lốp du lịch')!.id;
  });
  afterAll(() => app.close());

  const product = async (name: string, categoryId?: string) => ({
    ...((await request(http).post('/api/products').set(bearer(owner)).send({ name, kind: 'PHU_TUNG', salePrice: 100_000, categoryId }).expect(201)).body as { id: string; code: string }),
    name,
  });
  const receipt = (branchId: string, lines: object[]) => request(http).post('/api/stock-documents').set(bearer(owner)).send({ type: 'NHAP', branchId, lines });
  const detail = async (id: string) => (await request(http).get(`/api/products/${id}`).set(bearer(owner)).expect(200)).body;

  it('lốp: lô date theo mã DOT (tuần/năm), số lô mặc định = DOT; tồn cũ thành lô đầu kỳ xuất trước', async () => {
    const t = await product(`Lốp lô date ${tag()} 185/60R15`, tireCat);
    // Tồn cũ chưa quản lý lô
    await receipt(cn1, [{ productId: t.id, quantity: 2, unitCost: 1_000_000 }]).expect(201);
    expect((await detail(t.id)).trackLots).toBe(false);
    await receipt(cn1, [
      { productId: t.id, quantity: 4, unitCost: 1_200_000, mfg: '2625' },
      { productId: t.id, quantity: 1, unitCost: 1_100_000, mfg: 'DOT 4824' },
    ]).expect(201);
    const d = await detail(t.id);
    expect(d).toMatchObject({ trackLots: true, tire: true });
    const lots = d.lots as { lotNo: string | null; qtyLeft: number; mfgDate: string | null; mfgPrecision: string | null; source: string }[];
    expect(lots[0]).toMatchObject({ lotNo: null, qtyLeft: 2, source: 'DAU_KY', mfgDate: null });
    expect(lots.find((l) => l.lotNo === '2625')).toMatchObject({ qtyLeft: 4, mfgPrecision: 'WEEK', mfgDate: expect.stringMatching(/^2025-06-23/) });
    expect(lots.find((l) => l.lotNo === '4824')).toMatchObject({ mfgPrecision: 'WEEK', mfgDate: expect.stringMatching(/^2024-11-25/) });
    // Lốp ghi ngày/tháng/năm → báo sai định dạng DOT
    const bad = await receipt(cn1, [{ productId: t.id, quantity: 1, unitCost: 1, mfg: '15/06/2025' }]).expect(400);
    expect(bad.body.message).toContain('DOT');

    // Chuyển kho giữ lô date
    await request(http).post('/api/stock-documents').set(bearer(owner)).send({ type: 'CHUYEN', branchId: cn1, toBranchId: cn2, lines: [{ productId: t.id, quantity: 3 }] }).expect(201);
    const at2 = (await request(http).get('/api/stock-lots').query({ branchId: cn2, q: t.code }).set(bearer(owner)).expect(200)).body.items;
    expect(at2.map((l: { lotNo: string | null; qtyLeft: number }) => [l.lotNo, l.qtyLeft])).toEqual([['2625', 1], [null, 2]]);
    expect(at2[0]).toMatchObject({ mfgPrecision: 'WEEK', product: { id: t.id } });
    // Phiếu chuyển không cho trùng sản phẩm
    await request(http).post('/api/stock-documents').set(bearer(owner)).send({ type: 'CHUYEN', branchId: cn1, toBranchId: cn2, lines: [{ productId: t.id, quantity: 1 }, { productId: t.id, quantity: 1 }] }).expect(400);
  });

  it('hàng khác: lô date ngày/tháng/năm hoặc tháng/năm; danh sách lô xếp lô date cũ trước', async () => {
    const o = await product(`Dầu lô date ${tag()}`);
    // Lô B1 sản xuất ~30 tháng trước (ngày), lô B2 ~6 tháng trước (tháng/năm)
    const d1 = new Date(Date.now() - 30 * 30 * 86_400_000);
    const d2 = new Date(Date.now() - 6 * 30 * 86_400_000);
    const p2 = (n: number) => String(n).padStart(2, '0');
    const day1 = `${p2(d1.getDate())}/${p2(d1.getMonth() + 1)}/${d1.getFullYear()}`;
    const month2 = `${p2(d2.getMonth() + 1)}/${d2.getFullYear()}`;
    await receipt(cn1, [
      { productId: o.id, quantity: 5, unitCost: 300_000, lotNo: 'B2', mfg: month2 },
      { productId: o.id, quantity: 3, unitCost: 310_000, lotNo: 'B1', mfg: day1 },
    ]).expect(201);
    const lots = (await request(http).get('/api/stock-lots').query({ branchId: cn1, q: o.code }).set(bearer(owner)).expect(200)).body.items;
    expect(lots.map((l: { lotNo: string; mfgPrecision: string }) => [l.lotNo, l.mfgPrecision])).toEqual([['B1', 'DAY'], ['B2', 'MONTH']]);
    expect(lots[1].mfgDate).toMatch(new RegExp(`^${d2.getFullYear()}-${p2(d2.getMonth() + 1)}-01`));
    // Lô sản xuất hơn 12 tháng: chỉ B1
    const old = (await request(http).get('/api/stock-lots').query({ branchId: cn1, q: o.code, olderThanMonths: 12 }).set(bearer(owner)).expect(200)).body.items;
    expect(old.map((l: { lotNo: string }) => l.lotNo)).toEqual(['B1']);
    await receipt(cn1, [{ productId: o.id, quantity: 1, unitCost: 1, mfg: '2625' }]).expect(400);
  });

  it('nhập tồn kho từ file CSV / Excel: xem trước, khớp mã / tên, chia chi nhánh; KTV không được nhập', async () => {
    const t = await product(`Lốp nhập file ${tag()} 205/55R16`, tireCat);
    const o = await product(`Ắc quy nhập file ${tag()}`);
    const csv = Buffer.from(
      '﻿' +
        ['Mã hàng,Tên hàng,Số lượng,Giá vốn,Số lô,Lô date,Chi nhánh', `${t.code},,4,1.500.000,,3925,`, `,${o.name},2,900000,AQ1,10/2025,CN2`, `KHONG-CO-${tag()},,1,,,,`].join('\r\n'),
      'utf8',
    );
    const prev = await request(http).post(`/api/stock-documents/import-preview?branchId=${cn1}`).set(bearer(owner)).attach('file', csv, 'ton-kho.csv').expect(200);
    expect(prev.body.summary).toMatchObject({ lines: 2, products: 2, withLotDate: 2, branches: 2, skipped: 1 });
    expect(prev.body.lines[0]).toMatchObject({ productId: t.id, branchId: cn1, quantity: 4, unitCost: 1_500_000, lotNo: '3925', mfg: '3925' });
    expect(prev.body.lines[1]).toMatchObject({ productId: o.id, branchId: cn2, lotNo: 'AQ1', mfg: '10/2025' });

    // Xác nhận = tạo phiếu nhập như trên web (mỗi chi nhánh một phiếu)
    for (const b of [cn1, cn2]) {
      const lines = (prev.body.lines as { branchId: string; productId: string; quantity: number; unitCost: number | null; lotNo: string | null; mfg: string | null }[])
        .filter((l) => l.branchId === b)
        .map((l) => ({ productId: l.productId, quantity: l.quantity, unitCost: l.unitCost ?? undefined, lotNo: l.lotNo, mfg: l.mfg }));
      await receipt(b, lines).expect(201);
    }
    const lot = (await request(http).get('/api/stock-lots').query({ branchId: cn2, q: o.code }).set(bearer(owner)).expect(200)).body.items[0];
    expect(lot).toMatchObject({ lotNo: 'AQ1', qtyLeft: 2, mfgPrecision: 'MONTH' });

    // Excel
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('TON_KHO');
    ws.addRow(['ma_sp', 'so_luong', 'gia_von', 'lo_date']);
    ws.addRow([t.code, 2, 1450000.5, 2625]);
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
    const px = await request(http).post(`/api/stock-documents/import-preview?branchId=${cn1}`).set(bearer(owner)).attach('file', xlsx, 'ton.xlsx').expect(200);
    expect(px.body.lines[0]).toMatchObject({ quantity: 2, unitCost: 1450001, mfg: '2625', lotNo: '2625' });

    const tech = (await login(app, PHONES.tech)).token;
    await request(http).post(`/api/stock-documents/import-preview?branchId=${cn1}`).set(bearer(tech)).attach('file', csv, 'ton-kho.csv').expect(403);
    await request(http).post('/api/stock-documents/import-preview').set(bearer(owner)).attach('file', Buffer.from('a,b\r\n1,2'), 'x.csv').expect(400);
  });
});
