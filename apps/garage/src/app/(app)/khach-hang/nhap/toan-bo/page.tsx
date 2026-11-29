'use client';

import { Alert, Badge, Button, Card, CardTitle, Spinner } from '@cardiy/ui';
import { CheckCircle2, ChevronLeft, Circle, Download, FileUp, Info, Loader2, TriangleAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RequirePermission } from '@/components/require-permission';
import { api, apiBlob, ApiError } from '@/lib/api';

type Level = 'error' | 'warning' | 'info';
interface Issue {
  sheet: string;
  row: number;
  level: Level;
  message: string;
}
interface Counts {
  suppliers: number;
  customers: number;
  customersMerged: number;
  vehicles: number;
  products: number;
  lotProducts: number;
  lots: number;
  orders: number;
  orderItems: number;
  openOrders: number;
  cashEntries: number;
  bookings: number;
  calls: number;
}
interface Step {
  step: string;
  label: string;
  status: 'CHO' | 'DANG' | 'XONG';
  created: number;
  skipped: number;
}
interface LegacyImport {
  id: string;
  status: 'XEM_TRUOC' | 'DANG_NHAP' | 'XONG' | 'LOI';
  fileName: string;
  summary: { counts: Counts; errors: number; warnings: number };
  steps: Step[];
  error: string | null;
  issueCount: number;
  issues: Issue[];
  finishedAt: string | null;
}

const LEVEL = {
  error: { tone: 'rose' as const, label: 'Bỏ qua', icon: XCircle },
  warning: { tone: 'peach' as const, label: 'Cần xem lại', icon: TriangleAlert },
  info: { tone: 'sky' as const, label: 'Thông tin', icon: Info },
};
const n = (v: number) => v.toLocaleString('vi-VN');

function Stat({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4">
      <div className="text-2xl font-semibold text-slate-800">{n(value)}</div>
      <div className="mt-0.5 text-xs text-slate-500">{label}</div>
      {note && <div className="mt-0.5 text-[11px] text-slate-400">{note}</div>}
    </div>
  );
}

function FullImport() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [x, setX] = useState<LegacyImport | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api<LegacyImport | null>('/imports/appsheet-full/latest')
      .then((r) => setX(r && r.status !== 'XEM_TRUOC' ? r : null))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  // Đang nhập: hỏi tiến độ mỗi 2 giây
  const refresh = useCallback(async (id: string) => setX(await api<LegacyImport>(`/imports/appsheet-full/${id}`)), []);
  useEffect(() => {
    if (x?.status !== 'DANG_NHAP') return;
    const t = setInterval(() => void refresh(x.id).catch(() => undefined), 2000);
    return () => clearInterval(t);
  }, [x?.status, x?.id, refresh]);

  const upload = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      setX(await api<LegacyImport>('/imports/appsheet-full/preview', { form }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Không đọc được file');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const commit = async () => {
    if (!x) return;
    if (!window.confirm('Nhập toàn bộ dữ liệu AppSheet vào CRM? Việc này chạy vài phút; nhập lại cùng file không tạo trùng.')) return;
    setBusy(true);
    setError(null);
    try {
      setX(await api<LegacyImport>(`/imports/appsheet-full/${x.id}/commit`, { method: 'POST' }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Không bắt đầu nhập được');
    } finally {
      setBusy(false);
    }
  };

  const downloadIssues = async () => {
    if (!x) return;
    try {
      const url = URL.createObjectURL(await apiBlob(`/imports/appsheet-full/${x.id}/issues.csv`));
      const a = document.createElement('a');
      a.href = url;
      a.download = `van-de-nhap-appsheet.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Không tải được danh sách vấn đề');
    }
  };

  const c = x?.summary.counts;
  const running = x?.status === 'DANG_NHAP';

  return (
    <div className="space-y-4" data-testid="full-import">
      <Link href="/khach-hang/nhap" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600">
        <ChevronLeft className="h-4 w-4" />
        Nhập dữ liệu
      </Link>

      <Card className="p-5 lg:p-6">
        <CardTitle>Nhập toàn bộ dữ liệu AppSheet</CardTitle>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>
            Trên Google Sheets của AppSheet: <b>Tệp → Tải xuống → Microsoft Excel (.xlsx)</b> (cả file, đủ các sheet).
          </li>
          <li>
            Nhập: nhà cung cấp, khách hàng, xe, sản phẩm, tồn kho & lô, toàn bộ đơn hàng, phiếu thu chi, lịch hẹn sắp tới, cuộc gọi còn mở. <b>Không nhập</b> tài khoản người dùng / mật khẩu (sheet
            USER) và các sheet báo cáo.
          </li>
          <li>
            Đơn cũ ghi là <b>đã giao, đã thu đủ</b>, không trừ kho, không tích điểm, không tạo nhắc lịch. Công nợ khách / NCC lấy theo số <b>còn lại</b> trên AppSheet; phiếu thu chi cũ chỉ để xem lịch
            sử sổ quỹ.
          </li>
          <li>Chi nhánh CN5 gộp vào CN1; CN6–CN11 bỏ qua.</li>
        </ol>
        {!running && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input ref={input} type="file" accept=".xlsx" hidden data-testid="full-import-file" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            <Button onClick={() => input.current?.click()} disabled={busy || !loaded}>
              {busy ? <Spinner /> : <FileUp className="h-4 w-4" />}
              Chọn file .xlsx
            </Button>
            {busy && <span className="text-sm text-slate-500">Đang xử lý (khoảng 10–30 giây)…</span>}
            {x && !busy && (
              <span className="text-sm text-slate-500">
                {x.fileName}
                {x.status === 'XONG' ? ' · đã nhập xong (chọn file khác nếu cần nhập lại; dữ liệu đã có không bị tạo trùng)' : ''}
              </span>
            )}
          </div>
        )}
      </Card>

      {error && <Alert>{error}</Alert>}

      {x && c && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="full-import-summary">
            <Stat label="Khách hàng mới" value={c.customers} note={c.customersMerged ? `${n(c.customersMerged)} dòng gộp do trùng SĐT` : undefined} />
            <Stat label="Xe" value={c.vehicles} />
            <Stat label="Nhà cung cấp" value={c.suppliers} />
            <Stat label="Sản phẩm, dịch vụ" value={c.products} note={`${n(c.lotProducts)} quản lý theo lô · ${n(c.lots)} lô còn hàng`} />
            <Stat label="Đơn hàng cũ" value={c.orders} note={`${n(c.orderItems)} dòng · ${n(c.openOrders)} đơn đang mở`} />
            <Stat label="Phiếu thu chi cũ" value={c.cashEntries} />
            <Stat label="Lịch hẹn sắp tới" value={c.bookings} />
            <Stat label="Cuộc gọi còn mở" value={c.calls} />
          </div>

          {x.status !== 'XEM_TRUOC' && (
            <Card className="p-4 lg:p-5">
              <CardTitle className="mb-3">Tiến độ</CardTitle>
              <ul className="space-y-1.5 text-sm" data-testid="full-import-steps">
                {x.steps.map((s) => (
                  <li key={s.step} className="flex items-center gap-2">
                    {s.status === 'XONG' ? (
                      <CheckCircle2 className="h-4 w-4 text-mint-600" />
                    ) : s.status === 'DANG' ? (
                      <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
                    ) : (
                      <Circle className="h-4 w-4 text-slate-300" />
                    )}
                    <span className="flex-1">{s.label}</span>
                    {s.status === 'XONG' && (
                      <span className="text-xs text-slate-500 tabular-nums">
                        tạo {n(s.created)}
                        {s.skipped ? ` · bỏ qua / đã có ${n(s.skipped)}` : ''}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {x.status === 'XONG' && (
                <Alert tone="mint" className="mt-3">
                  <span className="flex items-center gap-2 font-medium" data-testid="full-import-done">
                    <CheckCircle2 className="h-4 w-4" />
                    Đã nhập xong dữ liệu AppSheet. Từ nay nhập mới trực tiếp trên CRM.
                  </span>
                </Alert>
              )}
              {x.status === 'LOI' && (
                <div className="mt-3 space-y-2">
                  <Alert>{x.error ?? 'Nhập bị lỗi'}</Alert>
                  <Button onClick={() => void commit()} disabled={busy}>
                    {busy && <Spinner />}
                    Nhập tiếp các bước còn lại
                  </Button>
                </div>
              )}
            </Card>
          )}

          <Card className="p-4 lg:p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <CardTitle className="mr-auto">
                Vấn đề phát hiện ({n(x.issueCount)}) · {n(x.summary.errors)} bỏ qua · {n(x.summary.warnings)} cần xem lại
              </CardTitle>
              <Button variant="outline" className="px-3 py-1.5 text-xs" onClick={() => void downloadIssues()}>
                <Download className="h-3.5 w-3.5" />
                Tải đủ danh sách (Excel)
              </Button>
            </div>
            <div className="max-h-96 overflow-y-auto rounded-2xl border border-slate-100">
              <table className="w-full text-sm" data-testid="full-import-issues">
                <tbody>
                  {x.issues.map((i, idx) => {
                    const L = LEVEL[i.level];
                    return (
                      <tr key={idx} className="border-b border-slate-50 last:border-0">
                        <td className="w-40 px-3 py-2 text-xs text-slate-500">
                          {i.sheet}
                          {i.row ? ` · dòng ${i.row}` : ''}
                        </td>
                        <td className="w-32 px-2 py-2">
                          <Badge tone={L.tone}>
                            <L.icon className="h-3 w-3" />
                            {L.label}
                          </Badge>
                        </td>
                        <td className="px-2 py-2">{i.message}</td>
                      </tr>
                    );
                  })}
                  {!x.issues.length && (
                    <tr>
                      <td className="p-6 text-center text-slate-500">Không có vấn đề cần xem</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {x.status === 'XEM_TRUOC' && (
            <Card className="flex flex-wrap items-center gap-3 p-4 lg:p-5">
              <Button onClick={() => void commit()} disabled={busy} data-testid="full-import-commit">
                {busy && <Spinner />}
                Xác nhận nhập toàn bộ
              </Button>
              <span className="text-xs text-slate-500">Dòng &quot;Bỏ qua&quot; sẽ không được nhập. Dòng &quot;Cần xem lại&quot; vẫn nhập, bạn sửa sau.</span>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export default function FullImportPage() {
  return (
    <RequirePermission permission="data.import">
      <FullImport />
    </RequirePermission>
  );
}
