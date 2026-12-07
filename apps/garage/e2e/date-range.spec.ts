import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

// Ngày theo giờ Việt Nam (máy chủ hiểu ngày lọc theo giờ VN); trình duyệt cũng đặt múi giờ VN.
// Không làm vậy thì từ 17h–24h UTC (0h–7h sáng VN) "hôm nay" của máy chạy test lệch một ngày.
const day = (offset = 0) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

test.describe('Lọc danh sách theo thời gian', () => {
  test.use({ timezoneId: 'Asia/Ho_Chi_Minh' });
  test.skip(({ isMobile }) => isMobile, 'bảng quản lý xem trên máy tính');

  test('đơn hoàn thành: hôm nay / tuỳ chọn ngày; xuất Excel đúng khoảng ngày', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const headers = { Authorization: `Bearer ${tok}` };
    const cn1 = ((await (await request.get(`${api}/api/branches`, { headers })).json()) as { id: string; code: string }[]).find((b) => b.code === 'CN1')!.id;
    const c = await (await request.post(`${api}/api/customers`, { headers, data: { name: 'Khách lọc ngày UI', phone: randomPhone(), vehicle: { plate: randomPlate() } } })).json();
    const cust = await (await request.get(`${api}/api/customers/${c.id}`, { headers })).json();
    const o = await (
      await request.post(`${api}/api/orders`, { headers, data: { branchId: cn1, customerId: c.id, vehicleId: cust.vehicles[0].id, items: [{ kind: 'DICH_VU', name: 'Rửa xe', quantity: 1, unitPrice: 50_000 }] } })
    ).json();
    for (const to of ['DANG_SUA', 'HOAN_THANH']) await request.post(`${api}/api/orders/${o.id}/status`, { headers, data: { to } });
    expect((await request.post(`${api}/api/orders/${o.id}/status`, { headers, data: { to: 'DA_GIAO', allowDebt: true } })).status()).toBe(200);

    await loginUI(page, PHONES.owner);
    await page.goto('/don-hoan-thanh');
    await page.getByLabel('Tìm đơn').fill(o.code);
    await page.getByTestId('order-date-range').getByLabel('Khoảng thời gian').selectOption('today');
    await expect(page.getByText(o.code)).toBeVisible();

    await page.getByTestId('order-date-range').getByLabel('Khoảng thời gian').selectOption('custom');
    await page.getByLabel('Từ ngày').fill(day(-3));
    await page.getByLabel('Đến ngày').fill(day(-1));
    await expect(page.getByText(`Không có đơn khớp "${o.code}"`)).toBeVisible();

    await page.getByLabel('Đến ngày').fill(day(0));
    await expect(page.getByText(o.code)).toBeVisible();
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-orders').click()]);
    expect(file.suggestedFilename()).toContain(`don-hoan-thanh_${day(-3)}_${day(0)}`);
  });
});
