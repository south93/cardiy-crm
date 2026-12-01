import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

/** Bảng "Xe" của AppSheet (dữ liệu giả): Thông tin hiển thị = "Biển - [CNx] Tên - SĐT" */
const VIEW_HEAD = ['Thông tin hiển thị', 'Biển số', 'Hãng xe', 'Dòng xe', 'Đời xe', 'Màu xe', 'Size lốp', 'Km', 'Ghi chú'];
const csv = (rows: string[][]) => Buffer.from('﻿' + [VIEW_HEAD, ...rows].map((r) => r.map((c) => `"${c}"`).join(',')).join('\r\n'), 'utf8');

describe('Nhập xe từ trang Xe (CSV / Excel): mỗi xe một chủ, một chủ nhiều xe', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
  });
  afterAll(() => app.close());

  const preview = (buf: Buffer, name: string) => request(http).post('/api/imports/preview?expect=VEHICLES').set(bearer(owner)).attach('file', buf, name);
  const vehicle = async (plate: string) => {
    const r = await request(http).get('/api/vehicles').query({ q: plate }).set(bearer(owner)).expect(200);
    const v = r.body.items.find((i: { plate: string }) => i.plate.replace(/[^A-Z0-9]/g, '') === plate);
    return v ? (await request(http).get(`/api/vehicles/${v.id}`).set(bearer(owner)).expect(200)).body : null;
  };

  it('CSV: chủ mới có 2 xe; chủ đã có (theo SĐT) được gán thêm xe; khách lẻ → xe chưa có chủ; nhập lại không trùng', async () => {
    const newPhone = randomPhone();
    const oldPhone = randomPhone();
    const [a1, a2, b1, w1] = [randomPlate(), randomPlate(), randomPlate(), randomPlate()];
    // Chủ đã có sẵn trên CRM
    const old = (await request(http).post('/api/customers').set(bearer(owner)).send({ name: 'Chị Chủ Cũ Nhập Xe', phone: oldPhone }).expect(201)).body;

    const file = csv([
      [`${a1} - CN1 ANH CHỦ MỚI - ${newPhone}`, a1, 'MG', 'ZS', '2020', 'Đỏ', '205/60R16', '188.605', ''],
      [`${a2} - CN1 ANH CHỦ MỚI - ${newPhone}`, a2, 'MITSUBISHI', 'XPANDER', '2023', '', '205/55R17', '', ''],
      [`${b1} - Chị Chủ Cũ - ${oldPhone}`, b1, 'TOYOTA', 'YARIS', '', 'Trắng', '185/60R15', '', ''],
      [`${w1} - Khách lẻ`, w1, 'TOYOTA', 'VIOS', '2014', '', '', '', ''],
    ]);
    const prev = await preview(file, 'xe.csv').expect(201);
    expect(prev.body).toMatchObject({ kind: 'VEHICLES' });
    expect(prev.body.summary).toMatchObject({ newCustomers: 1, existingCustomers: 1, newVehicles: 4 });
    await request(http).post(`/api/imports/${prev.body.id}/commit`).set(bearer(owner)).send({}).expect(200);

    const va1 = await vehicle(a1);
    const va2 = await vehicle(a2);
    expect(va1).toMatchObject({ make: 'MG', model: 'ZS', year: 2020, color: 'Đỏ', tireSize: '205/60R16', odometerKm: 188605 });
    const ownerOf = (v: { owners: { toDate: string | null; customer: { id: string; name: string; phone: string } }[] }) => v.owners.filter((o) => !o.toDate);
    // Mỗi xe đúng một chủ hiện tại; 2 xe cùng một chủ (tên bỏ biển số và mã chi nhánh)
    expect(ownerOf(va1)).toHaveLength(1);
    expect(ownerOf(va1)[0]!.customer).toMatchObject({ name: 'ANH CHỦ MỚI', phone: newPhone });
    expect(ownerOf(va2)[0]!.customer.id).toBe(ownerOf(va1)[0]!.customer.id);
    // Chủ đã có: gán vào khách sẵn có, không tạo khách mới
    expect(ownerOf(await vehicle(b1))[0]!.customer.id).toBe(old.id);
    // Khách lẻ: xe không gán chủ
    expect(ownerOf(await vehicle(w1))).toHaveLength(0);

    const again = await preview(file, 'xe.csv').expect(201);
    expect(again.body.summary).toMatchObject({ newCustomers: 0, newVehicles: 0 });
  });

  it('xe đã thuộc chủ khác: không tự đổi chủ, báo cần kiểm tra', async () => {
    const plate = randomPlate();
    const p1 = randomPhone();
    await request(http).post('/api/customers').set(bearer(owner)).send({ name: 'Chủ Đang Giữ Xe', phone: p1, vehicle: { plate } }).expect(201);
    const prev = await preview(csv([[`${plate} - Người Khác - ${randomPhone()}`, plate, 'KIA', 'MORNING', '', '', '', '', '']]), 'xe.csv').expect(201);
    expect(prev.body.issues.some((i: { message: string }) => i.message.includes('đang thuộc khách khác'))).toBe(true);
    await request(http).post(`/api/imports/${prev.body.id}/commit`).set(bearer(owner)).send({}).expect(200);
    const v = await vehicle(plate);
    expect(v.owners.filter((o: { toDate: string | null }) => !o.toDate).map((o: { customer: { phone: string } }) => o.customer.phone)).toEqual([p1]);
    expect(v.make).toBe('KIA'); // vẫn bổ sung thông tin còn trống
  });

  it('Excel (.xlsx) sheet XE; file khách hàng ở trang Xe bị từ chối', async () => {
    const plate = randomPlate();
    const phone = randomPhone();
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('KHACH_HANG').addRow(['Tên khách hàng', 'Điện thoại']);
    const ws = wb.addWorksheet('XE');
    ws.addRow(['thong_tin_kh', 'bien_so', 'hang_xe', 'dong_xe', 'doi_xe', 'mau_xe', 'size_lop', 'km_chay']);
    // SĐT dạng số (Excel mất số 0 đầu)
    ws.addRow([`Anh Excel - ${phone.slice(1)}`, plate, 'FORD', 'RANGER', 2019, 'Xám', '265/60R18', 85078]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const prev = await preview(buf, 'xe.xlsx').expect(201);
    expect(prev.body.summary).toMatchObject({ newCustomers: 1, newVehicles: 1 });
    await request(http).post(`/api/imports/${prev.body.id}/commit`).set(bearer(owner)).send({}).expect(200);
    const v = await vehicle(plate);
    expect(v).toMatchObject({ make: 'FORD', model: 'RANGER', year: 2019, color: 'Xám', tireSize: '265/60R18', odometerKm: 85078 });
    expect(v.owners[0].customer.phone).toBe(phone);

    const customersFile = Buffer.from(`\uFEFF"Tên khách hàng","Điện thoại","Chi tiết xe"\r\n"Không phải xe","${randomPhone()}","${randomPlate()}"`, 'utf8');
    const bad = await preview(customersFile, 'khach.csv').expect(400);
    expect(bad.body.message).toContain('file khách hàng');
  });
});
