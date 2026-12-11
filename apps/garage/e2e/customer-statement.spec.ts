import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { loginUI, PHONES, randomPhone } from './helpers';

test.describe('Sao kê công nợ khách hàng', () => {
  test('bán hàng: hồ sơ khách → tab Sao kê gộp mọi đơn theo dòng hàng, dư nợ luỹ kế, xuất đề nghị thanh toán', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const h = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.sales, password: 'Cardiy2026' } })).json()).accessToken}` };
    const cn1 = (await (await request.get(`${api}/api/branches`, { headers: h })).json()).find((b: { code: string }) => b.code === 'CN1');
    const c = await (await request.post(`${api}/api/customers`, { headers: h, data: { name: 'Khách Sao Kê', phone: randomPhone() } })).json();
    const order = async (items: { kind: string; name: string; quantity: number; unitPrice: number }[]) => {
      const o = await (await request.post(`${api}/api/orders`, { headers: h, data: { branchId: cn1.id, customerId: c.id, items } })).json();
      for (const to of ['DANG_SUA', 'HOAN_THANH']) await request.post(`${api}/api/orders/${o.id}/status`, { headers: h, data: { to } });
      await request.post(`${api}/api/orders/${o.id}/status`, { headers: h, data: { to: 'DA_GIAO', allowDebt: true } });
      return o;
    };
    await order([
      { kind: 'PHU_TUNG', name: 'Vỏ cũ', quantity: 3, unitPrice: 20_000 },
      { kind: 'PHU_TUNG', name: 'Lốp Maxxis 650R16', quantity: 2, unitPrice: 2_049_000 },
    ]);
    const o2 = await order([{ kind: 'DICH_VU', name: 'Cân mâm bấm chì', quantity: 2, unitPrice: 100_000 }]);
    await request.post(`${api}/api/orders/${o2.id}/payments`, { headers: h, data: { amount: 150_000, method: 'CHUYEN_KHOAN' } });

    await loginUI(page, PHONES.sales);
    await page.goto(`/khach-hang/${c.id}`);
    await page.getByRole('tab', { name: 'Sao kê công nợ' }).click();
    const st = page.getByTestId('customer-statement');
    await expect(st.getByTestId('statement-row')).toHaveCount(4);
    await expect(st.getByTestId('statement-row').nth(1)).toContainText('Lốp Maxxis 650R16');
    await expect(st.getByTestId('statement-row').nth(1)).toContainText('4.098.000');
    // Dòng thanh toán: số tiền ở cột Đã thanh toán, dư nợ = thành tiền − đã thanh toán
    await expect(st.getByTestId('statement-row').nth(3).locator('[data-label="Đã thanh toán"]')).toHaveText('150.000 đ');
    await expect(st.getByTestId('statement-row').nth(3).locator('[data-label="Thành tiền"]')).toHaveText('');
    await expect(st.getByTestId('statement-row').nth(3).locator('[data-label="Dư nợ"]')).toHaveText('4.208.000 đ');
    await expect(st.getByTestId('statement-closing')).toContainText('4.208.000');
    await expect(st.getByTestId('statement-summary')).toContainText('2 đơn');

    const dl = page.waitForEvent('download');
    await st.getByTestId('export-statement').click();
    const file = await dl;
    expect(file.suggestedFilename()).toMatch(/^de-nghi-thanh-toan-.*\.xlsx$/);
    const xml = readFileSync((await file.path())!).toString('utf8');
    expect(xml).toContain('ĐÃ THANH TOÁN');

    await st.getByLabel('Khoảng thời gian').selectOption('lastMonth');
    await expect(st.getByTestId('statement-row')).toHaveCount(0);
    await expect(st.getByTestId('statement-closing')).toContainText('0');
  });
});
