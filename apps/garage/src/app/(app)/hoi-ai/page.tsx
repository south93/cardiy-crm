'use client';

import { INSPECTION_LEVEL_LABEL, TYRE_POSITIONS } from '@cardiy/shared';
import { Alert, Badge, Button, Card, CardTitle, Select, Spinner, Tabs } from '@cardiy/ui';
import { Camera, Copy, ImagePlus, MessageSquarePlus, Send, Settings, Sparkles, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SimpleMarkdown } from '@/components/simple-markdown';
import { ocrImage, saveOcrHandoff, shrinkImage, type AiMessage, type AiStatus, type AiThreadSummary, type OcrResponse } from '@/lib/ai-assistant';
import { api, ApiError } from '@/lib/api';
import { fmtMoney } from '@/lib/crm';
import { fmtDateTime } from '@/lib/orders';

const SUGGESTIONS: Record<AiStatus['scopes'][number]['code'], string[]> = {
  product: ['Còn lốp 205/55R16 không, giá bao nhiêu?', 'Tìm dầu nhớt 5W-30 còn hàng'],
  data: ['Lịch hẹn hôm nay', 'Đơn nào đã giao mà chưa thu đủ tiền?'],
  business: ['Báo cáo doanh thu hôm nay', 'Khách nào đang nợ nhiều nhất?', 'Sản phẩm nào tồn kho quá 90 ngày chưa bán?', 'Khách nào hơn 6 tháng chưa quay lại bảo dưỡng?'],
};

type Tab = 'chat' | 'ocr';
type Pending = { text: string; images: string[] };

export default function AskAiPage() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [tab, setTab] = useState<Tab>('chat');
  const [err, setErr] = useState<string | null>(null);

  const loadStatus = useCallback(() => api<AiStatus>('/ai-assistant/status').then(setStatus).catch((e) => setErr(e instanceof ApiError ? e.message : 'Không tải được')), []);
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (err) return <Alert>{err}</Alert>;
  if (!status) return <Spinner className="h-6 w-6 text-brand-600" />;

  return (
    <div className="space-y-4" data-testid="ask-ai-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {status.canChat && status.canOcr ? (
            <Tabs
              tabs={[
                { value: 'chat', label: 'Trò chuyện' },
                { value: 'ocr', label: 'Đọc ảnh phiếu' },
              ]}
              value={tab}
              onChange={setTab}
            />
          ) : null}
          {status.enabled && (
            <span className="text-xs text-slate-500" data-testid="ai-usage">
              Hôm nay bạn dùng {status.usedToday}/{status.limitToday} lượt
            </span>
          )}
        </div>
        {status.canManage && (
          <Link href="/cai-dat?tab=tro-ly-ai" className="flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600">
            <Settings className="h-4 w-4" /> Cài đặt AI
          </Link>
        )}
      </div>

      {!status.enabled ? (
        <Card className="p-6 text-center" data-testid="ai-disabled">
          <Sparkles className="mx-auto h-8 w-8 text-lav-500" />
          <p className="mt-2 font-semibold">Trợ lý AI chưa được bật</p>
          <p className="mt-1 text-sm text-slate-500">
            {status.canManage ? 'Vào Cài đặt → Trợ lý AI để nhập nhà cung cấp (Base URL, API key, model) và bật lên.' : 'Nhờ chủ garage bật Trợ lý AI trong phần Cài đặt.'}
          </p>
          {status.canManage && (
            <Link href="/cai-dat?tab=tro-ly-ai" className="mt-3 inline-block">
              <Button>Mở cài đặt</Button>
            </Link>
          )}
        </Card>
      ) : tab === 'ocr' || !status.canChat ? (
        <OcrPanel onUsed={loadStatus} />
      ) : (
        <ChatPanel status={status} onUsed={loadStatus} />
      )}
    </div>
  );
}

// ---------------- Trò chuyện ----------------

function ChatPanel({ status, onUsed }: { status: AiStatus; onUsed: () => void }) {
  const [threads, setThreads] = useState<AiThreadSummary[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const loadThreads = useCallback(() => api<AiThreadSummary[]>('/ai-assistant/threads').then(setThreads), []);
  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, pending]);

  async function openThread(id: string | null) {
    setErr(null);
    setThreadId(id);
    if (!id) return setMessages([]);
    const t = await api<{ messages: AiMessage[] }>(`/ai-assistant/threads/${id}`);
    setMessages(t.messages);
  }

  async function removeThread(id: string) {
    if (!confirm('Xoá cuộc trò chuyện này?')) return;
    await api(`/ai-assistant/threads/${id}`, { method: 'DELETE' });
    if (id === threadId) void openThread(null);
    void loadThreads();
  }

  async function send(q?: string) {
    const question = (q ?? text).trim();
    if ((!question && !files.length) || pending) return;
    setErr(null);
    setPending({ text: question, images: files.map((f) => f.name) });
    setText('');
    const imgs = files;
    setFiles([]);
    try {
      const form = new FormData();
      form.append('text', question);
      form.append('threadId', threadId ?? '');
      for (const f of imgs) form.append('images', await shrinkImage(f));
      const r = await api<{ threadId: string; message: AiMessage }>('/ai-assistant/ask', { form });
      const mine: AiMessage = { id: `u-${Date.now()}`, role: 'user', content: question || '(ảnh)', toolsUsed: [], imageCount: imgs.length, error: false, createdAt: new Date().toISOString() };
      setMessages((m) => [...m, mine, r.message]);
      if (r.threadId !== threadId) {
        setThreadId(r.threadId);
        void loadThreads();
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không gửi được câu hỏi, thử lại sau');
      setText(question);
      setFiles(imgs);
    } finally {
      setPending(null);
      onUsed();
    }
  }

  const suggestions = status.scopes.flatMap((s) => SUGGESTIONS[s.code]);

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      {/* Danh sách cuộc trò chuyện: cột trái trên máy tính, ô chọn trên điện thoại */}
      <Card className="hidden h-fit space-y-1 p-3 lg:block">
        <Button variant="outline" className="mb-2 w-full" onClick={() => openThread(null)} data-testid="ai-new-thread">
          <MessageSquarePlus className="h-4 w-4" /> Cuộc trò chuyện mới
        </Button>
        {threads.length === 0 && <p className="px-2 text-xs text-slate-400">Chưa có cuộc trò chuyện nào</p>}
        {threads.map((t) => (
          <div key={t.id} className={`group flex items-center gap-1 rounded-xl px-2 py-1.5 text-sm ${t.id === threadId ? 'bg-brand-100 text-brand-700' : 'hover:bg-slate-50'}`}>
            <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => openThread(t.id)} title={t.title} data-testid="ai-thread">
              {t.title}
            </button>
            <button type="button" aria-label="Xoá cuộc trò chuyện" className="text-slate-300 hover:text-rose-600" onClick={() => removeThread(t.id)}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </Card>

      <Card className="flex min-h-[60vh] flex-col p-0">
        <div className="flex items-center gap-2 border-b border-slate-100 p-3 lg:hidden">
          <Select value={threadId ?? ''} onChange={(e) => openThread(e.target.value || null)} className="min-w-0 flex-1" aria-label="Cuộc trò chuyện">
            <option value="">+ Cuộc trò chuyện mới</option>
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-4" data-testid="ai-messages">
          {messages.length === 0 && !pending && (
            <div className="py-6 text-center">
              <Sparkles className="mx-auto h-8 w-8 text-lav-500" />
              <p className="mt-2 font-semibold">Hỏi gì về garage?</p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                Bạn được tra: {status.scopes.map((s) => s.label).join('; ') || 'không có dữ liệu nào'}. AI chỉ đọc dữ liệu, không thêm / sửa / xoá gì.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 hover:border-brand-300 hover:text-brand-700" data-testid="ai-suggestion">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
          {pending && (
            <>
              <Bubble m={{ id: 'p', role: 'user', content: pending.text || '(ảnh)', toolsUsed: [], imageCount: pending.images.length, error: false, createdAt: new Date().toISOString() }} />
              <div className="flex items-center gap-2 text-sm text-slate-500" data-testid="ai-thinking">
                <Spinner className="h-4 w-4 text-lav-500" /> AI đang tra cứu…
              </div>
            </>
          )}
          <div ref={bottom} />
        </div>

        <div className="space-y-2 border-t border-slate-100 p-3">
          {err && <Alert>{err}</Alert>}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <span key={i} className="flex items-center gap-1 rounded-full bg-lav-100 px-2.5 py-1 text-xs text-lav-700">
                  <ImagePlus className="h-3.5 w-3.5" /> {f.name.slice(0, 24)}
                  <button type="button" aria-label="Bỏ ảnh" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            {status.canOcr && (
              <>
                <Button variant="ghost" aria-label="Đính kèm ảnh" onClick={() => fileInput.current?.click()} disabled={files.length >= 3}>
                  <ImagePlus className="h-5 w-5" />
                </Button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, 3));
                    e.target.value = '';
                  }}
                />
              </>
            )}
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              maxLength={4000}
              placeholder="Nhập câu hỏi… (Enter để gửi)"
              className="max-h-40 min-h-[2.75rem] flex-1 resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-400"
              data-testid="ai-input"
            />
            <Button onClick={() => send()} disabled={!!pending || (!text.trim() && !files.length)} aria-label="Gửi" data-testid="ai-send">
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Bubble({ m }: { m: AiMessage }) {
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-sm text-white" data-testid="ai-msg-user">
          {m.content}
          {m.imageCount > 0 && <div className="mt-1 text-xs text-white/80">📎 {m.imageCount} ảnh</div>}
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-start">
      <div className={`max-w-[95%] rounded-2xl rounded-bl-md px-3.5 py-2 sm:max-w-[85%] ${m.error ? 'bg-rose-100 text-rose-700' : 'bg-slate-50 text-slate-800'}`} data-testid="ai-msg-assistant">
        <SimpleMarkdown text={m.content} />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
          {m.toolsUsed.map((t) => (
            <Badge key={t} tone="lav">
              {t}
            </Badge>
          ))}
          <span>{fmtDateTime(m.createdAt)}</span>
          <button type="button" className="hover:text-brand-600" onClick={() => navigator.clipboard?.writeText(m.content)} aria-label="Sao chép câu trả lời">
            <Copy className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- Đọc ảnh phiếu ----------------

function OcrPanel({ onUsed }: { onUsed: () => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<OcrResponse | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);

  async function pick(file?: File) {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setRes(null);
    setPreview(URL.createObjectURL(file));
    try {
      setRes(await ocrImage(file));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không đọc được ảnh, thử lại sau');
    } finally {
      setBusy(false);
      onUsed();
      if (input.current) input.current.value = '';
    }
  }

  const r = res?.result;
  const asText = r
    ? [
        r.customerName && `Khách: ${r.customerName}${r.phone ? ` · ${r.phone}` : ''}`,
        r.plate && `Biển số: ${r.plate}${r.vehicleModel ? ` · ${r.vehicleModel}` : ''}${r.odometerKm ? ` · ${r.odometerKm.toLocaleString('vi-VN')} km` : ''}`,
        ...TYRE_POSITIONS.filter((p) => r.tyres[p.key]).map((p) => {
          const t = r.tyres[p.key]!;
          return `Lốp ${p.label}: ${[t.size, t.brand, t.tread != null ? `gai ${t.tread}mm` : null, t.pressure != null ? `${t.pressure} kg/cm²` : null, t.dot ? `DOT ${t.dot}` : null].filter(Boolean).join(' · ')}`;
        }),
        ...r.safety.map((s) => `${s.item}: ${s.level ? INSPECTION_LEVEL_LABEL[s.level] : '—'}${s.note ? ` (${s.note})` : ''}`),
        r.note && `Lưu ý: ${r.note}`,
        ...r.lines.map((l) => `- ${[l.group, l.description].filter(Boolean).join(': ')}${l.quantity ? ` x${l.quantity}` : ''}${l.unitPrice ? ` · ${fmtMoney(l.unitPrice)}` : ''}${l.amount ? ` = ${fmtMoney(l.amount)}` : ''}`),
        r.total ? `TỔNG CỘNG: ${fmtMoney(r.total)}` : null,
      ]
        .filter(Boolean)
        .join('\n')
    : (res?.rawText ?? '');

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <Card className="h-fit space-y-3 p-4">
        <CardTitle className="text-base">Ảnh phiếu</CardTitle>
        <p className="text-xs text-slate-500">Chụp thẳng, đủ sáng, thấy rõ cả trang. AI đọc chữ viết tay, ô tick, số lốp / gai / áp suất, các dòng dịch vụ và tổng tiền.</p>
        <Button className="w-full" disabled={busy} onClick={() => input.current?.click()} data-testid="ocr-pick">
          <Camera className="h-4 w-4" /> {busy ? 'AI đang đọc…' : 'Chụp / chọn ảnh'}
        </Button>
        <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="ocr-input" />
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Ảnh phiếu vừa chọn" className="max-h-60 w-full rounded-xl border border-slate-200 object-contain lg:max-h-none" />
        )}
      </Card>

      <div className="space-y-4">
        {err && <Alert>{err}</Alert>}
        {busy && (
          <Card className="flex items-center gap-2 p-4 text-sm text-slate-500">
            <Spinner className="h-4 w-4 text-lav-500" /> AI đang đọc phiếu, thường mất 10–30 giây…
          </Card>
        )}
        {!busy && !res && !err && <Card className="p-6 text-center text-sm text-slate-500">Chọn ảnh phiếu kiểm tra / phiếu dịch vụ để AI chuyển thành dữ liệu.</Card>}
        {res && !r && (
          <Card className="space-y-2 p-4">
            <Alert tone="peach">AI không trả về đúng định dạng phiếu. Nội dung AI đọc được:</Alert>
            <pre className="whitespace-pre-wrap text-sm">{res.rawText}</pre>
          </Card>
        )}
        {r && (
          <>
            <Card className="space-y-2 p-4" data-testid="ocr-result">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">Thông tin trên phiếu</CardTitle>
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(asText);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  data-testid="ocr-copy"
                >
                  <Copy className="h-4 w-4" /> {copied ? 'Đã chép' : 'Sao chép dạng chữ'}
                </Button>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                {(
                  [
                    ['Khách', r.customerName],
                    ['Điện thoại', r.phone],
                    ['Biển số', r.plate],
                    ['Dòng xe', r.vehicleModel],
                    ['Km', r.odometerKm?.toLocaleString('vi-VN')],
                    ['Ngày nhận', r.receivedDate],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-slate-500">{k}</dt>
                    <dd className="font-medium">{v || '—'}</dd>
                  </div>
                ))}
              </dl>
              {res.vehicle && (
                <div className="rounded-xl bg-sky-100/60 p-3 text-sm" data-testid="ocr-vehicle">
                  <div>
                    Xe <b>{res.vehicle.plate}</b> có trong hệ thống{res.vehicle.openOrders.length ? ', đơn đang mở:' : ', hiện không có đơn đang mở.'}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {res.vehicle.openOrders.map((o) => (
                      <Button
                        key={o.id}
                        variant="outline"
                        disabled={!res.inspection}
                        onClick={() => {
                          if (!res.inspection) return;
                          saveOcrHandoff(o.id, res.inspection);
                          router.push(`/viec-cua-toi/${o.id}`);
                        }}
                        data-testid="ocr-to-order"
                      >
                        Điền vào phiếu kiểm tra {o.code}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            {Object.keys(r.tyres).length > 0 && (
              <Card className="p-4">
                <CardTitle className="mb-2 text-base">Lốp</CardTitle>
                <table className="m-cards w-full text-sm">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="py-1">Vị trí</th>
                      <th>Size / hãng</th>
                      <th>Gai (mm)</th>
                      <th>Áp suất</th>
                      <th>DOT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TYRE_POSITIONS.filter((p) => r.tyres[p.key]).map((p) => {
                      const t = r.tyres[p.key]!;
                      return (
                        <tr key={p.key} className="border-t border-slate-100">
                          <td className="py-1.5 font-medium m-full" data-label="Vị trí">{p.label}</td>
                          <td data-label="Size / hãng">{[t.size, t.brand].filter(Boolean).join(' ') || '—'}</td>
                          <td data-label="Gai (mm)">{t.tread ?? '—'}</td>
                          <td data-label="Áp suất">{t.pressure ?? '—'}</td>
                          <td data-label="DOT">{t.dot ?? '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )}

            {r.safety.length > 0 && (
              <Card className="p-4">
                <CardTitle className="mb-2 text-base">Hạng mục kiểm tra</CardTitle>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {r.safety.map((s, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm">
                      <span>
                        {s.item}
                        {s.note && <span className="text-xs text-slate-500"> · {s.note}</span>}
                      </span>
                      {s.level ? <Badge tone={s.level === 'TOT' ? 'mint' : s.level === 'CHU_Y' ? 'peach' : 'rose'}>{INSPECTION_LEVEL_LABEL[s.level]}</Badge> : <span className="text-xs text-slate-400">—</span>}
                    </div>
                  ))}
                </div>
                {r.note && <p className="mt-2 text-sm">Lưu ý: {r.note}</p>}
              </Card>
            )}

            {r.lines.length > 0 && (
              <Card className="p-4">
                <CardTitle className="mb-1 text-base">Dịch vụ / phụ tùng</CardTitle>
                {r.moneyInThousands && <p className="mb-2 text-xs text-slate-500">Phiếu ghi giá tắt theo nghìn đồng, đã tự nhân 1.000.</p>}
                <table className="m-cards w-full text-sm" data-testid="ocr-lines">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="py-1">Hạng mục</th>
                      <th>SL</th>
                      <th className="text-right">Đơn giá</th>
                      <th className="text-right">Thành tiền</th>
                      <th>Sản phẩm trong danh mục</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.lines.map((l, i) => {
                      const match = res.productMatches.find((m) => m.text === l.description);
                      return (
                        <tr key={i} className="border-t border-slate-100 align-top">
                          <td className="py-1.5 m-full" data-label="Hạng mục">
                            {l.group && <span className="text-xs text-slate-500">{l.group}: </span>}
                            {l.description}
                          </td>
                          <td data-label="SL">{l.quantity ?? ''}</td>
                          <td className="text-right" data-label="Đơn giá">{l.unitPrice ? fmtMoney(l.unitPrice) : ''}</td>
                          <td className="text-right" data-label="Thành tiền">{l.amount ? fmtMoney(l.amount) : ''}</td>
                          <td className="m-full" data-label="Sản phẩm">
                            {match?.matches.length ? (
                              <ul className="space-y-0.5 text-xs">
                                {match.matches.map((p) => (
                                  <li key={p.code}>
                                    <span className="font-mono text-slate-500">{p.code}</span> {p.name} · {fmtMoney(p.salePrice)}
                                    {p.totalStock !== null && <span className="text-slate-500"> · tồn {p.totalStock}</span>}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              ''
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {r.total ? <p className="mt-2 text-right font-semibold" data-testid="ocr-total">Tổng cộng: {fmtMoney(r.total)}</p> : null}
              </Card>
            )}

            {r.text && (
              <Card className="p-4">
                <CardTitle className="mb-2 text-base">Toàn bộ chữ AI đọc được</CardTitle>
                <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{r.text}</pre>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
