import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createApp, login, PHONES, randomPhone, randomPlate } from './helpers';

describe('Nhân viên nghỉ việc (thay cho xoá): chuyển việc đang dở, giữ lịch sử', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let prisma: PrismaService;
  let owner: string;
  let cn1: string;
  const role: Record<string, string> = {};

  beforeAll(async () => {
    app = await createApp();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);
    for (const r of await prisma.role.findMany({ where: { tenantId: null } })) role[r.code] = r.id;
    owner = (await login(app, PHONES.owner)).token;
    const branches = await request(http).get('/api/branches').set(bearer(owner));
    cn1 = branches.body.find((b: { code: string }) => b.code === 'CN1').id;
  });
  afterAll(() => app.close());

  const newStaff = async (name: string) => {
    const phone = randomPhone();
    const r = await request(http)
      .post('/api/staff')
      .set(bearer(owner))
      .send({ fullName: name, phone, roles: [{ roleId: role.KTV, branchId: cn1 }] })
      .expect(201);
    const list = (await request(http).get('/api/staff').set(bearer(owner)).expect(200)).body as { membershipId: string; phone: string }[];
    return { id: list.find((s) => s.phone === phone)!.membershipId, phone, password: r.body.tempPassword as string };
  };
  const newOrder = async (technicianId: string) => {
    const c = await request(http)
      .post('/api/customers')
      .set(bearer(owner))
      .send({ name: 'Khách nghỉ việc', phone: randomPhone(), vehicle: { plate: randomPlate() } })
      .expect(201);
    const cust = (await request(http).get(`/api/customers/${c.body.id}`).set(bearer(owner)).expect(200)).body;
    const o = await request(http)
      .post('/api/orders')
      .set(bearer(owner))
      .send({
        branchId: cn1,
        customerId: c.body.id,
        vehicleId: cust.vehicles[0].id,
        technicianId,
        items: [{ kind: 'DICH_VU', name: 'Thay dầu', quantity: 1, unitPrice: 100_000, technicianId }],
      })
      .expect(201);
    return { orderId: o.body.id as string, customerId: c.body.id as string, vehicleId: cust.vehicles[0].id as string };
  };

  it('cho nghỉ việc: đơn đang làm, hạng mục, lịch hẹn chuyển sang người nhận; đơn đã giao giữ tên người cũ; tài khoản bị khoá, ẩn', async () => {
    const leaver = await newStaff('KTV Sắp Nghỉ');
    const receiver = await newStaff('KTV Nhận Việc');

    // Đơn đã giao (lịch sử) và đơn đang làm của người nghỉ
    const done = await newOrder(leaver.id);
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request(http).post(`/api/orders/${done.orderId}/status`).set(bearer(owner)).send({ to }).expect(200);
    await request(http).post(`/api/orders/${done.orderId}/status`).set(bearer(owner)).send({ to: 'DA_GIAO', allowDebt: true }).expect(200);
    const open = await newOrder(leaver.id);
    const bk = await prisma.booking.create({
      data: {
        tenantId: (await prisma.branch.findUniqueOrThrow({ where: { id: cn1 } })).tenantId,
        branchId: cn1,
        code: `LH-NV-${Date.now()}`,
        customerId: open.customerId,
        vehicleId: open.vehicleId,
        scheduledAt: new Date(Date.now() + 3 * 86_400_000),
        service: 'Bảo dưỡng',
        status: 'DA_XAC_NHAN',
        technicianId: leaver.id,
      },
    });

    const work = (await request(http).get(`/api/staff/${leaver.id}/workload`).set(bearer(owner)).expect(200)).body;
    expect(work).toMatchObject({ techOrders: 1, orderItems: 1, bookings: 1, total: 3 });

    // Không tự cho mình nghỉ; người nhận phải đang làm
    const me = ((await request(http).get('/api/staff').set(bearer(owner))).body as { membershipId: string; isSelf: boolean }[]).find((s) => s.isSelf)!;
    await request(http).post(`/api/staff/${me.membershipId}/depart`).set(bearer(owner)).send({}).expect(403);
    await request(http).post(`/api/staff/${leaver.id}/depart`).set(bearer(owner)).send({ transferToId: leaver.id }).expect(400);

    const r = await request(http).post(`/api/staff/${leaver.id}/depart`).set(bearer(owner)).send({ transferToId: receiver.id, note: 'Nghỉ từ 01/12' }).expect(200);
    expect(r.body.moved).toMatchObject({ techOrders: 1, orderItems: 1, bookings: 1 });

    const openOrder = (await request(http).get(`/api/orders/${open.orderId}`).set(bearer(owner)).expect(200)).body;
    expect(openOrder.technician.id).toBe(receiver.id);
    expect(openOrder.items[0].technicianId).toBe(receiver.id);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: bk.id } })).technicianId).toBe(receiver.id);
    // Lịch sử: đơn đã giao vẫn ghi người cũ
    const doneOrder = (await request(http).get(`/api/orders/${done.orderId}`).set(bearer(owner)).expect(200)).body;
    expect(doneOrder.technician.name).toBe('KTV Sắp Nghỉ');
    expect(doneOrder.items[0].technicianName).toBe('KTV Sắp Nghỉ');

    // Danh sách: đánh dấu nghỉ việc, người nhận việc; không đăng nhập được; không còn trong danh sách chọn KTV
    const row = ((await request(http).get('/api/staff').set(bearer(owner))).body as { membershipId: string; status: string; departure: { transferredTo: string; note: string } | null }[]).find(
      (s) => s.membershipId === leaver.id,
    )!;
    expect(row.status).toBe('LOCKED');
    expect(row.departure).toMatchObject({ transferredTo: 'KTV Nhận Việc', note: 'Nghỉ từ 01/12' });
    await request(http).post('/api/auth/login').send({ phone: leaver.phone, password: leaver.password }).expect(401);
    const opts = (await request(http).get(`/api/orders/staff-options?branchId=${cn1}`).set(bearer(owner)).expect(200)).body as { id: string }[];
    expect(opts.map((o) => o.id)).not.toContain(leaver.id);
    // Đã nghỉ thì không cho nghỉ lần nữa; không chuyển việc cho người đã nghỉ
    await request(http).post(`/api/staff/${leaver.id}/depart`).set(bearer(owner)).send({}).expect(409);
    const other = await newStaff('KTV Khác');
    await request(http).post(`/api/staff/${other.id}/depart`).set(bearer(owner)).send({ transferToId: leaver.id }).expect(400);

    // Đi làm lại: mở khoá, bỏ đánh dấu nghỉ việc
    await request(http).post(`/api/staff/${leaver.id}/unlock`).set(bearer(owner)).expect(200);
    const back = ((await request(http).get('/api/staff').set(bearer(owner))).body as { membershipId: string; status: string; departure: unknown }[]).find((s) => s.membershipId === leaver.id)!;
    expect(back).toMatchObject({ status: 'ACTIVE', departure: null });
  });

  it('KTV không có quyền cho người khác nghỉ việc', async () => {
    const tech = (await login(app, PHONES.tech)).token;
    const someone = await newStaff('KTV Bị Thử');
    await request(http).post(`/api/staff/${someone.id}/depart`).set(bearer(tech)).send({}).expect(403);
  });
});
