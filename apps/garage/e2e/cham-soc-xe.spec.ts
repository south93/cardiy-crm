import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

const vnDay = (days: number) => new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

test.describe('Chăm sóc xe: hồ sơ xe & nhắc hạn · nhắc bảo dưỡng · lịch gọi theo nhóm', () => {
  test.skip(({ isMobile }) => isMobile, 'màn quản lý làm trên máy tính');

  test('chủ garage xem xe sắp / đã hết hạn giấy tờ, sửa hạn; xem hạng mục bảo dưỡng đến hạn; lọc lịch gọi theo nhóm', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const headers = { Authorization: `Bearer ${tok}` };
    const plate = randomPlate();
    const created = await (
      await request.post(`${api}/api/customers`, { headers, data: { name: 'Chị Nhắc Hạn Xe', phone: randomPhone(), vehicle: { plate, make: 'Kia', odometerKm: 30_000 } } })
    ).json();
    const cust = await (await request.get(`${api}/api/customers/${created.id}`, { headers })).json();
    const vehicleId = cust.vehicles[0].id as string;
    expect((await request.patch(`${api}/api/vehicles/${vehicleId}`, { headers, data: { registrationExpiry: vnDay(-3), insuranceExpiry: vnDay(90), insuranceRemindDays: 30 } })).status()).toBe(200);
    expect(
      (
        await request.post(`${api}/api/maintenance/vehicles/${vehicleId}`, {
          headers,
          data: { categoryCode: 'DAU_NHOT', itemName: 'Thay dầu máy E2E', installedAt: vnDay(-30), installedKm: 25_500, intervalKm: 5_000 },
        })
      ).status(),
    ).toBe(201);

    await loginUI(page, PHONES.owner);
    // 1. Hồ sơ xe & nhắc hạn
    await page.getByTestId('sidebar').getByRole('link', { name: 'Hồ sơ xe & Nhắc hạn' }).click();
    await expect(page.getByTestId('compliance-board')).toBeVisible();
    await page.getByLabel('Tìm xe').fill(plate);
    const row = page.getByTestId('compliance-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Quá hạn 3 ngày');
    await expect(row).toContainText('Còn 90 ngày');
    await row.getByTestId('edit-doc-dates').click();
    await page.getByTestId('doc-edit-dialog').getByLabel('Hạn đăng kiểm').fill(vnDay(400));
    await page.getByTestId('save-doc-dates').click();
    // Hết quá hạn → rời khỏi "Cần xử lý"
    await expect(page.getByTestId('compliance-table')).toContainText('Không có xe nào');
    await page.getByRole('tab', { name: /Tất cả xe/ }).click();
    await expect(page.getByTestId('compliance-row')).toContainText('Còn 400 ngày');

    // 2. Nhắc bảo dưỡng: đã chạy 4.500 km / định mức 5.000 → sắp đến hạn
    await page.getByTestId('sidebar').getByRole('link', { name: 'Nhắc bảo dưỡng' }).click();
    await expect(page.getByTestId('maintenance-board')).toBeVisible();
    await page.getByLabel('Tìm xe').fill(plate);
    const m = page.getByTestId('maintenance-row');
    await expect(m).toHaveCount(1);
    await expect(m).toContainText('Thay dầu máy E2E');
    await expect(m.getByTestId('maintenance-km-driven')).toContainText('4.500 km');
    await expect(m).toContainText('Sắp đến hạn');

    // 3. Lịch gọi: tab nhóm
    await page.getByTestId('sidebar').getByRole('link', { name: 'Lịch gọi' }).click();
    await expect(page.getByTestId('care-groups')).toBeVisible();
    await page
      .getByTestId('care-groups')
      .getByRole('tab', { name: /Hạn giấy tờ/ })
      .click();
    await page
      .getByTestId('care-groups')
      .getByRole('tab', { name: /Bảo dưỡng/ })
      .click();
    await expect(page.getByTestId('care-groups').getByRole('link', { name: 'nhắc bảo dưỡng' })).toBeVisible();
  });
});
