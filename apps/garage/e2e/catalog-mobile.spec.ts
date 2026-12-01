import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Danh mục sản phẩm trên điện thoại', () => {
  test.skip(({ isMobile }) => !isMobile, 'bố cục riêng cho điện thoại');

  test('danh mục thu gọn mặc định, bấm để mở; chọn chi nhánh ngay trên trang; chi tiết sản phẩm mỗi phần một hàng', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const pname = `SP mobile ${Date.now().toString(36)}`;
    expect((await request.post(`${api}/api/products`, { headers: { Authorization: `Bearer ${tok}` }, data: { name: pname, kind: 'PHU_TUNG', salePrice: 120_000 } })).status()).toBe(201);
    await loginUI(page, PHONES.owner);
    await page.goto('/danh-muc');
    const tree = page.getByTestId('category-tree');
    const toggle = page.getByTestId('toggle-categories');
    await expect(toggle).toContainText('Danh mục: Tất cả');
    await expect(tree).toBeHidden();
    await toggle.click();
    await expect(tree).toBeVisible();
    await tree.getByRole('button', { name: /Phuộc & giảm xóc/ }).click();
    await expect(tree).toBeHidden();
    await expect(toggle).toContainText('Danh mục: Phuộc & giảm xóc');

    // Chọn chi nhánh (thanh trên cùng điện thoại không có ô chi nhánh)
    const branch = page.getByTestId('catalog-branch');
    await expect(branch).toBeVisible();
    const cn2 = await branch.locator('option').nth(1).getAttribute('value');
    await branch.selectOption(cn2!);
    await expect(branch).toHaveValue(cn2!);

    // Chi tiết: tên, giá, nút Sửa xếp dọc
    await toggle.click();
    await page.getByTestId('category-tree').getByRole('button', { name: /^Tất cả/ }).click();
    await page.getByLabel('Tìm sản phẩm').fill(pname);
    await page.getByTestId('product-row').filter({ hasText: pname }).click();
    const name = await page.getByTestId('product-name').boundingBox();
    const price = await page.getByTestId('product-price').boundingBox();
    const edit = await page.getByTestId('edit-product').boundingBox();
    expect(price!.y).toBeGreaterThan(name!.y + name!.height);
    expect(edit!.y).toBeGreaterThan(price!.y + price!.height);
  });
});
