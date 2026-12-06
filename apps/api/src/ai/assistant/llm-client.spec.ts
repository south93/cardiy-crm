import { callLlm, endpointOf, listModels, type LlmConfig, type LlmTurn } from './llm-client';

const base: LlmConfig = { wireApi: 'chat_completions', baseUrl: 'https://ai.example.com/v1', apiKey: 'sk-test-123456', model: 'm1', headers: { 'X-Extra': 'y' }, maxOutputTokens: 500 };

function fakeFetch(responses: { status?: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    const r = responses.shift()!;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const turns: LlmTurn[] = [
  { role: 'user', text: 'Còn lốp 205/55R16 không?' },
  { role: 'assistant', text: '', toolCalls: [{ id: 'c1', name: 'search_products', args: { query: '205/55R16' } }] },
  { role: 'tool', callId: 'c1', name: 'search_products', content: '{"total":1}' },
];
const tools = [{ name: 'search_products', description: 'Tìm', parameters: { type: 'object', properties: {} } }];

describe('Ghép đường dẫn', () => {
  it('thêm đuôi theo kiểu API, giữ nguyên nếu đã dán đủ', () => {
    expect(endpointOf('https://x/v1/', 'chat_completions')).toBe('https://x/v1/chat/completions');
    expect(endpointOf('https://x/v1/chat/completions', 'chat_completions')).toBe('https://x/v1/chat/completions');
    expect(endpointOf('https://x/v1', 'responses')).toBe('https://x/v1/responses');
    expect(endpointOf('https://x/v1', 'anthropic')).toBe('https://x/v1/messages');
  });
});

describe('Chat Completions', () => {
  it('gửi đúng định dạng, đọc lệnh gọi công cụ + token', async () => {
    const { fn, calls } = fakeFetch([
      { body: { choices: [{ message: { content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'search_orders', arguments: '{"query":"30A"}' } }] } }], usage: { prompt_tokens: 100, completion_tokens: 20 } } },
    ]);
    const r = await callLlm(base, { system: 'S', turns, tools }, { fetchImpl: fn });
    expect(calls[0]!.url).toBe('https://ai.example.com/v1/chat/completions');
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer sk-test-123456');
    expect(h['X-Extra']).toBe('y');
    const msgs = calls[0]!.body.messages as Record<string, unknown>[];
    expect(msgs[0]).toEqual({ role: 'system', content: 'S' });
    expect(msgs[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'c1', function: { name: 'search_products' } }] });
    expect(msgs[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"total":1}' });
    expect(calls[0]!.body.max_tokens).toBe(500);
    expect(r.toolCalls).toEqual([{ id: 'c2', name: 'search_orders', args: { query: '30A' } }]);
    expect(r.inputTokens).toBe(100);
  });

  it('tự đổi sang max_completion_tokens khi model đòi', async () => {
    const { fn, calls } = fakeFetch([
      { status: 400, body: { error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." } } },
      { body: { choices: [{ message: { content: 'OK' } }] } },
    ]);
    const r = await callLlm(base, { system: 'S', turns: [{ role: 'user', text: 'hi' }] }, { fetchImpl: fn });
    expect(r.text).toBe('OK');
    expect(calls[1]!.body.max_completion_tokens).toBe(500);
    expect(calls[1]!.body.max_tokens).toBeUndefined();
  });

  it('báo lỗi dễ hiểu, không lộ API key', async () => {
    const { fn } = fakeFetch([{ status: 401, body: { error: { message: 'Invalid key sk-test-123456' } } }]);
    await expect(callLlm(base, { system: 'S', turns: [{ role: 'user', text: 'hi' }] }, { fetchImpl: fn })).rejects.toThrow(/API key sai.*Invalid key \*\*\*/);
  });

  it('gửi ảnh dạng data URL', async () => {
    const { fn, calls } = fakeFetch([{ body: { choices: [{ message: { content: 'x' } }] } }]);
    await callLlm(base, { system: 'S', turns: [{ role: 'user', text: 'đọc', images: [{ mediaType: 'image/png', base64: 'AAA' }] }] }, { fetchImpl: fn });
    const content = (calls[0]!.body.messages as { content: unknown }[])[1]!.content as { type: string; image_url?: { url: string } }[];
    expect(content[1]!.image_url!.url).toBe('data:image/png;base64,AAA');
  });
});

describe('Responses API', () => {
  it('đổi hội thoại sang input items và đọc output', async () => {
    const { fn, calls } = fakeFetch([
      { body: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Còn 4 cái' }] }], usage: { input_tokens: 50, output_tokens: 5 } } },
    ]);
    const r = await callLlm({ ...base, wireApi: 'responses' }, { system: 'S', turns, tools }, { fetchImpl: fn });
    expect(calls[0]!.url).toBe('https://ai.example.com/v1/responses');
    expect(calls[0]!.body.instructions).toBe('S');
    const input = calls[0]!.body.input as Record<string, unknown>[];
    expect(input[1]).toMatchObject({ type: 'function_call', call_id: 'c1', name: 'search_products' });
    expect(input[2]).toEqual({ type: 'function_call_output', call_id: 'c1', output: '{"total":1}' });
    expect((calls[0]!.body.tools as { name: string }[])[0]!.name).toBe('search_products');
    expect(r).toMatchObject({ text: 'Còn 4 cái', inputTokens: 50, outputTokens: 5 });
  });
});

describe('Anthropic Messages', () => {
  it('dùng x-api-key, tool_use / tool_result', async () => {
    const { fn, calls } = fakeFetch([{ body: { content: [{ type: 'text', text: 'Xong' }, { type: 'tool_use', id: 't9', name: 'get_order', input: { code: 'DH1' } }], usage: { input_tokens: 10, output_tokens: 3 } } }]);
    const r = await callLlm({ ...base, wireApi: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }, { system: 'S', turns, tools }, { fetchImpl: fn });
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h['x-api-key']).toBe('sk-test-123456');
    expect(h.Authorization).toBeUndefined();
    const msgs = calls[0]!.body.messages as { role: string; content: { type: string }[] }[];
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(msgs[2]!.content[0]!.type).toBe('tool_result');
    expect(r.toolCalls).toEqual([{ id: 't9', name: 'get_order', args: { code: 'DH1' } }]);
  });
});

describe('Lỗi nhà cung cấp & danh sách model', () => {
  it('giải thích rõ khi cổng chỉ cho dùng trong công cụ lập trình', async () => {
    const { fn } = fakeFetch([{ status: 403, body: { error: { message: '本站仅支持编程客户端使用：Codex、Claude Code、Cursor。脚本、SDK 直连和第三方聊天客户端暂不支持' } } }]);
    await expect(callLlm({ ...base, wireApi: 'responses' }, { system: 'S', turns: [{ role: 'user', text: 'hi' }] }, { fetchImpl: fn })).rejects.toThrow(/chỉ cho dùng key này trong các công cụ lập trình/);
  });

  it('lấy danh sách model từ {Base URL}/models', async () => {
    const calls: string[] = [];
    const fn = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ data: [{ id: 'm-b' }, { id: 'm-a' }, { id: 'm-a' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    await expect(listModels({ ...base, baseUrl: 'https://ai.example.com/v1/chat/completions' }, { fetchImpl: fn })).resolves.toEqual(['m-a', 'm-b']);
    expect(calls[0]).toBe('https://ai.example.com/v1/models');
  });
});
