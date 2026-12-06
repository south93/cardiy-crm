import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

test.describe('Nhập dòng hàng vào đơn từ Excel', () => {
  test('bán hàng: Tạo đơn → Nhập từ Excel → xem trước khớp danh mục → thêm vào hạng mục', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tag = `WL${Date.now().toString().slice(-6)}`;
    const own = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken}` };
    await request.post(`${api}/api/products`, { headers: own, data: { name: `Lốp Bridgestone 165/65R14 ${tag}`, code: `${tag}-BS`, kind: 'PHU_TUNG', unit: 'Cái', salePrice: 1_050_000 } });

    await loginUI(page, PHONES.sales);
    await page.goto('/ban-hang');
    const csv = `Tên sản phẩm,ĐVT,Giá bán,Số lượng,Thành tiền,Giá vốn,Số lô\nLốp Bridgestone 165/65R14 ${tag},Cái,1.050.000,"1,00",1.050.000,991.120,3126_111126\nVỏ cũ,Cái,20.000,"3,00",60.000,,\n`;
    await page.getByTestId('import-lines-input').setInputFiles({ name: 'chi-tiet-don.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    const pv = page.getByTestId('import-lines-preview');
    await expect(pv.getByTestId('import-line')).toHaveCount(2);
    await expect(pv.getByTestId('import-line').first()).toContainText('Khớp tên');
    await expect(pv.getByTestId('import-line').nth(1)).toContainText('Nhập tay');
    await expect(pv).toContainText('1.110.000');
    await pv.getByTestId('import-lines-apply').click();

    await expect(page.getByLabel('Tên hạng mục dòng 1')).toHaveValue(`Lốp Bridgestone 165/65R14 ${tag}`);
    await expect(page.getByLabel('Tên hạng mục dòng 2')).toHaveValue('Vỏ cũ');
    await expect(page.getByLabel('Số lượng dòng 2')).toHaveValue('3');
    await expect(page.getByLabel('Đơn giá dòng 1')).toHaveValue('1.050.000');
    await expect(page.getByTestId('items-editor')).toContainText('1.110.000');
  });
});
