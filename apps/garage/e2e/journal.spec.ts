import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { loginUI, PHONES } from './helpers';

test.describe('Sổ nhập liệu & mã nhóm hàng & CVDV', () => {
  test.skip(({ isMobile }) => isMobile, 'làm trên máy tính');
  test.use({ timezoneId: 'Asia/Ho_Chi_Minh' });

  test('chủ garage: đặt mã viết tắt cho nhóm hàng; Tạo đơn chọn được CVDV / Sale; Đơn hoàn thành xuất sổ nhập liệu', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tag = `J${Date.now().toString().slice(-6)}`;
    const own = { Authorization: `Bearer ${(await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken}` };
    const cat = await (await request.post(`${api}/api/product-categories`, { headers: own, data: { name: `Phụ tùng bảo dưỡng ${tag}` } })).json();

    await loginUI(page, PHONES.owner);
    await page.goto('/danh-muc');
    await page.getByTestId('category-tree').getByRole('button', { name: new RegExp(`Phụ tùng bảo dưỡng ${tag}`) }).click();
    await page.getByTestId('edit-category').click();
    await page.getByLabel('Mã viết tắt').fill(`pt${tag}`);
    await page.getByRole('button', { name: 'Lưu' }).click();
    await expect(page.getByTestId('category-tree')).toContainText(`PT${tag}`);
    const cats = (await (await request.get(`${api}/api/product-categories`, { headers: own })).json()) as { id: string; code: string | null }[];
    expect(cats.find((c) => c.id === cat.id)?.code).toBe(`PT${tag}`);

    await page.goto('/ban-hang');
    const adv = page.getByTestId('advisor-select');
    await expect(adv).toBeVisible();
    await expect(adv.locator('option')).not.toHaveCount(1);
    await expect(page.getByLabel('Kỹ thuật viên')).toBeVisible();

    await page.goto('/don-hoan-thanh');
    await page.getByTestId('order-date-range').getByLabel('Khoảng thời gian').selectOption('month');
    const dl = page.waitForEvent('download');
    await page.getByTestId('export-journal').click();
    const file = await dl;
    expect(file.suggestedFilename()).toMatch(/^so-nhap-lieu.*\.xlsx$/);
    const xml = readFileSync((await file.path())!).toString('utf8');
    for (const h of ['SỐ PHIẾU', 'BIỂN SỐ XE', 'NHÓM HÀNG', 'MÃ HÀNG HOÁ', 'CVDV - SALE', 'KỸ THUẬT VIÊN', 'THU TIỀN MẶT', 'CHI TIỀN MẶT', 'TỒN QUỸ NGÂN HÀNG', 'SỔ NHẬP LIỆU XUẤT']) expect(xml).toContain(h);
  });
});
