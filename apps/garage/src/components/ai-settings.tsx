'use client';

import { Alert, Badge, Button, Card, CardTitle, Checkbox, Field, Input, Select, Spinner } from '@cardiy/ui';
import { Plus, Trash2, Zap } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { WIRE_API_OPTIONS, type AiConfigView, type WireApi } from '@/lib/ai-assistant';
import { api, ApiError } from '@/lib/api';

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? (e.errors?.[0]?.message ?? e.message) : fallback);
const fmtNum = (n: number) => n.toLocaleString('vi-VN');

interface Form {
  enabled: boolean;
  wireApi: WireApi;
  baseUrl: string;
  model: string;
  visionModel: string;
  /** Ô nhập key mới; trống = giữ key đang lưu */
  apiKey: string;
  clearKey: boolean;
  /** value null = giữ giá trị đang lưu của header đó */
  headers: { name: string; value: string | null }[];
  maxOutputTokens: string;
  dailyLimit: string;
  userDailyLimit: string;
  roleLimits: Record<string, string>;
}

function toForm(v: AiConfigView): Form {
  const c = v.config;
  return {
    enabled: c?.enabled ?? false,
    wireApi: c?.wireApi ?? 'chat_completions',
    baseUrl: c?.baseUrl ?? '',
    model: c?.model ?? '',
    visionModel: c?.visionModel ?? '',
    apiKey: '',
    clearKey: false,
    headers: (c?.headerNames ?? []).map((name) => ({ name, value: null })),
    maxOutputTokens: String(c?.maxOutputTokens ?? 2000),
    dailyLimit: String(c?.dailyLimit ?? 300),
    userDailyLimit: String(c?.userDailyLimit ?? 30),
    roleLimits: Object.fromEntries(Object.entries(c?.roleLimits ?? {}).map(([k, n]) => [k, String(n)])),
  };
}

/** Cài đặt → Trợ lý AI: nhà cung cấp (Base URL / API key / model / header thêm), hạn mức theo vai trò, thống kê dùng */
export function AiSettingsTab() {
  const [view, setView] = useState<AiConfigView | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | 'models' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    const v = await api<AiConfigView>('/ai-assistant/config');
    setView(v);
    setF(toForm(v));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!view || !f) return <Spinner className="h-6 w-6 text-brand-600" />;
  const set = (p: Partial<Form>) => setF({ ...f, ...p });
  const hint = WIRE_API_OPTIONS.find((o) => o.value === f.wireApi)?.hint;

  async function save() {
    if (!f) return;
    setBusy('save');
    setMsg(null);
    try {
      const v = await api<AiConfigView>('/ai-assistant/config', {
        method: 'PUT',
        body: {
          enabled: f.enabled,
          wireApi: f.wireApi,
          baseUrl: f.baseUrl,
          model: f.model,
          visionModel: f.visionModel,
          ...(f.clearKey ? { apiKey: '' } : f.apiKey.trim() ? { apiKey: f.apiKey.trim() } : {}),
          headers: f.headers.filter((h) => h.name.trim()),
          maxOutputTokens: Number(f.maxOutputTokens),
          dailyLimit: Number(f.dailyLimit),
          userDailyLimit: Number(f.userDailyLimit),
          roleLimits: Object.fromEntries(Object.entries(f.roleLimits).filter(([, n]) => n.trim() !== '')),
        },
      });
      setView(v);
      setF(toForm(v));
      setMsg({ ok: true, text: 'Đã lưu cấu hình Trợ lý AI' });
    } catch (e) {
      setMsg({ ok: false, text: errText(e, 'Không lưu được') });
    } finally {
      setBusy(null);
    }
  }

  async function loadModels() {
    setBusy('models');
    setMsg(null);
    try {
      const r = await api<{ models: string[] }>('/ai-assistant/config/models');
      setModels(r.models);
      if (!r.models.length) setMsg({ ok: false, text: 'Nhà cung cấp không trả về model nào' });
    } catch (e) {
      setMsg({ ok: false, text: errText(e, 'Không lấy được danh sách model') });
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy('test');
    setMsg(null);
    try {
      const r = await api<{ ok: boolean; reply?: string; error?: string; ms: number }>('/ai-assistant/config/test', { method: 'POST' });
      setMsg(r.ok ? { ok: true, text: `Kết nối được (${(r.ms / 1000).toFixed(1)} giây). AI trả lời: "${r.reply}"` } : { ok: false, text: `Không kết nối được: ${r.error}` });
    } catch (e) {
      setMsg({ ok: false, text: errText(e, 'Không thử được') });
    } finally {
      setBusy(null);
    }
  }

  const c = view.config;
  const today = view.usage.days.find((d) => d.day === new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10));

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]" data-testid="ai-settings">
      <div className="space-y-4">
        <Card className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Nhà cung cấp AI</CardTitle>
            {c ? <Badge tone={c.enabled ? 'mint' : 'slate'}>{c.enabled ? 'Đang bật' : 'Đang tắt'}</Badge> : <Badge tone="slate">Chưa cấu hình</Badge>}
          </div>
          <p className="text-xs text-slate-500">
            Dùng tài khoản AI của garage (OpenAI, Claude, Gemini, DeepSeek hoặc cổng trung gian). Chi phí tính theo nhà cung cấp; API key được mã hoá, không hiện lại trên màn hình.
          </p>
          <Checkbox label="Bật Hỏi AI cho nhân viên" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-testid="ai-enabled" />
          <Field label="Kiểu API" hint={hint}>
            {(id) => (
              <Select id={id} value={f.wireApi} onChange={(e) => set({ wireApi: e.target.value as WireApi })} data-testid="ai-wire">
              {WIRE_API_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            )}
          </Field>
          <Field label="Base URL" hint={view.allowPrivateUrl ? 'Máy chủ cho phép địa chỉ nội bộ (VD Ollama: http://127.0.0.1:11434/v1)' : 'Bắt buộc https://'}>
            {(id) => (
              <Input id={id} value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" data-testid="ai-base-url" />
            )}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Model" hint={models?.length ? `${models.length} model của nhà cung cấp: gõ để chọn` : "VD: gpt-5-mini, claude-sonnet-5-5, gemini-2.5-flash. Bấm “Lấy DS” (sau khi lưu) để xem model của nhà cung cấp"}>
              {(id) => (
                <div className="flex gap-2">
                  <Input id={id} list="ai-model-list" value={f.model} onChange={(e) => set({ model: e.target.value })} data-testid="ai-model" />
                  <Button variant="outline" className="shrink-0 whitespace-nowrap px-3" onClick={loadModels} disabled={busy !== null || !c} title="Lấy danh sách model theo cấu hình đã lưu" data-testid="ai-list-models">
                    {busy === 'models' ? '…' : 'Lấy DS'}
                  </Button>
                </div>
              )}
            </Field>
            <Field label="Model đọc ảnh (tuỳ chọn)" hint="Trống = dùng model chính. Model phải đọc được ảnh">
              {(id) => (
                <Input id={id} list="ai-model-list" value={f.visionModel} onChange={(e) => set({ visionModel: e.target.value })} data-testid="ai-vision-model" />
              )}
            </Field>
          </div>
          <datalist id="ai-model-list">
            {(models ?? []).map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          <Field label="API key" hint={c?.hasApiKey ? `Đang lưu: ${c.apiKeyHint}. Để trống = giữ key cũ` : 'Dán API key của nhà cung cấp'}>
            {(id) => (
              <Input id={id} type="password" autoComplete="off" value={f.apiKey} disabled={f.clearKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={c?.hasApiKey ? '••••••••' : 'sk-…'} data-testid="ai-api-key" />
            )}
          </Field>
          {c?.hasApiKey && <Checkbox label="Xoá API key đang lưu" checked={f.clearKey} onChange={(e) => set({ clearKey: e.target.checked, apiKey: '' })} />}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Header thêm (nếu nhà cung cấp yêu cầu)</span>
              <Button variant="ghost" onClick={() => set({ headers: [...f.headers, { name: '', value: '' }] })} disabled={f.headers.length >= 10} data-testid="ai-add-header">
                <Plus className="h-4 w-4" /> Thêm header
              </Button>
            </div>
            {f.headers.map((h, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_2.75rem] items-center gap-2">
                <Input value={h.name} onChange={(e) => set({ headers: f.headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="Tên, VD X-Api-Key" aria-label="Tên header" />
                <Input
                  type="password"
                  autoComplete="off"
                  value={h.value ?? ''}
                  placeholder={h.value === null ? '•••••• (giữ nguyên)' : 'Giá trị'}
                  onChange={(e) => set({ headers: f.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })}
                  aria-label="Giá trị header"
                />
                <Button variant="ghost" className="px-2 text-slate-500 hover:text-rose-600" aria-label="Xoá header" onClick={() => set({ headers: f.headers.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          <Field label="Độ dài tối đa mỗi câu trả lời (token)" hint="1.000–4.000 là đủ cho hầu hết câu hỏi">
            {(id) => (
              <Input id={id} type="number" min={200} max={16000} value={f.maxOutputTokens} onChange={(e) => set({ maxOutputTokens: e.target.value })} />
            )}
          </Field>
        </Card>

        <Card className="space-y-3 p-4 sm:p-5">
          <CardTitle className="text-base">Hạn mức câu hỏi mỗi ngày</CardTitle>
          <p className="text-xs text-slate-500">Mỗi câu hỏi / mỗi lần đọc ảnh tính 1 lượt. Hết lượt thì AI tạm dừng tới 0 giờ hôm sau. Đặt 0 để khoá.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Cả garage / ngày">
              {(id) => (
                <Input id={id} type="number" min={0} value={f.dailyLimit} onChange={(e) => set({ dailyLimit: e.target.value })} data-testid="ai-daily-limit" />
              )}
            </Field>
            <Field label="Mỗi nhân viên / ngày (mặc định)">
              {(id) => (
                <Input id={id} type="number" min={0} value={f.userDailyLimit} onChange={(e) => set({ userDailyLimit: e.target.value })} data-testid="ai-user-limit" />
              )}
            </Field>
          </div>
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">Riêng theo vai trò (trống = theo mặc định)</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {view.roles.map((r) => (
                <label key={r.code} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-1.5 text-sm">
                  <span className="min-w-0 truncate">{r.name}</span>
                  <Input
                    type="number"
                    min={0}
                    className="w-24"
                    value={f.roleLimits[r.code] ?? ''}
                    placeholder={f.userDailyLimit}
                    onChange={(e) => set({ roleLimits: { ...f.roleLimits, [r.code]: e.target.value } })}
                    aria-label={`Hạn mức ${r.name}`}
                    data-testid={`ai-role-limit-${r.code}`}
                  />
                </label>
              ))}
            </div>
          </div>
        </Card>

        {msg && <Alert tone={msg.ok ? 'mint' : 'rose'}>{msg.text}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={busy !== null} data-testid="ai-save">
            {busy === 'save' ? 'Đang lưu…' : 'Lưu cấu hình'}
          </Button>
          <Button variant="outline" onClick={test} disabled={busy !== null || !c} data-testid="ai-test">
            <Zap className="h-4 w-4" /> {busy === 'test' ? 'Đang thử…' : 'Thử kết nối'}
          </Button>
        </div>
      </div>

      <div className="space-y-4">
        <Card className="space-y-2 p-4">
          <CardTitle className="text-base">Phân quyền</CardTitle>
          <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
            <li>Chủ garage: hỏi mọi dữ liệu (doanh thu, công nợ, tồn kho lâu, khách lâu chưa bảo dưỡng…).</li>
            <li>Kỹ thuật viên: đọc ảnh phiếu thành dữ liệu + tra sản phẩm.</li>
            <li>Bán hàng, kế toán, CSKH: tra sản phẩm, đơn hàng, khách, xe, lịch hẹn.</li>
            <li>AI chỉ đọc dữ liệu, không thêm / sửa / xoá. Đổi phạm vi: tạo vai trò tuỳ chỉnh ở tab Vai trò &amp; quyền (nhóm “Trợ lý AI”).</li>
          </ul>
        </Card>
        <Card className="space-y-2 p-4" data-testid="ai-usage-card">
          <CardTitle className="text-base">Đã dùng</CardTitle>
          <p className="text-sm">
            Hôm nay: <b>{fmtNum(today?.requests ?? 0)}</b> / {fmtNum(c?.dailyLimit ?? 0)} lượt · {fmtNum((today?.inputTokens ?? 0) + (today?.outputTokens ?? 0))} token
          </p>
          {view.usage.today.length > 0 && (
            <table className="w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1">Nhân viên</th>
                  <th className="text-right">Lượt</th>
                  <th className="text-right">Token</th>
                </tr>
              </thead>
              <tbody>
                {view.usage.today.map((u, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="py-1">{u.name}</td>
                    <td className="text-right">{u.requests}</td>
                    <td className="text-right">{fmtNum(u.inputTokens + u.outputTokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view.usage.days.length > 0 && (
            <>
              <div className="pt-2 text-xs font-medium text-slate-600">14 ngày gần nhất</div>
              <table className="w-full text-xs">
                <tbody>
                  {[...view.usage.days].reverse().map((d) => (
                    <tr key={d.day} className="border-t border-slate-100">
                      <td className="py-1">{d.day.split('-').reverse().join('/')}</td>
                      <td className="text-right">{d.requests} lượt</td>
                      <td className="text-right">{fmtNum(d.inputTokens)} vào · {fmtNum(d.outputTokens)} ra</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-slate-400">Chi phí = token vào × giá vào + token ra × giá ra theo bảng giá nhà cung cấp.</p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
