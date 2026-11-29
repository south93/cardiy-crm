import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

test.describe('Quản lý lô & KTV theo dòng', () => {
  test.skip(({ isMobile }) => isMobile, 'quản lý kho làm trên máy tính');

  test('sản phẩm quản lý theo lô: nhập hàng ghi số lô → chi tiết hiện lô; đơn hàng chọn KTV từng dòng', async ({ page }) => {
    const t = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
    const name = `Dầu lô E2E ${t}`;
    await loginUI(page, PHONES.storekeeper);
    await page.goto('/danh-muc');
    await page.getByTestId('add-product').click();
    const form = page.locator('#product-form');
    await form.getByLabel('Tên sản phẩm / dịch vụ').fill(name);
    await form.getByLabel('Đơn vị tính').fill('can');
    await form.getByLabel('Giá bán').fill('500000');
    await form.getByLabel('Giá vốn').fill('300000');
    await form.getByTestId('track-lots').check();
    await page.getByTestId('save-product').click();
    await expect(page.getByTestId('product-name')).toHaveText(name);
    await expect(page.getByTestId('product-detail')).toContainText('Quản lý theo lô');
    await expect(page.getByTestId('lot-list')).toContainText('Chưa có lô nào còn hàng');

    await page.goto('/ton-kho');
    await page.getByTestId('new-receipt').click();
    await page.getByLabel('Thêm hàng vào phiếu').fill(t);
    await page.getByTestId('product-results').getByText(name).click();
    await page.getByLabel(`Số lượng ${name}`).fill('6');
    await page.getByLabel(`Giá nhập ${name}`).fill('280000');
    await page.getByLabel(`Số lô ${name}`).fill(`LO-${t}`);
    await page.getByTestId('save-doc').click();
    await expect(page.getByTestId('doc-code')).toHaveText(/^PN\d{6}$/);

    await page.goto('/danh-muc');
    await page.getByLabel('Tìm sản phẩm').fill(t);
    await page.getByText(name).click();
    await expect(page.getByTestId('lot-list')).toContainText(`LO-${t}`);
    await expect(page.getByTestId('lot-list')).toContainText('6/6');

    // Đơn hàng: chọn KTV cho từng hạng mục
    await page.context().clearCookies();
    await loginUI(page, PHONES.owner);
    await page.goto('/ban-hang');
    await page.getByRole('button', { name: 'Khách mới' }).click();
    const cf = page.locator('#customer-form');
    await cf.getByLabel('Họ tên / cách gọi').fill(`Khách Lô ${t}`);
    await cf.getByLabel('Số điện thoại', { exact: true }).fill(randomPhone());
    await cf.getByLabel('Biển số').fill(randomPlate());
    await cf.getByRole('button', { name: 'Thêm khách và chọn' }).click();
    await expect(page.getByTestId('picked-customer')).toContainText(`Khách Lô ${t}`);
    await page.getByLabel('Thêm từ danh mục').fill(t);
    await page.getByTestId('product-results').getByText(name).click();
    await page.getByTestId('create-order').click();
    await expect(page.getByTestId('order-total')).toHaveText('500.000 đ');

    await page.getByTestId('edit-items').click();
    const ktv = page.getByLabel('KTV dòng 1');
    await expect(ktv.locator('option')).not.toHaveCount(1);
    const label = (await ktv.locator('option').nth(1).innerText()).trim();
    await ktv.selectOption({ index: 1 });
    await page.getByTestId('save-items').click();
    await expect(page.getByTestId('item-tech')).toContainText(label);
  });
});
