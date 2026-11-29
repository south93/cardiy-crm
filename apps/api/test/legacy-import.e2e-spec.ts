import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

/** Ngày dd/mm/yyyy cách hôm nay `days` ngày (giờ Việt Nam) */
const vnDay = (days: number) => {
  const d = new Date(Date.now() + 7 * 3600_000 + days * 86_400_000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};

/** File AppSheet tổng hợp (dữ liệu giả) đúng cấu trúc các sheet thật */
async function workbook(tag: string, p: { phoneA: string; phoneB: string; plateA: string; plateB: string; plateWalk: string }) {
  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, headers: string[], rows: Record<string, unknown>[]) => {
    const ws = wb.addWorksheet(name);
    ws.addRow(headers);
    for (const r of rows) ws.addRow(headers.map((h) => r[h] ?? null));
  };
  sheet('USER', ['id', 'ten_user', 'password'], [{ id: 'u1', ten_user: 'Không nhập', password: 'khong-duoc-nhap' }]);
  sheet('NCC', ['id', 'ncc', 'sdt', 'dia_chi', 'mst', 'con_phai_tra'], [{ id: `N-${tag}`, ncc: `NCC Lốp ${tag}`, sdt: '0281234567', con_phai_tra: 1_000_000 }]);
  const kh = ['id', 'ten_kh', 'dien_thoai', 'thong_tin_kh', 'dia_chi', 'ngay_tao', 'phai_thu_kh', 'cong_no_ban_dau', 'nguon_kh', 'chi_nhanh'];
  sheet('KHACH_HANG', kh, [
    {
      id: `K1-${tag}`,
      ten_kh: `Anh A ${tag}`,
      dien_thoai: Number(p.phoneA.slice(1)),
      thong_tin_kh: `Anh A ${tag} - ${p.phoneA}`,
      phai_thu_kh: 300_000,
      cong_no_ban_dau: 999,
      nguon_kh: '5. Khách cũ',
      chi_nhanh: 'CN5',
    },
    { id: `K2-${tag}`, ten_kh: `Anh A ${tag}`, dien_thoai: p.phoneA, thong_tin_kh: `Anh A ${tag} - ${p.phoneA}`, phai_thu_kh: 200_000, chi_nhanh: 'CN1' },
    { id: `K3-${tag}`, ten_kh: `Chị B ${tag}`, dien_thoai: p.phoneB, thong_tin_kh: `Chị B ${tag} - ${p.phoneB}`, chi_nhanh: 'CN2' },
    // SĐT sai, không có xe, còn tiền trả trước → vẫn tạo khách để giữ công nợ
    { id: `K4-${tag}`, ten_kh: `Gara Trả Trước ${tag}`, dien_thoai: '123', thong_tin_kh: `Gara Trả Trước ${tag} - 123`, phai_thu_kh: -500_000, chi_nhanh: 'CN3' },
  ]);
  sheet(
    'XE',
    ['id', 'thong_tin_kh', 'bien_so', 'hang_xe', 'dong_xe', 'km_chay'],
    [
      { id: 'x1', thong_tin_kh: `Anh A ${tag} - ${p.phoneA}`, bien_so: p.plateA, hang_xe: 'Toyota', dong_xe: 'Vios', km_chay: 52000 },
      { id: 'x2', thong_tin_kh: `Chị B ${tag} - ${p.phoneB}`, bien_so: p.plateB, hang_xe: 'Kia' },
      { id: 'x3', thong_tin_kh: 'Khách lẻ - CN11111', bien_so: p.plateWalk },
    ],
  );
  const sp = ['id', 'loai_hang', 'nhom_hang', 'nhom_hang_1', 'hang', 'ma_sp', 'ten_sp', 'dvt', 'gia_ban', 'gia_nhap_ht', 'ton_min', 'phan_loai'];
  sheet('SAN_PHAM', sp, [
    { loai_hang: 'Dịch vụ', nhom_hang: `DV${tag}`, ma_sp: `DV-${tag}`, ten_sp: `Rửa xe ${tag}`, gia_ban: 50_000 },
    {
      loai_hang: 'Hàng hóa',
      nhom_hang: `PT${tag}`,
      hang: 'Bosch',
      ma_sp: `LOC ${tag}`,
      ten_sp: `Lọc dầu ${tag}`,
      dvt: 'Cái',
      gia_ban: 150_000,
      gia_nhap_ht: 90_000,
      ton_min: 2,
      phan_loai: 'Bán trực tiếp',
    },
    { loai_hang: 'Hàng hóa', nhom_hang: `LX${tag}`, ma_sp: `LOP-${tag}`, ten_sp: `Lốp ${tag}`, gia_ban: 1_500_000, gia_nhap_ht: 1_000_000, phan_loai: 'Bán trực tiếp , QL lô/date' },
  ]);
  sheet(
    'TON_KHO',
    ['id', 'ma_sp', 'chi_nhanh', 'ton_kho'],
    [
      { ma_sp: `LOC ${tag}`, chi_nhanh: 'CN1', ton_kho: 5 },
      { ma_sp: `LOC ${tag}`, chi_nhanh: 'CN5', ton_kho: 2 },
      { ma_sp: `LOC ${tag}`, chi_nhanh: 'CN6', ton_kho: 9 },
      { ma_sp: `LOP-${tag}`, chi_nhanh: 'CN2', ton_kho: 4 },
    ],
  );
  sheet(
    'LO_DATE',
    ['id', 'so_lo', 'chi_nhanh', 'ma_sp', 'sl_trong_kho', 'gia_von', 'ngay_tao'],
    [
      { so_lo: `L1-${tag}`, chi_nhanh: 'CN2', ma_sp: `LOP-${tag}`, sl_trong_kho: 3, gia_von: 950_000, ngay_tao: '01/06/2026' },
      { so_lo: `L0-${tag}`, chi_nhanh: 'CN2', ma_sp: `LOP-${tag}`, sl_trong_kho: 0, gia_von: 900_000, ngay_tao: '01/05/2026' },
    ],
  );
  const dh = ['id', 'id_dh', 'ten_kh', 'bien_so', 'km_chay', 'thanh_tien', 'chiet_khau', 'thanh_tien_sau_ck', 'hinh_thuc_tt', 'ngay_tao', 'chi_nhanh', 'loai_don', 'trang_thai'];
  sheet('DON_HANG', dh, [
    {
      id_dh: `DHBA${tag}`,
      ten_kh: `Anh A ${tag} - ${p.phoneA}`,
      bien_so: p.plateA,
      km_chay: 52000,
      thanh_tien: 1_700_000,
      chiet_khau: 100_000,
      thanh_tien_sau_ck: 1_600_000,
      hinh_thuc_tt: 'CK',
      ngay_tao: new Date(Date.UTC(2026, 5, 2)),
      chi_nhanh: 'CN1',
      loai_don: 'DHB',
    },
    { id_dh: `DHBW${tag}`, ten_kh: 'Khách lẻ - CN1', bien_so: '', thanh_tien: 50_000, thanh_tien_sau_ck: 50_000, ngay_tao: '03/06/2026', chi_nhanh: 'CN5', loai_don: 'DHB' },
    { id_dh: `DHBX${tag}`, ten_kh: `Chị B ${tag} - ${p.phoneB}`, bien_so: p.plateB, thanh_tien: 10_000, ngay_tao: '03/06/2026', chi_nhanh: 'CN7' },
    {
      id_dh: `DHBO${tag}`,
      ten_kh: `Chị B ${tag} - ${p.phoneB}`,
      bien_so: p.plateB,
      thanh_tien: 1_500_000,
      thanh_tien_sau_ck: 1_500_000,
      ngay_tao: '27/11/2026',
      chi_nhanh: 'CN2',
      loai_don: 'DAT',
      trang_thai: 'Đang xử lý',
    },
    { id_dh: null, ten_kh: 'dòng nháp chưa thành đơn' },
  ]);
  const ct = ['id', 'ma_sp', 'ten_sp', 'loai_hang', 'gia_von', 'dvt', 'gia_ban', 'so_luong', 'thanh_tien', 'id_dh', 'ky_thuat', 'xoa'];
  sheet('DON_HANG_CT', ct, [
    { ma_sp: `LOC ${tag}`, ten_sp: `Lọc dầu ${tag}`, loai_hang: 'Hàng hóa', gia_von: 90_000, dvt: 'Cái', gia_ban: 150_000, so_luong: 2, thanh_tien: 300_000, id_dh: `DHBA${tag}`, ky_thuat: 'KTV Cũ' },
    { ma_sp: `LOP-${tag}`, ten_sp: `Lốp ${tag}`, loai_hang: 'QL lô/date', gia_von: 950_000, gia_ban: 1_400_000, so_luong: 1, thanh_tien: 1_400_000, id_dh: `DHBA${tag}` },
    { ma_sp: `DV-${tag}`, ten_sp: `Rửa xe ${tag}`, loai_hang: 'Dịch vụ', gia_ban: 50_000, so_luong: 1, thanh_tien: 50_000, id_dh: `DHBA${tag}`, xoa: 'Xóa' },
    { ma_sp: `DV-${tag}`, ten_sp: `Rửa xe ${tag}`, loai_hang: 'Dịch vụ', gia_ban: 50_000, so_luong: 1, thanh_tien: 50_000, id_dh: `DHBW${tag}` },
  ]);
  const tc = ['id', 'loai_phieu', 'id_tc', 'phan_nhom', 'doi_tac', 'thanh_tien', 'ly_do', 'hinh_thuc_tt', 'ngay_tao', 'chi_nhanh', 'id_dh'];
  sheet('THU_CHI', tc, [
    {
      loai_phieu: 'THU',
      id_tc: `PT260602101010${tag}_CN1`,
      phan_nhom: 'Thu tiền bán hàng',
      doi_tac: `Anh A ${tag}`,
      thanh_tien: 1_600_000,
      hinh_thuc_tt: 'CK',
      ngay_tao: '02/06/2026',
      chi_nhanh: 'CN1',
      id_dh: `DHBA${tag}`,
    },
    { loai_phieu: 'CHI', id_tc: `PC${tag}_CN2`, phan_nhom: 'TT ĐỐI TÁC NCC', doi_tac: `NCC Lốp ${tag}`, thanh_tien: 400_000, hinh_thuc_tt: 'TM', ngay_tao: '04/06/2026', chi_nhanh: 'CN2' },
    { loai_phieu: 'CHI', id_tc: `PC2${tag}_CN3`, phan_nhom: 'Tiền lương', thanh_tien: 7_000_000, ngay_tao: '05/06/2026', chi_nhanh: 'CN3' },
    { loai_phieu: 'THU', id_tc: `PT0${tag}_CN9`, phan_nhom: 'Khác', thanh_tien: 1, ngay_tao: '05/06/2026', chi_nhanh: 'CN9' },
  ]);
  sheet(
    'LICH_SUA_CHUA',
    ['id', 'bien_so', 'ngay_hen', 'gio_hen', 'ghi_chu', 'chi_nhanh'],
    [
      { id: `H1-${tag}`, bien_so: p.plateA, ngay_hen: vnDay(5), gio_hen: '14h-16h', ghi_chu: 'Thay lốp', chi_nhanh: 'CN1' },
      { id: `H0-${tag}`, bien_so: p.plateA, ngay_hen: vnDay(-5), gio_hen: '8h-10h', chi_nhanh: 'CN1' },
    ],
  );
  sheet(
    'LICH_GOI',
    ['id', 'loai_goi', 'bien_so', 'ngay_hen', 'ghi_chu', 'trang_thai', 'chi_nhanh'],
    [
      { id: `G1-${tag}`, loai_goi: 'ĐÃ BÁO GIÁ', bien_so: `${p.plateB} - Chị B ${tag} - ${p.phoneB}`, ngay_hen: vnDay(0), trang_thai: '3. Đã báo giá', chi_nhanh: 'CN2' },
      { id: `G2-${tag}`, loai_goi: 'ĐÃ LÀM', bien_so: p.plateB, ngay_hen: vnDay(0), trang_thai: '5. Đã sử dụng', chi_nhanh: 'CN2' },
    ],
  );
  sheet('BÁO CÁO LX', ['BÁO CÁO TỒN KHO'], []);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Nhập toàn bộ file AppSheet', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let prisma: PrismaService;
  let owner: string;
  let tag: string;
  let file: Buffer;
  let ids: { phoneA: string; phoneB: string; plateA: string; plateB: string; plateWalk: string };

  beforeAll(async () => {
    tag = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
    app = await createApp();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);
    owner = (await login(app, PHONES.owner)).token;
    ids = { phoneA: randomPhone(), phoneB: randomPhone(), plateA: randomPlate(), plateB: randomPlate(), plateWalk: randomPlate() };
    file = await workbook(tag, ids);
  });
  afterAll(() => app.close());

  const finish = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const v = (await request(http).get(`/api/imports/appsheet-full/${id}`).set(bearer(owner)).expect(200)).body;
      if (v.status !== 'DANG_NHAP') return v;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('Nhập quá lâu');
  };
  const run = async () => {
    const pv = await request(http).post('/api/imports/appsheet-full/preview').set(bearer(owner)).attach('file', file, 'appsheet.xlsx').expect(201);
    await request(http).post(`/api/imports/appsheet-full/${pv.body.id}/commit`).set(bearer(owner)).expect(200);
    const v = await finish(pv.body.id);
    expect(v).toMatchObject({ status: 'XONG', error: null });
    return { pv: pv.body, v };
  };
  const step = (v: { steps: { step: string; created: number; skipped: number }[] }, s: string) => v.steps.find((x) => x.step === s)!;

  it('chỉ garage có quyền nhập dữ liệu; file không đúng bị từ chối', async () => {
    const sales = (await login(app, PHONES.sales)).token;
    await request(http).post('/api/imports/appsheet-full/preview').set(bearer(sales)).attach('file', file, 'appsheet.xlsx').expect(403);
    const partner = (await login(app, PHONES.partnerOwner)).token;
    await request(http).post('/api/imports/appsheet-full/preview').set(bearer(partner)).attach('file', file, 'appsheet.xlsx').expect(403);
    await request(http).post('/api/imports/appsheet-full/preview').set(bearer(owner)).attach('file', Buffer.from('a,b\n1,2'), 'khach.csv').expect(400);
    const empty = new ExcelJS.Workbook();
    empty.addWorksheet('KHACH_HANG').addRow(['ten_kh']);
    const r = await request(http)
      .post('/api/imports/appsheet-full/preview')
      .set(bearer(owner))
      .attach('file', Buffer.from(await empty.xlsx.writeBuffer()), 'thieu.xlsx')
      .expect(400);
    expect(r.body.message).toContain('thiếu sheet');
  });

  it('xem trước đếm đúng, nhập chạy nền đủ các bước; số liệu chuyển sang đúng', async () => {
    const { pv, v } = await run();
    expect(pv.summary.counts).toMatchObject({ suppliers: 1, customers: 3, customersMerged: 1, products: 3, lotProducts: 1, orders: 3, openOrders: 1, cashEntries: 3, bookings: 1, calls: 1 });
    expect(pv.issues.some((i: { message: string }) => i.message.includes(`DHBX${tag}`))).toBe(true); // CN7 bị bỏ
    expect(step(v, 'DON_HANG').created).toBe(3);
    const t = (await prisma.branch.findFirstOrThrow({ where: { code: 'CN1', tenant: { type: 'GARAGE' } } })).tenantId;

    // NCC: công nợ còn phải trả
    const sup = await prisma.supplier.findFirstOrThrow({ where: { tenantId: t, name: `NCC Lốp ${tag}` } });
    expect(sup).toMatchObject({ openingPayable: 1_000_000n });

    // Khách: 2 dòng cùng SĐT gộp, cộng dồn công nợ, CN5 → CN1; khách SĐT sai còn trả trước vẫn được tạo
    const a = await prisma.customer.findFirstOrThrow({ where: { tenantId: t, phone: ids.phoneA }, include: { ownerships: { include: { vehicle: true } } } });
    expect(a).toMatchObject({ openingDebt: 500_000n, source: 'KHACH_CU' });
    expect(a.branchId).toBe((await prisma.branch.findFirstOrThrow({ where: { tenantId: a.tenantId, code: 'CN1' } })).id);
    expect(a.ownerships[0]!.vehicle).toMatchObject({ make: 'Toyota', model: 'Vios', odometerKm: 52000 });
    expect(await prisma.customer.findFirstOrThrow({ where: { tenantId: t, name: `Gara Trả Trước ${tag}` } })).toMatchObject({ phone: null, openingDebt: -500_000n });
    // Xe của "Khách lẻ" nhập không có chủ
    const walkVehicle = await prisma.vehicle.findFirstOrThrow({ where: { tenantId: t, plateNo: ids.plateWalk }, include: { ownerships: true } });
    expect(walkVehicle.ownerships).toHaveLength(0);

    // Sản phẩm, nhóm hàng, mã hàng chuẩn hoá; tồn CN5 cộng vào CN1, CN6 bỏ; hàng lô nhập đúng lô + phần chưa ghi lô
    const loc = await prisma.product.findFirstOrThrow({ where: { tenantId: t, code: `LOC-${tag}` }, include: { category: true, stock: { include: { branch: true } } } });
    expect(loc).toMatchObject({ salePrice: 150_000n, costPrice: 90_000n, brand: 'Bosch', trackLots: false });
    expect(loc.category?.name).toBe(`PT${tag}`);
    expect(loc.stock.map((s) => `${s.branch.code}:${Number(s.quantity)}`)).toEqual(['CN1:7']);
    const lop = await prisma.product.findFirstOrThrow({ where: { tenantId: t, code: `LOP-${tag}` }, include: { stock: true } });
    expect(lop.trackLots).toBe(true);
    expect(Number(lop.stock[0]!.quantity)).toBe(4);
    const lots = await prisma.stockLot.findMany({ where: { productId: lop.id }, orderBy: { receivedAt: 'asc' } });
    expect(lots.map((l) => `${l.lotNo}:${Number(l.qtyLeft)}:${l.unitCost}:${l.source}`)).toEqual([`L1-${tag}:3:950000:DAU_KY`, `null:1:1000000:DAU_KY`]);

    // Đơn: đã giao, đã thu đủ, không trừ kho; dòng giữ KTV & giá vốn; dòng đã xoá bỏ
    const o = await prisma.repairOrder.findFirstOrThrow({ where: { tenantId: t, code: `DHBA${tag}` }, include: { items: { orderBy: { sortOrder: 'asc' } }, branch: true } });
    expect(o).toMatchObject({ status: 'DA_GIAO', customerId: a.id, subtotal: 1_700_000n, orderDiscount: 100_000n, total: 1_600_000n, paid: 1_600_000n, odometerKm: 52000 });
    expect(o.items.map((i) => [i.kind, i.name, Number(i.quantity), Number(i.amount), Number(i.costPrice), i.technicianName])).toEqual([
      ['PHU_TUNG', `Lọc dầu ${tag}`, 2, 300_000, 90_000, 'KTV Cũ'],
      ['PHU_TUNG', `Lốp ${tag}`, 1, 1_400_000, 950_000, null],
    ]);
    expect(o.items[0]!.productId).toBe(loc.id);
    expect(await prisma.stockMovement.count({ where: { orderId: o.id } })).toBe(0);
    const w = await prisma.repairOrder.findFirstOrThrow({ where: { tenantId: t, code: `DHBW${tag}` }, include: { customer: true, branch: true } });
    expect(w.branch.code).toBe('CN1');
    expect(w.customer.name).toBe('Khách lẻ CN1 (dữ liệu cũ)');
    // Đơn đặt hàng đang xử lý: nhập là đơn đang mở, chưa thu
    expect(await prisma.repairOrder.findFirstOrThrow({ where: { tenantId: t, code: `DHBO${tag}` } })).toMatchObject({ status: 'TIEP_NHAN', paid: 0n });

    // Thu chi: khoản mục riêng cho dữ liệu cũ, không gắn khách / NCC (công nợ không bị trừ 2 lần); giờ lấy từ mã phiếu
    const cash = await prisma.cashEntry.findMany({ where: { tenantId: t, code: { contains: tag } }, orderBy: { occurredAt: 'asc' } });
    expect(cash.map((e) => [e.type, e.category, Number(e.amount), e.customerId, e.supplierId])).toEqual([
      ['THU', 'CU_THU_BAN_HANG', 1_600_000, null, null],
      ['CHI', 'CU_TRA_NCC', 400_000, null, null],
      ['CHI', 'LUONG', 7_000_000, null, null],
    ]);
    expect(cash[0]!.occurredAt.toISOString()).toBe('2026-06-02T03:10:10.000Z');
    // Công nợ NCC giữ đúng số AppSheet (phiếu trả NCC cũ không trừ lần nữa)
    const pay = (await request(http).get('/api/finance/payables?all=1').set(bearer(owner)).expect(200)).body.items.find((x: { id: string }) => x.id === sup.id);
    expect(pay.balance).toBe(1_000_000);

    // Lịch hẹn sắp tới & cuộc gọi còn mở (việc "Khác": không tự nhắn tin cho khách)
    const bk = await prisma.booking.findMany({ where: { tenantId: t, customerId: a.id } });
    expect(bk).toHaveLength(1);
    expect(bk[0]).toMatchObject({ status: 'DA_XAC_NHAN', service: 'Thay lốp' });
    const care = await prisma.careTask.findMany({ where: { tenantId: t, refKey: { startsWith: `APPSHEET:G` }, customer: { phone: ids.phoneB } } });
    expect(care).toHaveLength(1);
    expect(care[0]).toMatchObject({ kind: 'KHAC', status: 'CAN_GOI' });

    // Tải danh sách vấn đề
    const csv = await request(http).get(`/api/imports/appsheet-full/${pv.id}/issues.csv`).set(bearer(owner)).expect(200);
    expect(csv.text).toContain('"Sheet","Dòng trong file"');
  });

  it('nhập lại cùng file không tạo trùng', async () => {
    const { v } = await run();
    for (const s of ['NCC', 'DON_HANG', 'THU_CHI', 'LICH_SUA_CHUA', 'TON_KHO']) expect(step(v, s).created).toBe(0);
    expect(step(v, 'KHACH_HANG').created).toBe(0);
    const t = (await prisma.branch.findFirstOrThrow({ where: { code: 'CN1', tenant: { type: 'GARAGE' } } })).tenantId;
    expect(await prisma.customer.count({ where: { tenantId: t, name: `Gara Trả Trước ${tag}` } })).toBe(1);
    expect(await prisma.careTask.count({ where: { tenantId: t, refKey: { startsWith: 'APPSHEET:G1-' + tag } } })).toBe(1);
  });
});
