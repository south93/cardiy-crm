/**
 * Gọi mô hình AI qua HTTP theo 3 kiểu API phổ biến, do chủ garage tự cấu hình (Base URL, API key, model, header thêm):
 * - chat_completions: chuẩn OpenAI Chat Completions (đa số nhà cung cấp / cổng trung gian hỗ trợ)
 * - responses: OpenAI Responses API
 * - anthropic: Anthropic Messages API
 * Đổi thành một dạng hội thoại chung (LlmTurn) để vòng gọi công cụ không phụ thuộc nhà cung cấp.
 */

export const WIRE_APIS = ['chat_completions', 'responses', 'anthropic'] as const;
export type WireApi = (typeof WIRE_APIS)[number];

export interface LlmConfig {
  wireApi: WireApi;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  headers: Record<string, string>;
  maxOutputTokens: number;
}

export interface LlmTool {
  name: string;
  description: string;
  /** JSON Schema của tham số */
  parameters: Record<string, unknown>;
}

export interface LlmImage {
  mediaType: string;
  base64: string;
}

export interface LlmToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type LlmTurn =
  | { role: 'user'; text: string; images?: LlmImage[] }
  | { role: 'assistant'; text: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; callId: string; name: string; content: string };

export interface LlmResult {
  text: string;
  toolCalls: LlmToolCall[];
  inputTokens: number;
  outputTokens: number;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

type FetchFn = typeof fetch;

/** Ghép Base URL với đường dẫn của kiểu API; nếu người dùng đã dán cả đường dẫn đầy đủ thì giữ nguyên */
export function endpointOf(baseUrl: string, wire: WireApi): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const suffix = wire === 'chat_completions' ? '/chat/completions' : wire === 'responses' ? '/responses' : '/messages';
  return base.endsWith(suffix) ? base : base + suffix;
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return { __invalid_json: raw.slice(0, 200) };
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// ---------------- Chat Completions ----------------

function chatBody(cfg: LlmConfig, system: string, turns: LlmTurn[], tools: LlmTool[] | undefined, tokenKey: 'max_tokens' | 'max_completion_tokens') {
  const messages: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const t of turns) {
    if (t.role === 'user') {
      messages.push({
        role: 'user',
        content: t.images?.length
          ? [{ type: 'text', text: t.text }, ...t.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.base64}` } }))]
          : t.text,
      });
    } else if (t.role === 'assistant') {
      messages.push({
        role: 'assistant',
        content: t.text || null,
        ...(t.toolCalls?.length ? { tool_calls: t.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
      });
    } else {
      messages.push({ role: 'tool', tool_call_id: t.callId, content: t.content });
    }
  }
  return {
    model: cfg.model,
    messages,
    [tokenKey]: cfg.maxOutputTokens,
    ...(tools?.length ? { tools: tools.map((x) => ({ type: 'function', function: { name: x.name, description: x.description, parameters: x.parameters } })) } : {}),
  };
}

function chatParse(j: Record<string, unknown>): LlmResult {
  const choice = (j.choices as { message?: Record<string, unknown> }[] | undefined)?.[0]?.message ?? {};
  const content = choice.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: { text?: string }) => c.text ?? '').join('') : '';
  const calls = (choice.tool_calls as { id?: string; function?: { name?: string; arguments?: unknown } }[] | undefined) ?? [];
  const usage = (j.usage ?? {}) as Record<string, unknown>;
  return {
    text: text.trim(),
    toolCalls: calls.filter((c) => c.function?.name).map((c, i) => ({ id: c.id || `call_${i}`, name: c.function!.name!, args: parseArgs(c.function!.arguments) })),
    inputTokens: num(usage.prompt_tokens),
    outputTokens: num(usage.completion_tokens),
  };
}

// ---------------- Responses ----------------

function responsesBody(cfg: LlmConfig, system: string, turns: LlmTurn[], tools: LlmTool[] | undefined) {
  const input: Record<string, unknown>[] = [];
  for (const t of turns) {
    if (t.role === 'user') {
      input.push({
        role: 'user',
        content: [{ type: 'input_text', text: t.text }, ...(t.images ?? []).map((i) => ({ type: 'input_image', image_url: `data:${i.mediaType};base64,${i.base64}` }))],
      });
    } else if (t.role === 'assistant') {
      if (t.text) input.push({ role: 'assistant', content: [{ type: 'output_text', text: t.text }] });
      for (const c of t.toolCalls ?? []) input.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) });
    } else {
      input.push({ type: 'function_call_output', call_id: t.callId, output: t.content });
    }
  }
  return {
    model: cfg.model,
    instructions: system,
    input,
    max_output_tokens: cfg.maxOutputTokens,
    store: false,
    ...(tools?.length ? { tools: tools.map((x) => ({ type: 'function', name: x.name, description: x.description, parameters: x.parameters })) } : {}),
  };
}

function responsesParse(j: Record<string, unknown>): LlmResult {
  const out = (j.output as Record<string, unknown>[] | undefined) ?? [];
  let text = '';
  const toolCalls: LlmToolCall[] = [];
  for (const item of out) {
    if (item.type === 'message') {
      for (const c of (item.content as { type?: string; text?: string }[] | undefined) ?? []) if (c.type === 'output_text' || c.type === 'text') text += c.text ?? '';
    } else if (item.type === 'function_call' && typeof item.name === 'string') {
      toolCalls.push({ id: String(item.call_id ?? item.id ?? `call_${toolCalls.length}`), name: item.name, args: parseArgs(item.arguments) });
    }
  }
  if (!text && typeof j.output_text === 'string') text = j.output_text;
  const usage = (j.usage ?? {}) as Record<string, unknown>;
  return { text: text.trim(), toolCalls, inputTokens: num(usage.input_tokens), outputTokens: num(usage.output_tokens) };
}

// ---------------- Anthropic Messages ----------------

function anthropicBody(cfg: LlmConfig, system: string, turns: LlmTurn[], tools: LlmTool[] | undefined) {
  const messages: { role: 'user' | 'assistant'; content: Record<string, unknown>[] }[] = [];
  const push = (role: 'user' | 'assistant', blocks: Record<string, unknown>[]) => {
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  };
  for (const t of turns) {
    if (t.role === 'user') {
      push('user', [...(t.images ?? []).map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.base64 } })), { type: 'text', text: t.text }]);
    } else if (t.role === 'assistant') {
      push('assistant', [...(t.text ? [{ type: 'text', text: t.text }] : []), ...(t.toolCalls ?? []).map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }))]);
    } else {
      push('user', [{ type: 'tool_result', tool_use_id: t.callId, content: t.content }]);
    }
  }
  return {
    model: cfg.model,
    system,
    max_tokens: cfg.maxOutputTokens,
    messages,
    ...(tools?.length ? { tools: tools.map((x) => ({ name: x.name, description: x.description, input_schema: x.parameters })) } : {}),
  };
}

function anthropicParse(j: Record<string, unknown>): LlmResult {
  let text = '';
  const toolCalls: LlmToolCall[] = [];
  for (const b of (j.content as Record<string, unknown>[] | undefined) ?? []) {
    if (b.type === 'text') text += String(b.text ?? '');
    else if (b.type === 'tool_use' && typeof b.name === 'string') toolCalls.push({ id: String(b.id), name: b.name, args: parseArgs(b.input) });
  }
  const usage = (j.usage ?? {}) as Record<string, unknown>;
  return { text: text.trim(), toolCalls, inputTokens: num(usage.input_tokens) + num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens), outputTokens: num(usage.output_tokens) };
}

// ---------------- Gọi chung ----------------

function headersOf(cfg: LlmConfig): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) {
    if (cfg.wireApi === 'anthropic') h['x-api-key'] = cfg.apiKey;
    else h.Authorization = `Bearer ${cfg.apiKey}`;
  }
  if (cfg.wireApi === 'anthropic') h['anthropic-version'] = '2023-06-01';
  // Header thêm do người dùng khai báo được ghi đè sau cùng (VD cổng trung gian cần header riêng)
  return { ...h, ...cfg.headers };
}

/** Lấy thông báo lỗi ngắn gọn từ phản hồi, không để lộ API key */
function errorSnippet(body: string, cfg: LlmConfig): string {
  let msg = body;
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    msg = (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? body;
  } catch {
    /* không phải JSON */
  }
  if (cfg.apiKey) msg = msg.split(cfg.apiKey).join('***');
  return msg.replace(/\s+/g, ' ').slice(0, 300);
}

export async function callLlm(
  cfg: LlmConfig,
  req: { system: string; turns: LlmTurn[]; tools?: LlmTool[] },
  opts: { fetchImpl?: FetchFn; timeoutMs?: number } = {},
): Promise<LlmResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const url = endpointOf(cfg.baseUrl, cfg.wireApi);
  const send = async (body: unknown) => {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: headersOf(cfg),
        body: JSON.stringify(body),
        // Không theo chuyển hướng: tránh bị dẫn sang địa chỉ nội bộ
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs ?? 90_000),
      });
    } catch (e) {
      const m = (e as Error).name === 'TimeoutError' ? 'Nhà cung cấp AI phản hồi quá lâu' : `Không kết nối được nhà cung cấp AI (${(e as Error).message})`;
      throw new LlmError(m, null);
    }
    const raw = await res.text();
    return { ok: res.ok, status: res.status, raw };
  };

  let body: unknown =
    cfg.wireApi === 'chat_completions'
      ? chatBody(cfg, req.system, req.turns, req.tools, 'max_tokens')
      : cfg.wireApi === 'responses'
        ? responsesBody(cfg, req.system, req.turns, req.tools)
        : anthropicBody(cfg, req.system, req.turns, req.tools);
  let r = await send(body);
  // Một số model mới của OpenAI không nhận max_tokens mà đòi max_completion_tokens
  if (!r.ok && r.status === 400 && cfg.wireApi === 'chat_completions' && r.raw.includes('max_completion_tokens')) {
    body = chatBody(cfg, req.system, req.turns, req.tools, 'max_completion_tokens');
    r = await send(body);
  }
  if (!r.ok) {
    const snippet = errorSnippet(r.raw, cfg);
    // Một số cổng trung gian chỉ cho dùng key trong công cụ lập trình (Codex, Claude Code…), chặn phần mềm khác gọi API
    if ((r.status === 401 || r.status === 403) && /codex|claude code|cursor|客户端|client/i.test(snippet)) {
      throw new LlmError(`Nhà cung cấp chỉ cho dùng key này trong các công cụ lập trình (Codex, Claude Code, Cursor…), không cho phần mềm khác gọi API. Hãy dùng API key chính thức (OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter…) hoặc gói API của nhà cung cấp. Chi tiết: ${snippet}`, r.status);
    }
    const hint = r.status === 401 || r.status === 403 ? 'Nhà cung cấp từ chối (API key sai, hết hạn hoặc không có quyền dùng model / API này)' : r.status === 404 ? 'Sai Base URL hoặc tên model' : r.status === 429 ? 'Nhà cung cấp báo vượt giới hạn / hết hạn mức' : `Lỗi ${r.status}`;
    throw new LlmError(`${hint}: ${snippet}`, r.status);
  }
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(r.raw) as Record<string, unknown>;
  } catch {
    throw new LlmError('Nhà cung cấp AI trả về dữ liệu không đọc được (không phải JSON). Kiểm tra lại Base URL / kiểu API', r.status);
  }
  return cfg.wireApi === 'chat_completions' ? chatParse(j) : cfg.wireApi === 'responses' ? responsesParse(j) : anthropicParse(j);
}

/** Danh sách model của nhà cung cấp (GET {Base URL}/models) để chọn cho đúng tên */
export async function listModels(cfg: Omit<LlmConfig, 'model' | 'maxOutputTokens'>, opts: { fetchImpl?: FetchFn; timeoutMs?: number } = {}): Promise<string[]> {
  const base = cfg.baseUrl.trim().replace(/\/+$/, '').replace(/\/(chat\/completions|responses|messages)$/, '');
  const h = headersOf({ ...cfg, model: '', maxOutputTokens: 0 });
  delete h['Content-Type'];
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(`${base}/models`, { headers: h, redirect: 'error', signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000) });
  } catch (e) {
    throw new LlmError(`Không kết nối được nhà cung cấp AI (${(e as Error).message})`, null);
  }
  const raw = await res.text();
  if (!res.ok) throw new LlmError(`Không lấy được danh sách model (lỗi ${res.status}): ${errorSnippet(raw, cfg as LlmConfig)}`, res.status);
  try {
    const j = JSON.parse(raw) as { data?: { id?: string }[]; models?: { id?: string; name?: string }[] };
    const ids = [...(j.data ?? []), ...(j.models ?? [])].map((m) => (m as { id?: string }).id ?? (m as { name?: string }).name ?? '').filter(Boolean);
    return [...new Set(ids)].sort().slice(0, 500);
  } catch {
    throw new LlmError('Nhà cung cấp trả danh sách model không đọc được', res.status);
  }
}
