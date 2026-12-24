import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test('xoá nhà cung cấp: lọc chưa có giao dịch, chọn tất cả rồi xoá; NCC còn nợ không chọn được', async ({ page, request }) => {
  const api = process.env.API_URL ?? 'http://localhost:4000';
  const tag = `D${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 90 + 10)}`;
  const own = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken}` };
  for (const data of [{ name: `NCC Trống A ${tag}` }, { name: `NCC Trống B ${tag}` }, { name: `NCC Còn Nợ ${tag}`, openingPayable: 900_000 }]) await request.post(`${api}/api/suppliers`, { headers: own, data });
  page.on('dialog', (d) => void d.accept());

  await loginUI(page, PHONES.owner);
  await page.goto('/nha-cung-cap');
  await page.getByLabel('Tìm nhà cung cấp').fill(tag);
  const rows = page.getByTestId('supplier-row');
  await expect(rows).toHaveCount(3);
  await expect(page.getByLabel(`Chọn NCC Còn Nợ ${tag}`)).toBeDisabled();
  await expect(page.getByLabel(`Xoá NCC Còn Nợ ${tag}`)).toHaveCount(0);

  await page.getByLabel('Lọc nhà cung cấp').selectOption('chua-gd');
  await expect(rows).toHaveCount(2);
  await page.getByTestId('supplier-select-all').check();
  await expect(page.getByTestId('supplier-bulk-bar')).toContainText('Đã chọn 2');
  await page.getByTestId('supplier-bulk-delete').click();
  await expect(page.getByTestId('supplier-notice')).toHaveText('Đã xoá 2 nhà cung cấp.');
  await page.getByLabel('Lọc nhà cung cấp').selectOption('');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`NCC Còn Nợ ${tag}`);
});
