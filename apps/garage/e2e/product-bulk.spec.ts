import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Danh mục: chuẩn hoá tên, xoá nhanh / hàng loạt', () => {
  test.skip(({ isMobile }) => isMobile, 'quản lý danh mục trên máy tính');

  test('chuẩn hoá tên một sản phẩm; chọn 2 sản phẩm → xoá hàng loạt; xoá nhanh 1 sản phẩm', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const headers = { Authorization: `Bearer ${tok}` };
    const t = `Z${Date.now()}`;
    const mk = async (name: string) => (await (await request.post(`${api}/api/products`, { headers, data: { name, kind: 'PHU_TUNG', salePrice: 1000 } })).json()) as { id: string; code: string };
    const a = await mk(`BÌNH ẮC QUY GS ${t}`);
    await mk(`Xoá hàng loạt 1 ${t}`);
    await mk(`Xoá hàng loạt 2 ${t}`);
    await mk(`Xoá nhanh ${t}`);

    await loginUI(page, PHONES.owner);
    await page.goto('/danh-muc');
    await page.getByTestId('open-normalize').click();
    const dlg = page.getByTestId('normalize-dialog');
    await expect(dlg.getByLabel(`Tên mới ${a.code}`)).toHaveValue(`Bình ắc quy GS ${t}`);
    await dlg.getByRole('button', { name: 'Bỏ chọn tất cả' }).click();
    await dlg.getByLabel(`Đổi tên ${a.code}`).check();
    await page.getByTestId('apply-normalize').click();
    await expect(page.getByTestId('catalog-notice')).toHaveText('Đã chuẩn hoá tên 1 sản phẩm.');

    await page.getByLabel('Tìm sản phẩm').fill(t);
    await expect(page.getByTestId('product-row')).toHaveCount(4);
    await expect(page.getByTestId('product-table')).toContainText(`Bình ắc quy GS ${t}`);
    page.on('dialog', (d) => void d.accept());
    await page.getByLabel(`Chọn Xoá hàng loạt 1 ${t}`).check();
    await page.getByLabel(`Chọn Xoá hàng loạt 2 ${t}`).check();
    await expect(page.getByTestId('bulk-bar')).toContainText('Đã chọn 2');
    await page.getByTestId('bulk-delete').click();
    await expect(page.getByTestId('catalog-notice')).toHaveText('Đã xoá 2 sản phẩm.');
    await expect(page.getByTestId('product-row')).toHaveCount(2);
    await page.getByRole('button', { name: `Xoá Xoá nhanh ${t}` }).click();
    await expect(page.getByTestId('product-row')).toHaveCount(1);
  });
});
