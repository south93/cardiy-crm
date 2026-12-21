import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Xoá nhóm sản phẩm', () => {
  test.skip(({ isMobile }) => isMobile, 'làm trên máy tính');

  test('chủ garage xoá nhóm còn sản phẩm: chọn nhóm nhận, sản phẩm chuyển sang, nhóm biến mất', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tag = `X${Date.now().toString().slice(-6)}`;
    const own = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken}` };
    const from = await (await request.post(`${api}/api/product-categories`, { headers: own, data: { name: `Nhóm thừa ${tag}` } })).json();
    await request.post(`${api}/api/product-categories`, { headers: own, data: { name: `Nhóm giữ ${tag}` } });
    await request.post(`${api}/api/products`, { headers: own, data: { name: `Hàng ${tag}`, kind: 'PHU_TUNG', unit: 'cái', salePrice: 50000, categoryId: from.id } });

    await loginUI(page, PHONES.owner);
    await page.goto('/danh-muc');
    const tree = page.getByTestId('category-tree');
    await tree.getByRole('button', { name: new RegExp(`Nhóm thừa ${tag}`) }).click();
    await page.getByTestId('delete-category').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('1 sản phẩm');
    const confirm = dialog.getByRole('button', { name: 'Xoá nhóm' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Chuyển sản phẩm sang nhóm').selectOption({ label: `Nhóm giữ ${tag}` });
    await confirm.click();
    await expect(page.getByText(`Đã xoá nhóm "Nhóm thừa ${tag}", chuyển 1 sản phẩm sang "Nhóm giữ ${tag}".`)).toBeVisible();
    await expect(tree).not.toContainText(`Nhóm thừa ${tag}`);
    await expect(tree.getByRole('button', { name: new RegExp(`Nhóm giữ ${tag}`) })).toContainText('1');
  });
});
