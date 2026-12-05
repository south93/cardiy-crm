import type { INestApplication } from '@nestjs/common';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { bearer, createApp, login, PHONES } from './helpers';

/**
 * Máy chủ AI giả (chuẩn Chat Completions) để test không tốn tiền / không cần mạng:
 * - tin nhắn "#call <tên công cụ> <json>" → trả lệnh gọi công cụ đó
 * - sau khi nhận kết quả công cụ → trả "KẾT QUẢ: <nội dung công cụ>"
 * - có ảnh → trả JSON phiếu kiểm tra mẫu
 */
interface Captured {
  headers: IncomingMessage['headers'];
  body: { model: string; messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };
}
function startFakeLlm() {
  const captured: Captured[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw) as Captured['body'];
      captured.push({ headers: req.headers, body });
      const msgs = body.messages;
      const last = msgs[msgs.length - 1]!;
      let message: Record<string, unknown>;
      if (last.role === 'tool') {
        message = { role: 'assistant', content: `KẾT QUẢ: ${String(last.content).slice(0, 3000)}` };
      } else {
        const content = last.content;
        const text = typeof content === 'string' ? content : (content as { type: string; text?: string }[]).find((c) => c.type === 'text')?.text ?? '';
        const hasImage = Array.isArray(content) && content.some((c: { type: string }) => c.type === 'image_url');
        const m = /^#call (\S+) (.*)$/s.exec(text);
        if (hasImage) {
          message = {
            role: 'assistant',
            content:
              '```json\n' +
              JSON.stringify({
                docType: 'phieu_kiem_tra',
                customerName: 'Khách Ảnh',
                plate: '99Z99999',
                odometerKm: 12345,
                tyres: { FL: { size: '205/55R16', brand: 'Michelin', tread: 6.5, pressure: 2.4, dot: '2324' } },
                safety: [
                  { item: 'Má phanh', level: 'CHU_Y', note: '4mm' },
                  { item: 'Ắc quy', level: 'TOT', note: null },
                ],
                note: 'Nên thay má phanh',
                lines: [{ group: 'Lốp', description: 'Michelin Primacy 205/55R16', quantity: 2, unitPrice: 2100, amount: 4200 }],
                total: 4200,
                text: 'PHIẾU KIỂM TRA XE',
              }) +
              '\n```',
          };
        } else if (m && body.tools?.length) {
          message = { role: 'assistant', content: null, tool_calls: [{ id: `call_${captured.length}`, type: 'function', function: { name: m[1], arguments: m[2] } }] };
        } else {
          message = { role: 'assistant', content: 'OK' };
        }
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 120, completion_tokens: 30 } }));
    });
  });
  return new Promise<{ server: Server; url: string; captured: Captured[] }>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, captured })),
  );
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('Hỏi AI: nhà cung cấp tự cấu hình, công cụ theo quyền, hạn mức, đọc ảnh phiếu', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let fake: Awaited<ReturnType<typeof startFakeLlm>>;
  let owner: string;
  let sales: string;
  let tech: string;
  let kt: string;
  const tag = `AIQ${Date.now().toString().slice(-7)}`;

  const config = (over: Record<string, unknown> = {}) => ({
    enabled: true,
    wireApi: 'chat_completions',
    baseUrl: fake.url,
    model: 'fake-model',
    apiKey: 'sk-fake-secret-9876',
    headers: [{ name: 'X-Gateway', value: 'gw-1' }],
    maxOutputTokens: 1000,
    dailyLimit: 1000,
    userDailyLimit: 100,
    roleLimits: {},
    ...over,
  });
  const ask = (token: string, text: string, threadId?: string) => request(http).post('/api/ai-assistant/ask').set(bearer(token)).field('text', text).field('threadId', threadId ?? '');
  const toolNames = (c: Captured) => (c.body.tools ?? []).map((t) => t.function.name).sort();

  beforeAll(async () => {
    fake = await startFakeLlm();
    app = await createApp({ AI_ALLOW_PRIVATE_URL: true });
    http = app.getHttpServer();
    owner = (await login(app, PHONES.owner)).token;
    sales = (await login(app, PHONES.sales)).token;
    tech = (await login(app, PHONES.tech)).token;
    kt = (await login(app, PHONES.accountant)).token;
  });
  afterAll(async () => {
    // Tắt lại để không ảnh hưởng lần chạy khác
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ enabled: false }));
    await app.close();
    fake.server.close();
  });

  it('chỉ chủ garage cấu hình được; API key / header không bao giờ trả về', async () => {
    await request(http).put('/api/ai-assistant/config').set(bearer(sales)).send(config()).expect(403);
    const saved = (await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config()).expect(200)).body;
    expect(saved.config).toMatchObject({ enabled: true, model: 'fake-model', hasApiKey: true, headerNames: ['X-Gateway'] });
    expect(JSON.stringify(saved)).not.toContain('sk-fake-secret-9876');
    expect(JSON.stringify(saved)).not.toContain('gw-1');
    expect(saved.config.apiKeyHint).toBe('sk-…9876');

    // Lưu lại không gửi key → giữ key cũ; header value null → giữ giá trị cũ
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ apiKey: undefined, headers: [{ name: 'X-Gateway', value: null }] })).expect(200);
    const t = (await request(http).post('/api/ai-assistant/config/test').set(bearer(owner)).expect(200)).body;
    expect(t).toMatchObject({ ok: true, reply: 'OK' });
    const lastReq = fake.captured[fake.captured.length - 1]!;
    expect(lastReq.headers.authorization).toBe('Bearer sk-fake-secret-9876');
    expect(lastReq.headers['x-gateway']).toBe('gw-1');
    expect(lastReq.body.model).toBe('fake-model');

    // Nhật ký không chứa key
    const logs = (await request(http).get('/api/audit-logs').query({ action: 'ai.config' }).set(bearer(owner))).body;
    expect(JSON.stringify(logs)).not.toContain('sk-fake-secret-9876');
  });

  it('Base URL trỏ mạng nội bộ bị chặn khi máy chủ không cho phép', async () => {
    const strict = await createApp({ AI_ALLOW_PRIVATE_URL: false });
    const tok = (await login(strict, PHONES.owner)).token;
    const r = await request(strict.getHttpServer()).put('/api/ai-assistant/config').set(bearer(tok)).send(config()).expect(400);
    expect(r.body.message).toMatch(/https|nội bộ/);
    await strict.close();
  });

  it('mỗi vai trò chỉ nhận đúng bộ công cụ được phép', async () => {
    const st = (await request(http).get('/api/ai-assistant/status').set(bearer(tech)).expect(200)).body;
    expect(st).toMatchObject({ enabled: true, canChat: true, canOcr: true, canManage: false });
    expect(st.scopes.map((s: { code: string }) => s.code)).toEqual(['product']);

    await ask(tech, 'xin chào').expect(200);
    expect(toolNames(fake.captured[fake.captured.length - 1]!)).toEqual(['search_products']);
    await ask(sales, 'xin chào').expect(200);
    expect(toolNames(fake.captured[fake.captured.length - 1]!)).toEqual(['get_order', 'list_bookings', 'search_customers', 'search_orders', 'search_products', 'search_vehicles']);
    await ask(kt, 'xin chào').expect(200);
    expect(toolNames(fake.captured[fake.captured.length - 1]!)).not.toContain('revenue_report');
    await ask(owner, 'xin chào').expect(200);
    expect(toolNames(fake.captured[fake.captured.length - 1]!)).toEqual(
      ['customer_debt', 'get_order', 'list_bookings', 'maintenance_overdue', 'revenue_report', 'search_customers', 'search_orders', 'search_products', 'search_vehicles', 'slow_moving_stock'].sort(),
    );
    // Câu hướng dẫn hệ thống nêu ngày hôm nay và cấm ghi dữ liệu
    const sys = fake.captured[fake.captured.length - 1]!.body.messages[0]!.content as string;
    expect(sys).toContain('KHÔNG thêm / sửa / xoá');
  });

  it('AI gọi công cụ đọc dữ liệu thật; công cụ ngoài quyền bị từ chối', async () => {
    await request(http).post('/api/products').set(bearer(owner)).send({ name: `Lọc gió ${tag}`, code: `${tag}-LG`, kind: 'PHU_TUNG', salePrice: 185_000, costPrice: 90_000 }).expect(201);
    const r = (await ask(tech, `#call search_products {"query":"${tag}"}`).expect(200)).body;
    expect(r.message.content).toContain(`${tag}-LG`);
    expect(r.message.content).toContain('185000');
    // KTV không có quyền xem giá vốn
    expect(r.message.content).not.toContain('costPrice');
    expect(r.message.toolsUsed).toEqual(['Tra sản phẩm']);

    // Chủ garage thấy giá vốn
    const o = (await ask(owner, `#call search_products {"query":"${tag}"}`).expect(200)).body;
    expect(o.message.content).toContain('"costPrice":90000');

    // KTV cố gọi công cụ công nợ → bị từ chối
    const d = (await ask(tech, '#call customer_debt {}').expect(200)).body;
    expect(d.message.content).toContain('không có quyền');

    // Báo cáo doanh thu của chủ garage chạy được
    const rev = (await ask(owner, '#call revenue_report {}').expect(200)).body;
    expect(rev.message.content).toContain('roRevenue');
    const debt = (await ask(owner, '#call customer_debt {}').expect(200)).body;
    expect(debt.message.content).toContain('customersInDebt');
    const slow = (await ask(owner, '#call slow_moving_stock {"days":30}').expect(200)).body;
    expect(slow.message.content).toContain('"days":30');
    const mt = (await ask(owner, '#call maintenance_overdue {"months":1}').expect(200)).body;
    expect(mt.message.content).toContain('"months":1');
    const orders = (await ask(sales, '#call search_orders {"unpaid_only":true}').expect(200)).body;
    expect(orders.message.content).toContain('KẾT QUẢ');
  });

  it('lịch sử trò chuyện riêng từng người, hỏi tiếp trong cùng cuộc', async () => {
    const first = (await ask(sales, 'câu hỏi đầu').expect(200)).body;
    await ask(sales, 'hỏi tiếp', first.threadId).expect(200);
    const last = fake.captured[fake.captured.length - 1]!.body.messages;
    expect(last.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    const th = (await request(http).get(`/api/ai-assistant/threads/${first.threadId}`).set(bearer(sales)).expect(200)).body;
    expect(th.messages).toHaveLength(4);
    await request(http).get(`/api/ai-assistant/threads/${first.threadId}`).set(bearer(owner)).expect(404);
    await request(http).delete(`/api/ai-assistant/threads/${first.threadId}`).set(bearer(sales)).expect(200);
  });

  it('chỉ người có quyền đọc ảnh mới gửi ảnh; đọc phiếu → dữ liệu phiếu kiểm tra + gợi ý sản phẩm', async () => {
    await request(http).post('/api/ai-assistant/ocr').set(bearer(sales)).attach('image', PNG, 'phieu.png').expect(403);
    await request(http).post('/api/ai-assistant/ask').set(bearer(sales)).field('text', 'đọc').attach('images', PNG, 'a.png').expect(403);
    // Sản phẩm để đối chiếu dòng "Michelin Primacy 205/55R16" trên phiếu
    await request(http).post('/api/products').set(bearer(owner)).send({ name: `Lốp Michelin Primacy 205/55R16 ${tag}`, code: `${tag}-MP`, kind: 'PHU_TUNG', salePrice: 2_100_000 }).expect(201);
    const r = (await request(http).post('/api/ai-assistant/ocr').set(bearer(tech)).attach('image', PNG, 'phieu.png').expect(200)).body;
    expect(r.result).toMatchObject({ customerName: 'Khách Ảnh', odometerKm: 12345, moneyInThousands: true, total: 4_200_000 });
    expect(r.inspection.tyres.FL).toEqual({ brand: '205/55R16 Michelin DOT 2324', tread: 6.5, pressure: 2.4 });
    expect(r.inspection.safety).toEqual({ 'Má phanh': 'CHU_Y', 'Ắc quy': 'TOT' });
    expect(r.productMatches[0].matches.length).toBeGreaterThan(0);
    expect(r.productMatches[0].matches[0].name).toContain('Michelin Primacy 205/55R16');
    // Ảnh gửi lên AI dưới dạng data URL
    const content = fake.captured[fake.captured.length - 1]!.body.messages[1]!.content as { type: string; image_url?: { url: string } }[];
    expect(content.find((c) => c.type === 'image_url')!.image_url!.url.startsWith('data:image/png;base64,')).toBe(true);
    await request(http).post('/api/ai-assistant/ocr').set(bearer(tech)).attach('image', Buffer.from('abc'), { filename: 'a.txt', contentType: 'text/plain' }).expect(400);
  });

  it('hạn mức theo vai trò và cả garage', async () => {
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ apiKey: undefined, headers: undefined, roleLimits: { BH: 0 } })).expect(200);
    const e = await ask(sales, 'còn lượt không').expect(429);
    expect(e.body.message).toContain('hết 0 lượt');
    const st = (await request(http).get('/api/ai-assistant/status').set(bearer(sales))).body;
    expect(st.limitToday).toBe(0);
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ apiKey: undefined, headers: undefined, dailyLimit: 0 })).expect(200);
    expect((await ask(owner, 'hết lượt garage').expect(429)).body.message).toContain('Garage đã dùng hết');
    // Thống kê dùng trong ngày có token
    const cfg = (await request(http).get('/api/ai-assistant/config').set(bearer(owner))).body;
    expect(cfg.usage.today.length).toBeGreaterThan(0);
    expect(cfg.usage.days[cfg.usage.days.length - 1].inputTokens).toBeGreaterThan(0);
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ apiKey: undefined, headers: undefined })).expect(200);
  });

  it('tắt Trợ lý AI thì không hỏi được', async () => {
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ apiKey: undefined, headers: undefined, enabled: false })).expect(200);
    expect((await ask(owner, 'hi').expect(400)).body.message).toContain('chưa bật');
    await request(http).put('/api/ai-assistant/config').set(bearer(owner)).send(config({ apiKey: undefined, headers: undefined })).expect(200);
  });
});
