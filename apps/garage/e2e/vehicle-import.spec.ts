import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

test.describe('Nhập xe từ trang Xe', () => {
  test.skip(({ isMobile }) => isMobile, 'nhập dữ liệu làm trên máy tính');

  test('chủ garage tải file xe AppSheet: xem trước → xác nhận; 2 xe cùng SĐT về một chủ', async ({ page }) => {
    const phone = randomPhone();
    const [p1, p2] = [randomPlate(), randomPlate()];
    const csv = [
      'Thông tin hiển thị,Biển số,Hãng xe,Dòng xe,Đời xe,Màu xe,Size lốp,Km',
      `${p1} - Anh Nhập Xe UI - ${phone},${p1},TOYOTA,VIOS,2019,Trắng,185/60R15,35000`,
      `${p2} - Anh Nhập Xe UI - ${phone},${p2},FORD,RANGER,2020,Xám,265/60R18,`,
    ].join('\r\n');

    await loginUI(page, PHONES.owner);
    await page.goto('/xe');
    await page.getByTestId('vehicle-import-link').click();
    await expect(page.getByText('Nhập xe từ AppSheet / Excel')).toBeVisible();
    await page.getByTestId('import-file').setInputFiles({ name: 'xe.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + csv, 'utf8') });
    const summary = page.getByTestId('import-summary');
    await expect(summary).toContainText('Xe mới');
    await page.getByTestId('import-commit').click();
    await expect(page.getByTestId('import-result')).toContainText('1 khách, 2 xe');

    await page.goto('/xe');
    await page.getByLabel('Tìm xe').fill(phone);
    await expect(page.getByTestId('vehicle-row')).toHaveCount(2);
    await expect(page.getByTestId('vehicle-table')).toContainText('RANGER');
    await expect(page.getByTestId('vehicle-table')).toContainText('265/60R18');
  });
});
