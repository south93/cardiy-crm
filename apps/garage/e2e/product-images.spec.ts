import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.describe('Ảnh sản phẩm', () => {
  test.skip(({ isMobile }) => isMobile, 'quản lý danh mục làm trên máy tính');

  test('thủ kho thêm sản phẩm kèm 2 ảnh → chi tiết hiện ảnh, danh sách có ảnh chính', async ({ page }) => {
    const tag = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
    const name = `Mâm có ảnh ${tag}`;
    await loginUI(page, PHONES.storekeeper);
    await page.goto('/danh-muc');
    await page.getByTestId('add-product').click();
    const form = page.locator('#product-form');
    await form.getByLabel('Tên sản phẩm / dịch vụ').fill(name);
    await form.getByLabel('Giá bán').fill('3500000');
    await form.getByTestId('product-image-input').setInputFiles([
      { name: 'mam-1.png', mimeType: 'image/png', buffer: PNG },
      { name: 'mam-2.png', mimeType: 'image/png', buffer: PNG },
    ]);
    await expect(form.getByTestId('product-image-item')).toHaveCount(2);
    await expect(form.getByTestId('product-image-item').first()).toContainText('Ảnh chính');
    await page.getByTestId('save-product').click();

    await expect(page.getByTestId('product-name')).toHaveText(name);
    const gallery = page.getByTestId('product-gallery').locator('img');
    await expect(gallery).toHaveCount(2);
    await expect.poll(() => gallery.evaluateAll((els) => els.every((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))).toBe(true);

    // Sửa: xoá 1 ảnh
    await page.getByTestId('edit-product').click();
    await page.locator('#product-form').getByLabel('Xoá ảnh 2').click();
    await page.getByTestId('save-product').click();
    await expect(page.getByTestId('product-gallery').locator('img')).toHaveCount(1);

    await page.goto('/danh-muc');
    await page.getByLabel('Tìm sản phẩm').fill(tag);
    const row = page.getByTestId('product-row').filter({ hasText: name });
    await expect(row.getByTestId('product-thumb')).toBeVisible();
  });
});
