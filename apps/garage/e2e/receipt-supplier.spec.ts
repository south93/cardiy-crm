import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Nhập hàng có nhà cung cấp → công nợ NCC', () => {
  test.skip(({ isMobile }) => isMobile, 'làm trên máy tính');

  test('quản lý chi nhánh chọn được NCC trên phiếu nhập; thủ kho nhập file có chọn NCC → vào công nợ', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const auth = async (phone: string) => ({ Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone, password: 'Cardiy2026' } })).json()).accessToken}` });
    const own = await auth(PHONES.owner);
    const tag = `NS${Date.now().toString().slice(-6)}`;
    const sup = await (await request.post(`${api}/api/suppliers`, { headers: own, data: { name: `NCC File ${tag}` } })).json();
    await request.post(`${api}/api/products`, { headers: own, data: { name: `Ruột nhập file ${tag}`, code: `${tag}-R`, kind: 'PHU_TUNG', unit: 'cái', salePrice: 120_000, costPrice: 80_000 } });

    // Quản lý chi nhánh: ô Nhà cung cấp có danh sách
    await loginUI(page, PHONES.managerCn1);
    await page.goto('/ton-kho/phieu/moi?loai=NHAP');
    await expect(page.getByTestId('receipt-supplier').locator('option', { hasText: `NCC File ${tag}` })).toHaveCount(1);

    // Thủ kho: nhập file + chọn NCC
    await loginUI(page, PHONES.storekeeper);
    await page.goto('/ton-kho/nhap');
    await page.locator('input[type=file]').setInputFiles({ name: 'ton.csv', mimeType: 'text/csv', buffer: Buffer.from(`Mã hàng,Số lượng\n${tag}-R,5\n`, 'utf8') });
    const box = page.getByTestId('stock-import-supplier');
    await box.getByLabel('Nhà cung cấp').selectOption({ label: `NCC File ${tag}` });
    await box.getByLabel('Số hoá đơn NCC').fill('HD-FILE-1');
    await expect(box).toContainText('cộng vào công nợ nhà cung cấp');
    await page.getByTestId('stock-import-commit').click();
    await expect(page.getByText(/PN\d{6}/).first()).toBeVisible();

    const lines = await (await request.get(`${api}/api/finance/payables/${sup.id}/lines`, { headers: own })).json();
    expect(lines.rows).toHaveLength(1);
    expect(lines.rows[0]).toMatchObject({ refNo: 'HD-FILE-1', qty: 5, unitPrice: 80_000, amount: 400_000 });
  });
});
