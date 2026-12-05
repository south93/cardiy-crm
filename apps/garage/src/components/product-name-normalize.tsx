'use client';

import { Alert, Button, Dialog, Spinner } from '@cardiy/ui';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface Suggestion {
  id: string;
  code: string;
  name: string;
  suggested: string;
}

/**
 * Chuẩn hoá tên sản phẩm: xem trước tên cũ → tên mới (viết hoa chữ đầu, giữ size / mã / hãng),
 * sửa tay từng dòng hoặc bỏ chọn, rồi áp dụng một lần.
 */
export function ProductNameNormalize({ open, onClose, onDone, categoryId }: { open: boolean; onClose: () => void; onDone: (renamed: number) => void; categoryId?: string }) {
  const [data, setData] = useState<{ total: number; changes: number; items: Suggestion[] } | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setData(null);
    setError(null);
    setSkip(new Set());
    api<{ total: number; changes: number; items: Suggestion[] }>(`/products/name-suggestions${categoryId ? `?categoryId=${categoryId}` : ''}`).then(
      (r) => {
        setData(r);
        setNames(Object.fromEntries(r.items.map((i) => [i.id, i.suggested])));
      },
      (e) => setError(e instanceof ApiError ? e.message : 'Không tải được danh sách'),
    );
  }, [open, categoryId]);

  const chosen = data?.items.filter((i) => !skip.has(i.id) && names[i.id]?.trim() && names[i.id]!.trim() !== i.name) ?? [];
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ renamed: number }>('/products/rename', { body: { items: chosen.map((i) => ({ id: i.id, name: names[i.id]!.trim() })) } });
      onDone(r.renamed);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? (e.errors?.[0]?.message ?? e.message) : 'Không lưu được');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Chuẩn hoá tên sản phẩm"
      wide
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button onClick={() => void apply()} disabled={busy || !chosen.length} data-testid="apply-normalize">
            {busy && <Spinner />}
            Áp dụng {chosen.length} tên
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="normalize-dialog">
        <p className="text-sm text-slate-600">
          Viết hoa chữ đầu, còn lại viết thường; <b>giữ nguyên</b> size / mã có số (185/65R15, 8PR, 5W-30), chữ viết tắt (TL, XM, GS) và tên hãng (Michelin, Toyota…). Sửa tay ô
          nào chưa đúng, bỏ chọn dòng không muốn đổi. Đơn cũ giữ tên lúc bán; đơn mới dùng tên mới.
        </p>
        {error && <Alert>{error}</Alert>}
        {!data ? (
          !error && <Spinner className="m-6 text-brand-600" />
        ) : !data.items.length ? (
          <Alert tone="mint">Tất cả {data.total.toLocaleString('vi-VN')} sản phẩm đã đúng chuẩn.</Alert>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>
                <b>{data.changes.toLocaleString('vi-VN')}</b> / {data.total.toLocaleString('vi-VN')} sản phẩm cần chuẩn hoá
                {data.changes > data.items.length && ` (hiện ${data.items.length} đầu tiên)`}
              </span>
              <button type="button" className="text-brand-600 hover:underline" onClick={() => setSkip(new Set())}>
                Chọn tất cả
              </button>
              <button type="button" className="text-slate-500 hover:underline" onClick={() => setSkip(new Set(data.items.map((i) => i.id)))}>
                Bỏ chọn tất cả
              </button>
            </div>
            <ul className="max-h-[55vh] divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-100">
              {data.items.map((i) => (
                <li key={i.id} className="flex items-start gap-3 px-3 py-2" data-testid="normalize-row">
                  <input
                    type="checkbox"
                    aria-label={`Đổi tên ${i.code}`}
                    className="mt-2 h-4 w-4 accent-brand-600"
                    checked={!skip.has(i.id)}
                    onChange={(e) => setSkip((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.delete(i.id);
                      else n.add(i.id);
                      return n;
                    })}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs text-slate-500">
                      <span className="font-mono">{i.code}</span> · <span className="line-through decoration-slate-300">{i.name}</span>
                    </div>
                    <input
                      aria-label={`Tên mới ${i.code}`}
                      value={names[i.id] ?? ''}
                      onChange={(e) => setNames((m) => ({ ...m, [i.id]: e.target.value }))}
                      maxLength={200}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
                    />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}
