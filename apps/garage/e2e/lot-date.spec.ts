import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Lô date & nhập tồn kho từ file', () => {
  test.skip(({ isMobile }) => isMobile, 'quản lý kho làm trên máy tính');

  test('phiếu nhập lốp: 2 lô theo mã DOT → tab Theo lô hiện lô date; nhập tồn kho từ file CSV', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const headers = { Authorization: `Bearer ${tok}` };
    const cats = (await (await request.get(`${api}/api/product-categories`, { headers })).json()) as { children: { id: string; name: string }[] }[];
    const tireCat = cats.flatMap((c) => c.children).find((c) => c.name === 'Lốp du lịch')!.id;
    const t = (Date.now().toString(36) + Math.random().toString(36).slice(2, 5)).toUpperCase();
    const tire = `Lốp DOT E2E ${t}`;
    const oil = `Dầu nhập file E2E ${t}`;
    const mk = async (name: string, categoryId?: string) =>
      (await (await request.post(`${api}/api/products`, { headers, data: { name, kind: 'PHU_TUNG', salePrice: 100_000, categoryId } })).json()) as { id: string; code: string };
    const tp = await mk(tire, tireCat);
    const op = await mk(oil);

    await loginUI(page, PHONES.owner);
    await page.goto('/ton-kho');
    await page.getByTestId('new-receipt').click();
    await page.getByLabel('Thêm hàng vào phiếu').fill(tp.code);
    await page.getByTestId('product-results').getByText(tire).click();
    await expect(page.getByLabel(`Lô date ${tire}`)).toHaveAttribute('placeholder', /DOT/);
    await page.getByLabel(`Số lượng ${tire}`).fill('4');
    await page.getByLabel(`Lô date ${tire}`).fill('2625');
    await page.getByRole('button', { name: `Thêm lô khác ${tire}` }).click();
    await page.getByLabel(`Số lượng ${tire} (lô 2)`).fill('2');
    await page.getByLabel(`Lô date ${tire} (lô 2)`).fill('4824');
    await page.getByTestId('save-doc').click();
    await expect(page.getByTestId('doc-code')).toHaveText(/^PN\d{6}$/);

    await page.goto('/ton-kho?tab=lo');
    await page.getByLabel('Tìm lô hàng').fill(tp.code);
    const rows = page.getByTestId('lot-row');
    await expect(rows).toHaveCount(2);
    // Lô date cũ trước
    await expect(rows.nth(0)).toContainText('DOT 4824');
    await expect(rows.nth(1)).toContainText('DOT 2625');

    // Nhập tồn kho từ file
    await page.goto('/ton-kho');
    await page.getByTestId('stock-import-link').click();
    const csv = ['Mã hàng,Tên hàng,Số lượng,Giá vốn,Số lô,Lô date', `${op.code},,10,320000,L-${t},15/06/2025`, `,${tire},1,1200000,,3925`, `KHONG-${t},,1,,,`].join('\r\n');
    await page.getByTestId('stock-import-file').setInputFiles({ name: 'ton-kho.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + csv, 'utf8') });
    await expect(page.getByTestId('stock-import-summary')).toContainText('Dòng nhập được');
    await expect(page.getByTestId('stock-import-lines')).toContainText(oil);
    await expect(page.getByTestId('stock-import-issues')).toContainText(`KHONG-${t}`);
    await page.getByTestId('stock-import-commit').click();
    await expect(page.getByTestId('stock-import-result')).toContainText('Đã tạo 1 phiếu nhập kho');

    await page.goto('/ton-kho?tab=lo');
    await page.getByLabel('Tìm lô hàng').fill(op.code);
    await expect(page.getByTestId('lot-row')).toHaveCount(1);
    await expect(page.getByTestId('lot-row')).toContainText(`L-${t}`);
    await expect(page.getByTestId('lot-row')).toContainText('15/06/2025');
  });
});
