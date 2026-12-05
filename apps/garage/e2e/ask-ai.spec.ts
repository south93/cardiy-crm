import { expect, test, type APIRequestContext } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loginUI, PHONES, randomPhone, randomPlate } from './helpers';

/**
 * Máy chủ AI giả (chuẩn Chat Completions): không tốn tiền, không cần mạng.
 * "#call <công cụ> <json>" → gọi công cụ; nhận kết quả → trả bảng markdown mã / tên; có ảnh → JSON phiếu kiểm tra.
 */
const fake = { plate: '99Z99999', server: null as Server | null, url: '' };

function startFake() {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
      const last = body.messages[body.messages.length - 1]!;
      let message: Record<string, unknown>;
      if (last.role === 'tool') {
        const data = JSON.parse(String(last.content)) as { items?: { code?: string; name?: string }[] };
        const rows = (data.items ?? []).map((i) => `| ${i.code ?? ''} | ${i.name ?? ''} |`).join('\n');
        message = { role: 'assistant', content: `Kết quả tra cứu:\n\n| Mã | Tên |\n|---|---|\n${rows}\n\n**Hết.**` };
      } else {
        const content = last.content;
        const text = typeof content === 'string' ? content : ((content as { type: string; text?: string }[]).find((c) => c.type === 'text')?.text ?? '');
        const hasImage = Array.isArray(content) && content.some((c: { type: string }) => c.type === 'image_url');
        const m = /^#call (\S+) (.*)$/s.exec(text);
        if (hasImage) {
          message = {
            role: 'assistant',
            content: JSON.stringify({
              docType: 'phieu_kiem_tra',
              customerName: 'Khách Ảnh',
              plate: fake.plate,
              odometerKm: 12345,
              tyres: { FL: { size: '205/55R16', brand: 'Michelin', tread: 6.5, pressure: 2.4, dot: '2324' } },
              safety: [{ item: 'Má phanh', level: 'CHU_Y', note: '4mm' }],
              note: 'Nên thay má phanh',
              lines: [{ group: 'Phanh', description: 'Má phanh trước', quantity: 1, unitPrice: 850, amount: 850 }],
              total: 850,
              text: 'PHIẾU KIỂM TRA XE',
            }),
          };
        } else if (m && body.tools?.length) {
          message = { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: m[1], arguments: m[2] } }] };
        } else {
          message = { role: 'assistant', content: 'OK' };
        }
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
    });
  });
  return new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      fake.server = server;
      fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
      resolve();
    }),
  );
}

const API = process.env.API_URL ?? 'http://localhost:4000';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function token(request: APIRequestContext, phone: string) {
  return (await (await request.post(`${API}/api/auth/login`, { data: { phone, password: 'Cardiy2026' } })).json()).accessToken as string;
}

// Cấu hình AI là của cả garage: chạy tuần tự, chỉ trên 1 thiết bị để các lần chạy không ghi đè nhau
test.describe.configure({ mode: 'serial' });

test.describe('Hỏi AI', () => {
  test.beforeAll(async () => {
    if (test.info().project.name === 'desktop') await startFake();
  });
  test.afterAll(async ({ request }) => {
    if (test.info().project.name !== 'desktop') return;
    const h = { Authorization: `Bearer ${await token(request, PHONES.owner)}` };
    await request.put(`${API}/api/ai-assistant/config`, {
      headers: h,
      data: { enabled: false, wireApi: 'chat_completions', baseUrl: fake.url, model: 'fake-model', maxOutputTokens: 1000, dailyLimit: 1000, userDailyLimit: 100, roleLimits: {} },
    });
    fake.server?.close();
  });
  test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Cấu hình AI dùng chung cả garage'));

  test('chủ garage cấu hình nhà cung cấp trong Cài đặt, thử kết nối, hỏi AI và nhận bảng kết quả', async ({ page, request }) => {
    const tag = `HA${Date.now().toString().slice(-7)}`;
    const h = { Authorization: `Bearer ${await token(request, PHONES.owner)}` };
    await request.post(`${API}/api/products`, { headers: h, data: { name: `Lọc nhớt ${tag}`, code: `${tag}-LN`, kind: 'PHU_TUNG', salePrice: 120000 } });

    await loginUI(page, PHONES.owner);
    await page.goto('/cai-dat?tab=tro-ly-ai');
    const s = page.getByTestId('ai-settings');
    await s.getByTestId('ai-base-url').fill(fake.url);
    await s.getByTestId('ai-model').fill('fake-model');
    await s.getByTestId('ai-api-key').fill('sk-e2e-key-0001');
    await s.getByTestId('ai-add-header').click();
    await s.getByLabel('Tên header').last().fill('X-Gateway-E2E');
    await s.getByLabel('Giá trị header').last().fill('e2e');
    await s.getByTestId('ai-daily-limit').fill('500');
    await s.getByTestId('ai-role-limit-BH').fill('40');
    await s.getByTestId('ai-enabled').check();
    await s.getByTestId('ai-save').click();
    await expect(s).toContainText('Đã lưu cấu hình Trợ lý AI');
    await expect(s.getByTestId('ai-api-key')).toHaveValue('');
    await expect(s).toContainText('Đang lưu: sk-…0001');
    await s.getByTestId('ai-test').click();
    await expect(s).toContainText('Kết nối được');

    await page.goto('/hoi-ai');
    await expect(page.getByTestId('ai-suggestion').first()).toBeVisible();
    await page.getByTestId('ai-input').fill(`#call search_products {"query":"${tag}"}`);
    await page.getByTestId('ai-send').click();
    const answer = page.getByTestId('ai-msg-assistant').last();
    await expect(answer.locator('table')).toContainText(`${tag}-LN`);
    await expect(answer.locator('strong')).toHaveText('Hết.');
    await expect(answer).toContainText('Tra sản phẩm');
    await expect(page.getByTestId('ai-thread').first()).toContainText('#call search_products');
    await expect(page.getByTestId('ai-usage')).toContainText(/Hôm nay bạn dùng \d+\//);
  });

  test('bán hàng không có tab đọc ảnh, không đính kèm ảnh', async ({ page }) => {
    await loginUI(page, PHONES.sales);
    await page.goto('/hoi-ai');
    await expect(page.getByTestId('ai-input')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Đọc ảnh phiếu' })).toHaveCount(0);
    await expect(page.getByLabel('Đính kèm ảnh')).toHaveCount(0);
    await expect(page.getByText(/hết.*lượt|0\/0/)).toHaveCount(0);
  });

  test('KTV chụp phiếu giấy → AI đọc → điền vào phiếu kiểm tra của đơn', async ({ page, request }) => {
    const h = { Authorization: `Bearer ${await token(request, PHONES.sales)}` };
    const cn1 = (await (await request.get(`${API}/api/branches`, { headers: h })).json()).find((b: { code: string }) => b.code === 'CN1');
    const plate = randomPlate();
    fake.plate = plate;
    const c = await (await request.post(`${API}/api/customers`, { headers: h, data: { name: 'Khách Phiếu Giấy', phone: randomPhone(), vehicle: { plate } } })).json();
    const cd = await (await request.get(`${API}/api/customers/${c.id}`, { headers: h })).json();
    const o = await (
      await request.post(`${API}/api/orders`, { headers: h, data: { branchId: cn1.id, customerId: c.id, vehicleId: cd.vehicles[0].id, items: [{ kind: 'DICH_VU', name: 'Kiểm tra', quantity: 1, unitPrice: 100000 }] } })
    ).json();

    await loginUI(page, PHONES.tech);
    await page.goto('/hoi-ai');
    await page.getByRole('tab', { name: 'Đọc ảnh phiếu' }).click();
    await page.getByTestId('ocr-input').setInputFiles({ name: 'phieu.png', mimeType: 'image/png', buffer: PNG });
    const r = page.getByTestId('ocr-result');
    await expect(r).toContainText('Khách Ảnh');
    await expect(page.getByTestId('ocr-total')).toContainText('850.000');
    await expect(page.getByTestId('ocr-lines')).toContainText('Má phanh trước');
    await page.getByTestId('ocr-to-order').filter({ hasText: o.code }).click();

    await expect(page).toHaveURL(new RegExp(`/viec-cua-toi/${o.id}`));
    await page.getByTestId('ocr-handoff-apply').click();
    await expect(page.getByText(/AI đã điền \d+ mục/)).toBeVisible();
    await expect(page.getByLabel('Áp suất lốp Trước trái')).toHaveValue(/2[.,]4/);
    await expect(page.getByRole('button', { name: 'Má phanh: Chú ý', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // Nút chụp ngay trong phiếu kiểm tra cũng điền được
    await page.getByTestId('ocr-fill-input').setInputFiles({ name: 'phieu2.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText(/AI đã điền \d+ mục/)).toBeVisible();
    await expect(page.getByLabel('Khuyến nghị')).toHaveValue(/Nên thay má phanh/);
  });
});
