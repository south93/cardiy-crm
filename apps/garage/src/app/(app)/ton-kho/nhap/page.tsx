'use client';

import { Alert, Badge, Button, Card, CardTitle, Input, Select, Spinner } from '@cardiy/ui';
import { CheckCircle2, ChevronLeft, Download, FileUp, Info, TriangleAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/crm';
import { fmtQty } from '@/lib/inventory';

interface Line {
  row: number;
  productId: string;
  code: string;
  name: string;
  branchId: string;
  quantity: number;
  unitCost: number | null;
  lotNo: string | null;
  mfg: string | null;
  tire: boolean;
}
interface Issue { row: number; level: 'error' | 'warning' | 'info'; message: string }
interface Preview {
  fileName: string;
  summary: { rows: number; lines: number; products: number; quantity: number; withLotDate: number; branches: number; skipped: number };
  branches: { id: string; code: string; name: string }[];
  lines: Line[];
  issues: Issue[];
  totalIssues: number;
}

const LEVEL = {
  error: { tone: 'rose' as const, label: 'Bỏ qua', icon: XCircle },
  warning: { tone: 'peach' as const, label: 'Cần xem lại', icon: TriangleAlert },
  info: { tone: 'sky' as const, label: 'Thông tin', icon: Info },
};
const MAX_LINES = 300;

/** File mẫu (CSV UTF-8, mở bằng Excel) */
function downloadTemplate() {
  const rows = [
    'Mã hàng,Tên hàng,Số lượng,Giá vốn,Số lô,Lô date,Chi nhánh',
    'SP000001,,4,1250000,,2625,',
    ',Dầu máy 4L (ví dụ),10,320000,L01,15/06/2025,',
    ',Ắc quy 45Ah (ví dụ),2,900000,,06/2025,CN2',
  ];
  const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mau-nhap-ton-kho.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function StockImport() {
  const params = useSearchParams();
  const { me, can } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  // Nhà cung cấp + số hoá đơn: có chọn thì phiếu nhập vào công nợ NCC (chi tiết từng mặt hàng)
  const [suppliers, setSuppliers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [refNo, setRefNo] = useState('');
  useEffect(() => {
    api<{ id: string; code: string; name: string }[]>('/suppliers/options').then(setSuppliers, () => setSuppliers([]));
  }, []);
  const [branchId, setBranchId] = useState(params.get('cn') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<{ id: string; code: string; branch: string }[] | null>(null);
  useEffect(() => {
    if (!branchId && me?.branches.length) setBranchId(me.branches[0]!.id);
  }, [me, branchId]);

  const upload = async (file: File) => {
    setError(null);
    setPreview(null);
    setDone(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      setPreview(await api<Preview>(`/stock-documents/import-preview?branchId=${branchId}`, { form }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Không đọc được file');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  /** Xác nhận: mỗi chi nhánh một (hoặc vài, tối đa 300 dòng) phiếu nhập kho */
  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const created: { id: string; code: string; branch: string }[] = [];
    try {
      for (const b of preview.branches) {
        const lines = preview.lines.filter((l) => l.branchId === b.id);
        for (let i = 0; i < lines.length; i += MAX_LINES) {
          const r = await api<{ id: string; code: string }>('/stock-documents', {
            body: {
              type: 'NHAP',
              branchId: b.id,
              supplierId: supplierId || null,
              refNo: refNo.trim() || null,
              note: `Nhập tồn kho từ file ${preview.fileName}`.slice(0, 1000),
              lines: lines.slice(i, i + MAX_LINES).map((l) => ({
                productId: l.productId,
                quantity: l.quantity,
                ...(l.unitCost !== null ? { unitCost: l.unitCost } : {}),
                ...(l.lotNo ? { lotNo: l.lotNo } : {}),
                ...(l.mfg ? { mfg: l.mfg } : {}),
              })),
            },
          });
          created.push({ ...r, branch: b.name });
        }
      }
      setDone(created);
      setPreview(null);
    } catch (e) {
      setError(
        (e instanceof ApiError ? (e.errors?.[0]?.message ?? e.message) : 'Nhập không thành công') +
          (created.length ? ` (đã tạo ${created.map((c) => c.code).join(', ')} trước khi lỗi)` : ''),
      );
      if (created.length) setDone(created);
    } finally {
      setBusy(false);
    }
  };

  const branchName = (id: string) => preview?.branches.find((b) => b.id === id)?.name ?? '';
  const s = preview?.summary;

  return (
    <div className="space-y-4" data-testid="stock-import">
      <Link href="/ton-kho" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600">
        <ChevronLeft className="h-4 w-4" />
        Tồn kho
      </Link>
      <Card className="p-5 lg:p-6">
        <CardTitle>Nhập tồn kho từ file Excel / CSV</CardTitle>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>
            Cột cần có: <b>Mã hàng</b> (hoặc <b>Tên hàng</b> đúng như danh mục), <b>Số lượng</b>. Nên có: <b>Giá vốn</b>, <b>Số lô</b>, <b>Lô date</b>, <b>Chi nhánh</b> (mã
            CN1, CN2… nếu một file cho nhiều kho).
          </li>
          <li>
            <b>Lô date</b>: lốp ghi <b>tuần/năm theo mã DOT</b> (VD <i>2625</i> = tuần 26 năm 2025; số lô để trống sẽ lấy theo DOT). Hàng khác ghi <b>ngày/tháng/năm</b> (
            <i>15/06/2025</i>) hoặc <b>tháng/năm</b> (<i>06/2025</i>).
          </li>
          <li>Xem trước chưa ghi gì. Bấm Xác nhận để tạo <b>phiếu nhập kho</b> (mỗi chi nhánh một phiếu), tồn tăng và lô được ghi như nhập hàng bình thường.</li>
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {(me?.branches.length ?? 0) > 1 && (
            <Select value={branchId} onChange={(e) => (setBranchId(e.target.value), setPreview(null))} className="w-auto rounded-full bg-white/80" aria-label="Nhập vào kho">
              {me!.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  Nhập vào kho {b.name}
                </option>
              ))}
            </Select>
          )}
          <input ref={input} type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden data-testid="stock-import-file" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
          <Button onClick={() => input.current?.click()} disabled={busy || !branchId}>
            {busy && !preview ? <Spinner /> : <FileUp className="h-4 w-4" />}
            Chọn file CSV / Excel
          </Button>
          <Button variant="outline" onClick={downloadTemplate}>
            <Download className="h-4 w-4" />
            Tải file mẫu
          </Button>
          {preview && <span className="text-sm text-slate-500">{preview.fileName}</span>}
        </div>
      </Card>

      {error && <Alert>{error}</Alert>}

      {done && (
        <Alert tone="mint">
          <span className="flex items-center gap-2 font-medium" data-testid="stock-import-result">
            <CheckCircle2 className="h-4 w-4" />
            Đã tạo {done.length} phiếu nhập kho:{' '}
            {done.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ', '}
                <Link href={`/ton-kho/phieu/${d.id}`} className="underline">
                  {d.code}
                </Link>{' '}
                ({d.branch})
              </span>
            ))}
          </span>
          <Link href="/ton-kho?tab=lo" className="mt-1 inline-block underline">
            Xem tồn theo lô
          </Link>
        </Alert>
      )}

      {preview && s && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="stock-import-summary">
            {[
              ['Dòng nhập được', s.lines, 'text-mint-700'],
              ['Sản phẩm', s.products, 'text-slate-800'],
              ['Tổng số lượng', s.quantity, 'text-slate-800'],
              ['Dòng có lô date', s.withLotDate, 'text-sky-700'],
              ['Dòng bỏ qua', s.skipped, 'text-rose-700'],
            ].map(([label, value, tone]) => (
              <div key={label as string} className="rounded-2xl border border-slate-100 bg-white p-4">
                <div className={`text-2xl font-semibold ${tone}`}>{fmtQty(value as number)}</div>
                <div className="mt-0.5 text-xs text-slate-500">{label}</div>
              </div>
            ))}
          </div>

          {preview.totalIssues > 0 && (
            <Card className="p-4 lg:p-5">
              <CardTitle className="mb-3">Vấn đề phát hiện ({preview.totalIssues})</CardTitle>
              <div className="max-h-72 overflow-y-auto rounded-2xl border border-slate-100">
                <table className="w-full text-sm" data-testid="stock-import-issues">
                  <tbody>
                    {preview.issues.map((i, idx) => {
                      const L = LEVEL[i.level];
                      return (
                        <tr key={idx} className="border-b border-slate-50 last:border-0">
                          <td className="w-20 px-3 py-2 text-xs text-slate-500">Dòng {i.row}</td>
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
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="max-h-[480px] overflow-auto">
              <table className="m-cards w-full text-sm" data-testid="stock-import-lines">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3 font-semibold">Sản phẩm</th>
                    <th className="px-3 py-3 font-semibold">Kho</th>
                    <th className="px-3 py-3 text-right font-semibold">Số lượng</th>
                    <th className="px-3 py-3 text-right font-semibold">Giá vốn</th>
                    <th className="px-3 py-3 font-semibold">Số lô</th>
                    <th className="px-4 py-3 font-semibold">Lô date</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map((l) => (
                    <tr key={l.row} className="border-b border-slate-50 last:border-0">
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{l.name}</div>
                        <div className="font-mono text-xs text-slate-500">
                          {l.code} · dòng {l.row}
                        </div>
                      </td>
                      <td data-label="Kho" className="px-3 py-2.5 text-slate-600">{branchName(l.branchId)}</td>
                      <td data-label="Số lượng" className="px-3 py-2.5 text-right tabular-nums">{fmtQty(l.quantity)}</td>
                      <td data-label="Giá vốn" className="px-3 py-2.5 text-right tabular-nums">{l.unitCost === null ? <span className="text-slate-400">giá vốn hiện tại</span> : fmtMoney(l.unitCost)}</td>
                      <td data-label="Số lô" className="px-3 py-2.5 font-mono text-xs">{l.lotNo ?? '—'}</td>
                      <td data-label="Lô date" className="px-4 py-2.5">
                        {l.mfg ? (
                          <>
                            {l.mfg} <span className="text-xs text-slate-500">{l.tire ? '(DOT tuần/năm)' : ''}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="space-y-3 p-4" data-testid="stock-import-supplier">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700">Nhà cung cấp</span>
                <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label="Nhà cung cấp">
                  <option value="">— Không ghi (tồn đầu kỳ / chuyển kho) —</option>
                  {suppliers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700">Số hoá đơn NCC</span>
                <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={60} aria-label="Số hoá đơn NCC" placeholder="VD: 0012345" />
              </label>
            </div>
            <p className="text-xs text-slate-500">
              {supplierId
                ? 'Phiếu nhập sẽ cộng vào công nợ nhà cung cấp này, xem chi tiết từng mặt hàng ở Thu chi & công nợ → Công nợ NCC.'
                : 'Không chọn nhà cung cấp: chỉ cộng tồn kho, không tính công nợ (dùng cho tồn đầu kỳ).'}
              {supplierId && !can('cost.view') && ' Bạn không có quyền giá nhập nên công nợ tính theo giá vốn hiện có; hoá đơn có giá khác thì nhờ quản lý / chủ garage nhập.'}
            </p>
          </Card>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <span className="text-xs text-slate-500">Dòng "Bỏ qua" không được nhập. Sản phẩm có số lô / lô date sẽ chuyển sang quản lý theo lô.</span>
            <Button onClick={() => void commit()} disabled={busy || !preview.lines.length} data-testid="stock-import-commit">
              {busy && <Spinner />}
              Xác nhận nhập {preview.lines.length} dòng
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export default function StockImportPage() {
  return (
    <RequirePermission permission="inventory.manage">
      <Suspense>
        <StockImport />
      </Suspense>
    </RequirePermission>
  );
}
