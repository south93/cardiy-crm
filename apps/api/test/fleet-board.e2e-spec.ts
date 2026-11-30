import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

/** yyyy-mm-dd theo giờ Việt Nam, cách hôm nay `days` ngày */
const vnDay = (days: number) => new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

describe('Tách riêng: hồ sơ xe & nhắc hạn · nhắc bảo dưỡng · lịch gọi theo nhóm', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: string;
  let vehicleId: string;
  let plate: string;
  let phone: string;

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    plate = randomPlate();
    phone = randomPhone();
    const c = await request(http)
      .post('/api/customers')
      .set(bearer(owner))
      .send({ name: 'Anh Hạn Giấy Tờ', phone, vehicle: { plate, make: 'Ford', model: 'Ranger', odometerKm: 40_000 } })
      .expect(201);
    const cust = (await request(http).get(`/api/customers/${c.body.id}`).set(bearer(owner)).expect(200)).body;
    vehicleId = cust.vehicles[0].id;
    // Số ngày nhắc đặt riêng cho xe: không phụ thuộc cài đặt mặc định mà test khác có thể đổi
    await request(http)
      .patch(`/api/vehicles/${vehicleId}`)
      .set(bearer(owner))
      .send({
        registrationExpiry: vnDay(10),
        insuranceExpiry: vnDay(-2),
        badgeExpiry: vnDay(100),
        badgeNo: 'HP-TEST',
        registrationRemindDays: 30,
        insuranceRemindDays: 30,
        badgeRemindDays: 30,
      })
      .expect(200);
  });
  afterAll(() => app.close());

  const board = (qs: string) => request(http).get(`/api/fleet/compliance?${qs}`).set(bearer(owner)).expect(200);

  it('hồ sơ xe & nhắc hạn: trạng thái từng giấy tờ, lọc theo loại / tình trạng, tìm theo biển hoặc SĐT', async () => {
    const all = (await board(`view=tat-ca&q=${plate}`)).body;
    expect(all.items).toHaveLength(1);
    const r = all.items[0];
    expect(r.vehicle.id).toBe(vehicleId);
    expect(r.owner).toMatchObject({ name: 'Anh Hạn Giấy Tờ', phone });
    expect(r.badgeNo).toBe('HP-TEST');
    expect(r.docs.DANG_KIEM).toMatchObject({ expiry: vnDay(10), daysLeft: 10, state: 'SAP_HET', remindDays: 30, customRemind: true });
    expect(r.docs.BAO_HIEM).toMatchObject({ daysLeft: -2, state: 'QUA_HAN' });
    expect(r.docs.PHU_HIEU).toMatchObject({ daysLeft: 100, state: 'CON_HAN' });
    expect(r.state).toBe('QUA_HAN');

    // Theo SĐT chủ xe
    expect((await board(`view=tat-ca&q=${phone}`)).body.items.map((x: { vehicle: { id: string } }) => x.vehicle.id)).toContain(vehicleId);
    // Chỉ xét phù hiệu: còn hạn → không nằm trong "cần xử lý"
    expect((await board(`type=PHU_HIEU&view=can-xu-ly&q=${plate}`)).body.items).toHaveLength(0);
    expect((await board(`type=PHU_HIEU&view=con-han&q=${plate}`)).body.items).toHaveLength(1);
    expect((await board(`type=DANG_KIEM&view=sap-het&q=${plate}`)).body.items).toHaveLength(1);
    expect((await board(`type=BAO_HIEM&view=qua-han&q=${plate}`)).body.items).toHaveLength(1);
    const counts = (await board(`view=can-xu-ly&q=${plate}`)).body.counts;
    expect(counts).toMatchObject({ 'can-xu-ly': 1, 'qua-han': 1, 'tat-ca': 1 });

    // Thời điểm nhắc riêng của xe: nhắc phù hiệu trước 120 ngày → vào khoảng "sắp hết hạn"
    await request(http).patch(`/api/vehicles/${vehicleId}`).set(bearer(owner)).send({ badgeRemindDays: 120 }).expect(200);
    expect((await board(`type=PHU_HIEU&view=sap-het&q=${plate}`)).body.items[0].docs.PHU_HIEU).toMatchObject({ remindDays: 120, state: 'SAP_HET', customRemind: true });
  });

  it('nhắc bảo dưỡng: hạng mục của mọi xe kèm km đã chạy, hạn kế tiếp; lọc hạng mục, tình trạng', async () => {
    await request(http)
      .post(`/api/maintenance/vehicles/${vehicleId}`)
      .set(bearer(owner))
      .send({ categoryCode: 'DAU_NHOT', itemName: 'Thay dầu máy 5W-30', installedAt: vnDay(-150), installedKm: 35_000, intervalKm: 5_000, intervalMonths: 6 })
      .expect(201);
    const m = (await request(http).get(`/api/fleet/maintenance?view=tat-ca&q=${plate}`).set(bearer(owner)).expect(200)).body;
    expect(m.categories.map((c: { code: string }) => c.code)).toContain('DAU_NHOT');
    expect(m.items).toHaveLength(1);
    // ODO 40.000, thay ở 35.000, định mức 5.000 km → đã chạy 5.000 km, đến hạn
    expect(m.items[0]).toMatchObject({ itemName: 'Thay dầu máy 5W-30', installedKm: 35_000, kmDriven: 5_000, nextDueKm: 40_000, kmRemaining: 0, alertState: 'QUA_HAN', vehicle: { id: vehicleId } });
    const due = (await request(http).get(`/api/fleet/maintenance?view=qua-han&category=DAU_NHOT&q=${plate}`).set(bearer(owner)).expect(200)).body;
    expect(due.items).toHaveLength(1);
    const other = (await request(http).get(`/api/fleet/maintenance?view=tat-ca&category=LOP&q=${plate}`).set(bearer(owner)).expect(200)).body;
    expect(other.items).toHaveLength(0);
  });

  it('lịch gọi tách nhóm: hạn giấy tờ (đăng kiểm, bảo hiểm, phù hiệu) · bảo dưỡng · hỏi thăm & khác', async () => {
    const list = async (group: string) =>
      (await request(http).get(`/api/care/tasks?view=hom-nay&group=${group}&q=${phone}&refresh=true`).set(bearer(owner)).expect(200)).body as {
        items: { kind: string; title: string }[];
        groupCounts: Record<string, number>;
      };
    const giayTo = await list('giay-to');
    const kinds = giayTo.items.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['DANG_KIEM', 'BAO_HIEM']));
    expect(giayTo.items.some((i) => i.title.includes('hù hiệu'))).toBe(true); // phù hiệu (nhắc trước 120 ngày) vào nhóm hạn giấy tờ
    expect(giayTo.items.every((i) => i.kind !== 'BAO_DUONG')).toBe(true);
    expect(Object.keys(giayTo.groupCounts).sort()).toEqual(['bao-duong', 'cham-soc', 'giay-to']);
    const baoDuong = await list('bao-duong');
    expect(baoDuong.items.length).toBeGreaterThan(0);
    expect(baoDuong.items.every((i) => i.kind === 'BAO_DUONG')).toBe(true);
    const khac = await list('cham-soc');
    expect(khac.items.every((i) => i.kind === 'HOI_THAM' || i.kind === 'KHAC')).toBe(true);
    expect(khac.items.some((i) => i.title.includes('hù hiệu'))).toBe(false);
  });

  it('đối tác (không phải garage) không xem được', async () => {
    const partner = (await login(app, PHONES.partnerOwner)).token;
    await request(http).get('/api/fleet/compliance').set(bearer(partner)).expect(403);
    await request(http).get('/api/fleet/maintenance').set(bearer(partner)).expect(403);
  });
});
