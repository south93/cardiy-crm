import { expect, test } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { loginUI, PHONES, randomPhone } from './helpers';

/** Dịch vụ tra cứu MST giả (dạng VietQR) ở cổng 4591 — API khi chạy test trỏ TAX_LOOKUP_URL vào đây */
let fake: Server | null = null;

test.describe('Khách hàng: Facebook & thông tin xuất hoá đơn', () => {
  test.skip(({ isMobile }) => isMobile, 'làm trên máy tính');
  test.beforeAll(async () => {
    if (test.info().project.name !== 'desktop') return;
    fake = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url?.endsWith('/0100109106') ? { code: '00', data: { name: 'CÔNG TY TNHH MẪU VIỆT NAM', address: '1 Đường Mẫu, Hà Nội' } } : { code: '52', data: null }));
    });
    await new Promise<void>((r) => fake!.listen(4591, '127.0.0.1', () => r()));
  });
  test.afterAll(() => fake?.close());

  test('sửa khách: thêm Facebook, tra cứu MST điền tên + địa chỉ công ty, lưu thông tin hoá đơn', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const h = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.sales, password: 'Cardiy2026' } })).json()).accessToken}` };
    const c = await (await request.post(`${api}/api/customers`, { headers: h, data: { name: 'Khách Hoá Đơn', phone: randomPhone() } })).json();

    await loginUI(page, PHONES.sales);
    await page.goto(`/khach-hang/${c.id}`);
    await page.getByRole('button', { name: 'Sửa khách hàng' }).click();
    await page.getByLabel('Facebook').fill('facebook.com/khachhoadon');
    const inv = page.getByTestId('invoice-fields');
    await inv.getByRole('button', { name: 'Thông tin xuất hoá đơn' }).click();
    await inv.getByLabel('Doanh nghiệp').check();
    await inv.getByLabel('Mã số thuế').fill('0100109106');
    await inv.getByTestId('tax-lookup').click();
    await expect(inv.getByLabel('Tên công ty')).toHaveValue('CÔNG TY TNHH MẪU VIỆT NAM');
    await expect(inv.getByLabel('Địa chỉ')).toHaveValue('1 Đường Mẫu, Hà Nội');
    await inv.getByLabel('Tỉnh/Thành phố').fill('Hà Nội');
    await inv.getByLabel('Tên người mua').fill('Anh Mua');
    await inv.getByLabel('Ngân hàng', { exact: true }).selectOption('VCB');
    await inv.getByLabel('Số tài khoản ngân hàng').fill('0071000012345');
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click();

    await page.getByRole('tab', { name: 'Thông tin' }).click();
    await expect(page.getByText('facebook.com/khachhoadon')).toBeVisible();
    const info = page.getByTestId('invoice-info');
    await expect(info).toContainText('Doanh nghiệp');
    await expect(info).toContainText('CÔNG TY TNHH MẪU VIỆT NAM');
    await expect(info).toContainText('Vietcombank · 0071000012345');
    await expect(page.getByText('0100109106').first()).toBeVisible();
  });
});
