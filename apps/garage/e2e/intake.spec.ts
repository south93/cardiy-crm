import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAABJRU5ErkJggg==', 'base64');

test.describe('Tiếp nhận xe', () => {
  test.use({ timezoneId: 'Asia/Ho_Chi_Minh' });

  test('xe mới: chụp ảnh đầu xe, biển số, km, chủ xe, thông tin xe → hồ sơ chuẩn → lưu mở đơn Tiếp nhận', async ({ page, isMobile }) => {
    const plate = randomPlate();
    await loginUI(page, PHONES.sales);
    await page.getByTestId('top-intake').click();
    await expect(page).toHaveURL(/\/tiep-nhan$/);
    const save = page.getByTestId(isMobile ? 'intake-save-mobile' : 'intake-save');
    await expect(save).toBeDisabled();
    await expect(page.getByTestId(isMobile ? 'intake-bottom-bar' : 'intake-checklist').first()).toContainText('Cần thêm: Biển số');

    await page.getByTestId('photo-front').setInputFiles({ name: 'dau-xe.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByRole('button', { name: 'Bỏ ảnh Đầu xe' })).toBeVisible();
    await page.locator('#f-plate').fill(plate);
    await page.locator('#f-km').fill('45000');
    await expect(page.locator('#f-km')).toHaveValue('45.000');
    await page.locator('#f-phone').fill(randomPhone());
    await page.locator('#f-name').fill('Anh Tiếp Nhận UI');
    await page.locator('#f-make').selectOption('Hyundai');
    await page.locator('#f-model').fill('Accent');
    await page.locator('#f-year').selectOption('2021');
    await page.getByRole('button', { name: 'Bạc', exact: true }).click();
    await page.locator('#f-tire').fill('185/65r15');
    await page.locator('#f-mdate').fill('2026-11-01');
    await page.locator('#f-mkm').fill('40000');
    await expect(page.getByTestId('intake-next-due')).toContainText('45.000 km');
    await expect(page.getByTestId('intake-next-due')).toContainText('01/02/2027');
    await page.locator('#f-note').fill('Đèn check engine sáng');
    await expect(page.getByTestId('intake-score').first()).toHaveText('10/11');
    await expect(save).toBeEnabled();
    await save.click();

    await expect(page).toHaveURL(/\/don-hang\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Đèn check engine sáng').first()).toBeVisible();
  });

  test('xe đã có hồ sơ: nhập biển số → Dùng lại hồ sơ → chỉ cần ảnh + km', async ({ page, request, isMobile }) => {
    test.skip(isMobile, 'luồng dùng lại kiểm trên máy tính');
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const h = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.sales, password: 'Cardiy2026' } })).json()).accessToken}` };
    const plate = randomPlate();
    const phone = randomPhone();
    await request.post(`${api}/api/customers`, { headers: h, data: { name: 'Khách Cũ Tiếp Nhận', phone, vehicle: { plate, make: 'Mazda', model: 'CX-5', year: 2020, color: 'Đỏ', tireSize: '225/55R19', odometerKm: 30000 } } });

    await loginUI(page, PHONES.sales);
    await page.goto('/tiep-nhan');
    await page.locator('#f-plate').fill(plate);
    const found = page.getByTestId('intake-found');
    await expect(found).toContainText('Mazda CX-5 2020');
    await expect(found).toContainText('Khách Cũ Tiếp Nhận');
    await found.getByTestId('intake-reuse').click();
    await expect(page.locator('#f-name')).toHaveValue('Khách Cũ Tiếp Nhận');
    await expect(page.locator('#f-make')).toHaveValue('Mazda');
    await expect(page.locator('#f-tire')).toHaveValue('225/55R19');
    await expect(page.getByTestId('intake-score').first()).toHaveText('8/11');

    await page.getByTestId('photo-front').setInputFiles({ name: 'dau-xe.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#f-km').fill('31500');
    await page.getByTestId('intake-save').click();
    await expect(page).toHaveURL(/\/don-hang\/[0-9a-f-]{36}$/);

    // Lần sau nhập lại biển số: báo xe đang có đơn chưa giao
    await page.goto('/tiep-nhan');
    await page.locator('#f-plate').fill(plate);
    await expect(page.getByTestId('intake-found')).toContainText('chưa giao');
  });
});
