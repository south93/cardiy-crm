'use client';

import { Alert, Badge, Button, Dialog } from '@cardiy/ui';
import { FileSpreadsheet } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { fmtMoney } from '@/lib/crm';
import { moneyInput, newItem, type ItemDraft } from '@/lib/orders';

interface ImportLine {
  row: number;
  productId: string | null;
  code: string | null;
  kind: 'PHU_TUNG' | 'DICH_VU';
  name: string;
  fileName: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  discount: number;
  matched: 'code' | 'name' | 'fuzzy' | null;
}
interface ImportResult {
  fileName: string;
  lines: ImportLine[];
  issues: { row: number; level: 'error' | 'warning' | 'info'; message: string }[];
  summary: { rows: number; lines: number; matched: number; manual: number; total: number };
}

const MATCH: Record<NonNullable<ImportLine['matched']>, { label: string; tone: 'mint' | 'sky' | 'peach' }> = {
  code: { label: 'Khớp mã', tone: 'mint' },
  name: { label: 'Khớp tên', tone: 'mint' },
  fuzzy: { label: 'Gần đúng', tone: 'peach' },
};

/** Nút "Nhập từ Excel": đọc file dòng hàng (Tên sản phẩm, ĐVT, Giá bán, SL, Thành tiền…), xem trước rồi thêm vào hạng mục của đơn */
export function OrderLinesImport({ rows, onChange, section }: { rows: ItemDraft[]; onChange: (rows: ItemDraft[]) => void; section: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<ImportResult | null>(null);

  async function pick(file?: File) {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const form = new FormData();
      form.append('file', file);
      setRes(await api<ImportResult>('/orders/import-lines', { form }));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không đọc được file');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  function apply(replace: boolean) {
    if (!res) return;
    const drafts: ItemDraft[] = res.lines.map((l) => ({
      ...newItem(l.kind, section),
      productId: l.productId,
      code: l.code,
      name: l.name,
      unit: l.unit ?? '',
      quantity: String(l.quantity),
      unitPrice: moneyInput(l.unitPrice),
      discount: l.discount ? moneyInput(l.discount) : '',
    }));
    // Bỏ các dòng trống đang có sẵn trong đơn
    const kept = replace ? [] : rows.filter((r) => r.name.trim() || r.unitPrice);
    onChange([...kept, ...drafts]);
    setRes(null);
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={() => input.current?.click()} disabled={busy} data-testid="import-lines-btn">
        <FileSpreadsheet className="h-4 w-4" />
        {busy ? 'Đang đọc…' : 'Nhập từ Excel'}
      </Button>
      <input ref={input} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="import-lines-input" />
      {err && (
        <div className="w-full" data-testid="import-lines-error">
          <Alert>{err}</Alert>
        </div>
      )}
      <Dialog open={res !== null} onClose={() => setRes(null)} title={res ? `Nhập dòng hàng · ${res.fileName}` : ''} xwide>
        {res && (
          <div className="space-y-3" data-testid="import-lines-preview">
            <p className="text-sm text-slate-600">
              {res.summary.lines} dòng · khớp danh mục <b>{res.summary.matched}</b> · nhập tay <b>{res.summary.manual}</b> · tổng <b>{fmtMoney(res.summary.total)}</b>. Giá vốn, số lô trong file không dùng (giá vốn lấy theo kho khi giao xe).
            </p>
            {res.issues.length > 0 && (
              <details className="rounded-xl bg-peach-100/60 px-3 py-2 text-sm">
                <summary className="cursor-pointer">{res.issues.length} lưu ý khi đọc file</summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                  {res.issues.map((i, k) => (
                    <li key={k} className={i.level === 'error' ? 'text-rose-700' : ''}>
                      {i.row ? `Dòng ${i.row}: ` : ''}
                      {i.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="max-h-[26rem] overflow-auto rounded-xl border border-slate-100">
              <table className="m-cards w-full text-[13px]">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-2 py-2">Dòng</th>
                    <th className="px-2 py-2">Hạng mục</th>
                    <th className="px-2 py-2">Danh mục</th>
                    <th className="px-2 py-2 text-right">SL</th>
                    <th className="px-2 py-2 text-right">Đơn giá</th>
                    <th className="px-2 py-2 text-right">Giảm</th>
                    <th className="px-2 py-2 text-right">Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {res.lines.map((l) => (
                    <tr key={l.row} className="border-t border-slate-100 align-top" data-testid="import-line">
                      <td className="px-2 py-1.5 text-slate-400" data-label="Dòng">{l.row}</td>
                      <td className="px-2 py-1.5 m-full" data-label="Hạng mục">
                        {l.name}
                        {l.code && <span className="block font-mono text-[11px] text-slate-400">{l.code}</span>}
                        {l.matched && l.fileName !== l.name && <span className="block text-[11px] text-slate-400">Trong file: {l.fileName}</span>}
                      </td>
                      <td className="px-2 py-1.5" data-label="Danh mục">
                        {l.matched ? <Badge tone={MATCH[l.matched].tone}>{MATCH[l.matched].label}</Badge> : <Badge tone="slate">Nhập tay</Badge>}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums" data-label="SL">{l.quantity}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums" data-label="Đơn giá">{fmtMoney(l.unitPrice)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums" data-label="Giảm">{l.discount ? fmtMoney(l.discount) : ''}</td>
                      <td className="px-2 py-1.5 text-right font-medium tabular-nums" data-label="Thành tiền">{fmtMoney(Math.round(l.unitPrice * l.quantity) - l.discount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setRes(null)}>
                Huỷ
              </Button>
              {rows.some((r) => r.name.trim()) && (
                <Button variant="outline" onClick={() => apply(true)} data-testid="import-lines-replace">
                  Thay toàn bộ hạng mục
                </Button>
              )}
              <Button onClick={() => apply(false)} data-testid="import-lines-apply">
                Thêm {res.lines.length} dòng vào đơn
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
