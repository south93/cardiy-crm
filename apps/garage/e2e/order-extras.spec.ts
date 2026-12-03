import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

test.describe('Thu cọc, dư nợ cũ, dòng thêm dưới tổng', () => {
  test.skip(({ isMobile }) => isMobile, 'luồng in phiếu kiểm trên máy tính');

  test('tiếp nhận: thêm phí cứu hộ, thu cọc → chi tiết đơn & phiếu dịch vụ có Đã cọc, TỔNG THANH TOÁN', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const c = (await (await request.post(`${api}/api/customers`, { headers: { Authorization: `Bearer ${tok}` }, data: { name: 'Khách cọc UI', phone: randomPhone(), vehicle: { plate: randomPlate() } } })).json()) as { id: string };

    await loginUI(page, PHONES.sales);
    await page.goto(`/ban-hang?customerId=${c.id}`);
    await page.getByLabel('Tên hạng mục dòng 1').fill('Thay lốp');
    await page.getByLabel('Đơn giá dòng 1').fill('6000000');
    await page.getByTestId('add-adjustment').click();
    await page.getByLabel('Tên dòng thêm 1').fill('Phí cứu hộ');
    await page.getByLabel('Số tiền dòng thêm 1').fill('300000');
    await page.getByTestId('add-adjustment').click();
    await page.getByLabel('Tên dòng thêm 2').fill('Giảm thêm');
    await page.getByLabel('Số tiền dòng thêm 2').fill('-265000');
    await expect(page.getByTestId('draft-total')).toHaveText('6.035.000 đ');
    // Ô tên dòng thêm đủ rộng để gõ (không bị ô số tiền ép)
    expect((await page.getByLabel('Tên dòng thêm 1').boundingBox())!.width).toBeGreaterThan(120);
    await expect(page.getByTestId('old-debt')).toHaveText('0 đ');
    await page.getByLabel('Hình thức cọc').selectOption({ label: 'Chuyển khoản' });
    await page.getByLabel('Tiền cọc').fill('1000000');
    await expect(page.getByTestId('grand-total')).toHaveText('5.035.000 đ');
    await page.getByTestId('create-order').click();

    await expect(page.getByTestId('order-total')).toHaveText('6.035.000 đ');
    await expect(page.getByTestId('order-adjustment')).toHaveCount(2);
    await expect(page.getByTestId('order-adjustment').first()).toContainText('Phí cứu hộ');
    await expect(page.getByTestId('due')).toHaveText('5.035.000 đ');

    const id = new URL(page.url()).pathname.split('/').pop()!;
    await page.goto(`/in/bao-gia/${id}`);
    await expect(page.getByTestId('print-adjustment')).toHaveCount(2);
    await expect(page.getByTestId('print-deposit')).toHaveText('1.000.000');
    await expect(page.getByTestId('print-old-debt')).toHaveText('0');
    await expect(page.getByTestId('print-grand-total')).toHaveText('5.035.000');
    await expect(page.getByTestId('print-customer-due')).toHaveText('5.035.000');
    // Đơn không có bảo hiểm: không in 2 dòng tách phần bảo hiểm / phần khách
    await expect(page.getByTestId('print-customer-pays')).toHaveCount(0);
  });
});
