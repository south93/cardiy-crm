import path from 'node:path';
import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Nhập toàn bộ file AppSheet', () => {
  test.skip(({ isMobile }) => isMobile, 'chuyển dữ liệu làm trên máy tính');

  test('chủ garage: tải file .xlsx → xem trước → xác nhận → tiến độ từng bước tới khi xong', async ({ page }) => {
    await loginUI(page, PHONES.owner);
    await page.goto('/khach-hang/nhap');
    await page.getByTestId('full-import-link').click();
    await expect(page).toHaveURL(/\/khach-hang\/nhap\/toan-bo$/);

    await page.getByTestId('full-import-file').setInputFiles(path.join(__dirname, 'fixtures', 'appsheet-mau.xlsx'));
    await expect(page.getByTestId('full-import-summary')).toContainText('Đơn hàng cũ');
    await expect(page.getByTestId('full-import-summary')).toContainText('Phiếu thu chi cũ');

    page.once('dialog', (d) => void d.accept());
    await page.getByTestId('full-import-commit').click();
    await expect(page.getByTestId('full-import-done')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('full-import-steps')).toContainText('Đơn hàng cũ');
    await expect(page.getByTestId('full-import-steps').locator('li')).toHaveCount(9);

    // Dữ liệu đã vào CRM
    await page.goto('/khach-hang');
    await page.getByLabel('Tìm khách hàng').fill('0911000001');
    await expect(page.getByText('Khách Mẫu Nhập Một').first()).toBeVisible();
  });
});
