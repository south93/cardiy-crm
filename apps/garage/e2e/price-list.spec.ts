import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Bảng giá cho bán hàng', () => {
  test('nhân viên bán hàng (CN1) tra bảng giá: giá BD/BP/VAT, tồn tất cả chi nhánh, DOT, xuất xứ', async ({ page, request, isMobile }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const headers = { Authorization: `Bearer ${tok}` };
    const branches = (await (await request.get(`${api}/api/branches`, { headers })).json()) as { id: string; code: string }[];
    const cn2 = branches.find((b) => b.code === 'CN2')!.id;
    const cats = (await (await request.get(`${api}/api/product-categories`, { headers })).json()) as { children: { id: string; name: string }[] }[];
    const tireCat = cats.flatMap((c) => c.children).find((c) => c.name === 'Lốp du lịch')!.id;
    const t = (Date.now().toString(36) + Math.random().toString(36).slice(2, 5)).toUpperCase();
    const name = `Lốp Bảng Giá UI ${t} 175/65R14 - Thái Lan`;
    const p = (await (await request.post(`${api}/api/products`, { headers, data: { name, kind: 'PHU_TUNG', salePrice: 990_000, salePriceBd: 950_000, vatPrice: 1_100_000, categoryId: tireCat } })).json()) as { id: string; code: string };
    expect((await request.post(`${api}/api/stock-documents`, { headers, data: { type: 'NHAP', branchId: cn2, lines: [{ productId: p.id, quantity: 3, unitCost: 700_000, mfg: '3125' }] } })).status()).toBe(201);

    await loginUI(page, PHONES.sales);
    await page.goto('/bang-gia');
    await expect(page.getByTestId('page-title')).toHaveText('Bảng giá');
    await page.getByLabel('Tìm trong bảng giá').fill(t);
    const row = page.getByTestId('price-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('990.000');
    await expect(row).toContainText('Thái Lan');
    await expect(row.getByTestId('price-total')).toHaveText('3');
    await expect(row.getByTestId('price-lots')).toContainText('DOT 3125 (3)');
    if (isMobile) {
      // Điện thoại: dòng gọn, chạm để xem giá BD / VAT
      await row.click();
      await expect(row.getByTestId('price-detail')).toContainText('950.000');
      await expect(row.getByTestId('price-detail')).toContainText('1.100.000');
      await expect(row.getByTestId('price-detail')).not.toContainText('Giá vốn');
    } else {
      await expect(row).toContainText('950.000');
      await expect(row).toContainText('1.100.000');
      // Bán hàng không thấy giá vốn
      await expect(page.getByTestId('price-table').getByRole('columnheader', { name: 'Giá vốn' })).toHaveCount(0);
    }

    // Giỏ báo giá: + → thanh giỏ → tăng số lượng, đổi giá BD → tạo đơn
    await row.getByTestId('cart-add').click();
    await row.getByRole('button', { name: `Thêm 1 ${name}` }).click();
    await expect(row.getByTestId('cart-qty')).toHaveText('2');
    await expect(page.getByTestId('cart-total')).toHaveText(/1\.980\.000/);
    await page.getByTestId('cart-bar').click();
    const panel = page.getByTestId('cart-panel');
    await expect(panel.getByTestId('cart-item')).toHaveCount(1);
    await panel.getByLabel('Loại giá báo').selectOption('BD');
    await expect(panel).toContainText('1.900.000');
    await panel.getByTestId('cart-order').click();
    await expect(page).toHaveURL(/\/ban-hang/);
    await expect(page.getByTestId('from-cart')).toContainText('1 sản phẩm');
    await expect(page.getByLabel(/Tên hạng mục dòng/).last()).toHaveValue(name);
    await expect(page.getByLabel(/Đơn giá dòng/).last()).toHaveValue('950.000');
    await expect(page.getByLabel(/Số lượng dòng/).last()).toHaveValue('2');
  });
});
