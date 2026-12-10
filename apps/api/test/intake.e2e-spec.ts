import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAABJRU5ErkJggg==', 'base64');

/** Tiếp nhận xe: một màn gộp ảnh, biển số, km, chủ xe, thông tin xe, mốc bảo dưỡng; xe cũ dùng lại hồ sơ */
describe('Tiếp nhận xe', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let sales: string;
  let tech: string;
  let cn1: string;

  const photo = async () => (await request(http).post('/api/files').set(bearer(sales)).attach('file', PNG, 'dau-xe.png').expect(201)).body.id as string;
  const body = async (over: Record<string, unknown> = {}) => ({
    branchId: cn1,
    plate: randomPlate(),
    odometerKm: 45_000,
    phone: randomPhone(),
    ownerName: 'Anh Tiếp Nhận',
    make: 'Toyota',
    model: 'Vios',
    year: 2019,
    color: 'Trắng',
    tireSize: '185/60R15',
    lastMaintenance: { date: '2026-11-01', km: 40_000, oilType: 'KHOANG' },
    note: 'Phanh kêu khi đạp mạnh',
    photos: [{ fileId: await photo(), tag: 'Đầu xe' }],
    ...over,
  });

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    sales = (await login(app, PHONES.sales)).token;
    tech = (await login(app, PHONES.tech)).token;
    cn1 = (await request(http).get('/api/branches').set(bearer(sales))).body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  it('xe mới: tạo khách + xe + mốc thay dầu + đơn Tiếp nhận (km, ảnh, ghi chú)', async () => {
    const b = await body();
    const r = (await request(http).post('/api/intake').set(bearer(sales)).send(b).expect(201)).body;
    expect(r.code).toMatch(/^DH/);
    const o = (await request(http).get(`/api/orders/${r.orderId}`).set(bearer(sales)).expect(200)).body;
    expect(o).toMatchObject({ status: 'TIEP_NHAN', odometerKm: 45_000, request: 'Phanh kêu khi đạp mạnh', customer: { name: 'Anh Tiếp Nhận' } });
    const v = (await request(http).get(`/api/vehicles/${r.vehicleId}`).set(bearer(sales)).expect(200)).body;
    expect(v).toMatchObject({ make: 'Toyota', model: 'Vios', year: 2019, color: 'Trắng', tireSize: '185/60R15', odometerKm: 45_000 });
    const m = (await request(http).get(`/api/maintenance/vehicles/${r.vehicleId}`).set(bearer(sales)).expect(200)).body;
    const oil = m.active.find((x: { categoryCode: string }) => x.categoryCode === 'DAU_NHOT');
    expect(oil).toMatchObject({ itemName: 'Thay dầu nhớt (Dầu khoáng, bán tổng hợp)', installedKm: 40_000, intervalKm: 5000, intervalMonths: 3, nextDueKm: 45_000 });

    // Gợi ý cỡ lốp cùng dòng xe
    expect((await request(http).get('/api/intake/tire-sizes').query({ make: 'toyota', model: 'VIOS' }).set(bearer(sales)).expect(200)).body).toContain('185/60R15');

    // Xe đang có đơn chưa giao: tra ra đơn đó, không tiếp nhận lần nữa
    const look = (await request(http).get('/api/intake/lookup').query({ plate: b.plate }).set(bearer(sales)).expect(200)).body;
    expect(look).toMatchObject({ vehicle: { id: r.vehicleId, make: 'Toyota' }, owner: { name: 'Anh Tiếp Nhận' }, openOrder: { code: r.code }, lastMaintenance: { date: '2026-11-01', km: 40_000, oilType: 'KHOANG' } });
    const again = await request(http).post('/api/intake').set(bearer(sales)).send({ ...(await body()), plate: b.plate, phone: b.phone }).expect(400);
    expect(again.body.message).toContain(`đang có đơn ${r.code}`);
  });

  it('xe đã có hồ sơ: dùng lại, đổi chủ theo SĐT, không ghi trùng mốc thay dầu; kiểm tra dữ liệu', async () => {
    const b = await body();
    const first = (await request(http).post('/api/intake').set(bearer(sales)).send(b).expect(201)).body;
    // Bán hàng thêm hạng mục vào đơn tiếp nhận rồi làm, giao xe
    await request(http).put(`/api/orders/${first.orderId}/items`).set(bearer(sales)).send({ items: [{ kind: 'DICH_VU', name: 'Thay dầu', quantity: 1, unitPrice: 300_000 }] }).expect(200);
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request(http).post(`/api/orders/${first.orderId}/status`).set(bearer(sales)).send({ to }).expect(200);
    await request(http).post(`/api/orders/${first.orderId}/status`).set(bearer(sales)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);

    // Km nhỏ hơn lần trước → chặn
    await request(http).post('/api/intake').set(bearer(sales)).send({ ...(await body()), plate: b.plate, phone: b.phone, odometerKm: 1000, lastMaintenance: null }).expect(400);
    // Mốc bảo dưỡng lớn hơn km hiện tại → chặn
    await request(http).post('/api/intake').set(bearer(sales)).send({ ...(await body()), plate: b.plate, odometerKm: 50_000, lastMaintenance: { date: '2026-11-01', km: 60_000, oilType: 'KHOANG' } }).expect(400);
    // Thiếu ảnh đầu xe → chặn
    await request(http).post('/api/intake').set(bearer(sales)).send({ ...(await body()), photos: [] }).expect(400);

    // Chủ mới (SĐT khác) mang xe tới: xe chuyển sang khách mới, mốc dầu giống cũ không ghi lại
    const newPhone = randomPhone();
    const second = (await request(http).post('/api/intake').set(bearer(sales)).send({ ...(await body()), plate: b.plate, phone: newPhone, ownerName: 'Chủ Mới', odometerKm: 52_000, tireSize: null, color: null }).expect(201)).body;
    expect(second.vehicleId).toBe(first.vehicleId);
    expect(second.customerId).not.toBe(first.customerId);
    const look = (await request(http).get('/api/intake/lookup').query({ plate: b.plate }).set(bearer(sales)).expect(200)).body;
    expect(look.owner).toMatchObject({ name: 'Chủ Mới' });
    expect(look.vehicle).toMatchObject({ odometerKm: 52_000, tireSize: '185/60R15', color: 'Trắng' });
    const m = (await request(http).get(`/api/maintenance/vehicles/${first.vehicleId}`).set(bearer(sales)).expect(200)).body;
    expect([...m.active, ...m.history].filter((x: { categoryCode: string }) => x.categoryCode === 'DAU_NHOT')).toHaveLength(1);
    // Khách quen theo SĐT
    expect((await request(http).get('/api/intake/customer').query({ phone: newPhone }).set(bearer(sales)).expect(200)).body).toMatchObject({ name: 'Chủ Mới' });

    // KTV không có quyền tiếp nhận
    await request(http).get('/api/intake/lookup').query({ plate: b.plate }).set(bearer(tech)).expect(403);
  });
});
