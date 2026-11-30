import { expect, test } from '@playwright/test';
import { loginUI, PHONES, randomPhone } from './helpers';

test.describe('Nhân viên nghỉ việc', () => {
  test.skip(({ isMobile }) => isMobile, 'quản lý nhân viên làm trên máy tính');

  test('chủ garage cho nhân viên nghỉ việc, chuyển việc cho người khác; xem danh sách đã nghỉ; cho đi làm lại', async ({ page, request }) => {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    const tok = (await (await request.post(`${api}/api/auth/login`, { data: { phone: PHONES.owner, password: 'Cardiy2026' } })).json()).accessToken as string;
    const headers = { Authorization: `Bearer ${tok}` };
    const roles = (await (await request.get(`${api}/api/roles`, { headers })).json()) as { id: string; code: string }[];
    const ktv = roles.find((r) => r.code === 'KTV')!.id;
    const tag = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
    const leaver = `KTV Nghỉ ${tag}`;
    const receiver = `KTV Nhận ${tag}`;
    for (const fullName of [leaver, receiver]) {
      expect((await request.post(`${api}/api/staff`, { headers, data: { fullName, phone: randomPhone(), roles: [{ roleId: ktv, branchId: null }] } })).status()).toBe(201);
    }

    await loginUI(page, PHONES.owner);
    await page.goto('/nhan-vien');
    await page.getByLabel('Tìm nhân viên').fill(tag);
    await page.getByRole('button', { name: `Cho ${leaver} nghỉ việc` }).click();
    const dlg = page.getByTestId('depart-dialog');
    await expect(dlg.getByTestId('depart-workload')).toBeVisible();
    await dlg.getByTestId('depart-transfer').selectOption({ label: `${receiver} · Kỹ thuật viên` });
    await dlg.getByTestId('confirm-depart').click();
    await expect(page.getByText(`${leaver} đã nghỉ việc`)).toBeVisible();
    // Ẩn khỏi danh sách đang làm
    await expect(page.getByText(leaver, { exact: true })).toHaveCount(0);

    await page.getByTestId('toggle-departed').click();
    await expect(page.getByText(leaver, { exact: true })).toBeVisible();
    await expect(page.getByText(`việc chuyển cho ${receiver}`)).toBeVisible();

    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: `Cho ${leaver} đi làm lại` }).click();
    await expect(page.getByText(`${leaver} đã đi làm lại`)).toBeVisible();
  });
});
