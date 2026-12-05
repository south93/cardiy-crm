import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Giá vốn chỉ quản lý thấy / sửa', () => {
  test.skip(({ isMobile }) => isMobile, 'quản lý kho trên máy tính');

  test('quản lý chi nhánh: sửa giá vốn ở chi tiết sản phẩm, lập phiếu nhập có giá nhập', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const t = `Q${Date.now()}`;
    const p = (await (await request.post(`${api}/api/products`, { headers: { Authorization: `Bearer ${tok}` }, data: { name: `Lọc gió ${t}`, kind: 'PHU_TUNG', salePrice: 150_000, costPrice: 90_000 } })).json()) as { id: string; code: string };

    await loginUI(page, PHONES.managerCn1);
    await page.goto(`/danh-muc/${p.id}`);
    await expect(page.getByTestId('product-cost')).toContainText('90.000');
    page.once('dialog', (d) => void d.accept('95000'));
    await page.getByTestId('edit-cost').click();
    await expect(page.getByTestId('product-cost')).toContainText('95.000');

    await page.goto('/ton-kho');
    await page.getByTestId('new-receipt').click();
    await page.getByLabel('Thêm hàng vào phiếu').fill(p.code);
    await page.getByTestId('product-results').getByText(`Lọc gió ${t}`).click();
    await page.getByLabel(`Số lượng Lọc gió ${t}`).fill('2');
    await page.getByLabel(`Giá nhập Lọc gió ${t}`).fill('100000');
    await expect(page.getByTestId('doc-total')).toHaveText('200.000 đ');
    await page.getByTestId('save-doc').click();
    await expect(page.getByTestId('doc-code')).toHaveText(/^PN\d{6}$/);
  });
});
