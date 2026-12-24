'use client';

import { Alert, Button, Card, Dialog, Field, Input, Select, Spinner } from '@cardiy/ui';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ExportButton } from '@/components/export-button';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { fmtMoney } from '@/lib/crm';
import { moneyInput, parseMoney } from '@/lib/orders';

interface Supplier {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  taxCode: string | null;
  note: string | null;
  purchased: number;
  receipts: number;
  openingPayable: number;
  paid: number;
  balance: number;
}
/** Chưa phát sinh gì: không nợ đầu kỳ, chưa nhập hàng, chưa trả tiền */
const unused = (s: Supplier) => !s.openingPayable && !s.receipts && !s.paid && !s.balance;
type Show = '' | 'no' | 'het-no' | 'chua-gd';
const SHOW: Record<Show, (s: Supplier) => boolean> = { '': () => true, no: (s) => s.balance !== 0, 'het-no': (s) => s.balance === 0, 'chua-gd': unused };

const empty = { name: '', phone: '', address: '', taxCode: '', note: '', openingPayable: '' };

function Suppliers() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Supplier[] | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; v: typeof empty } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>('');
  // Chọn nhiều để xoá: chỉ chọn được NCC hết nợ
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{ tone: 'mint' | 'peach'; text: string } | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(() => api<Supplier[]>(`/suppliers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`).then(setRows), [q]);
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    setError(null);
    try {
      await api(edit.id ? `/suppliers/${edit.id}` : '/suppliers', { method: edit.id ? 'PATCH' : 'POST', body: { ...edit.v, openingPayable: parseMoney(edit.v.openingPayable) } });
      setEdit(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? (err.errors?.[0]?.message ?? err.message) : 'Không lưu được');
    }
  };
  const visible = rows?.filter(SHOW[show]) ?? [];
  const deletable = visible.filter((s) => s.balance === 0);
  // Chỉ tính các NCC đang hiện: đổi bộ lọc / tìm kiếm thì không xoá nhầm dòng không nhìn thấy
  const chosen = deletable.filter((s) => selected.has(s.id));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const remove = async (list: Supplier[]) => {
    const used = list.filter((s) => !unused(s)).length;
    const label = list.length === 1 ? `"${list[0]!.name}"` : `${list.length} nhà cung cấp đã chọn`;
    if (!list.length || !window.confirm(`Xoá ${label}?${used ? ` Có ${used} nhà cung cấp từng phát sinh giao dịch: phiếu nhập, phiếu chi cũ vẫn được giữ.` : ''}`)) return;
    setRemoving(true);
    try {
      const r = await api<{ deleted: number; skipped: { code: string; reason: string }[] }>('/suppliers/bulk-delete', { body: { ids: list.map((s) => s.id) } });
      setNotice({
        tone: r.skipped.length ? 'peach' : 'mint',
        text: `Đã xoá ${r.deleted} nhà cung cấp.` + (r.skipped.length ? ` Giữ lại ${r.skipped.length}: ${r.skipped.slice(0, 5).map((x) => `${x.code} (${x.reason})`).join(', ')}${r.skipped.length > 5 ? '…' : ''}` : ''),
      });
      setSelected(new Set());
      await load();
    } catch (e) {
      setNotice({ tone: 'peach', text: e instanceof ApiError ? e.message : 'Không xoá được' });
    } finally {
      setRemoving(false);
    }
  };
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => edit && setEdit({ ...edit, v: { ...edit.v, [k]: e.target.value } });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full md:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tên, SĐT, mã số thuế…" className="rounded-full bg-white/80 pl-10" aria-label="Tìm nhà cung cấp" />
        </div>
        <Select value={show} onChange={(e) => setShow(e.target.value as Show)} className="w-full rounded-full bg-white/80 md:w-56" aria-label="Lọc nhà cung cấp">
          <option value="">Tất cả{rows ? ` (${rows.length})` : ''}</option>
          <option value="no">Còn công nợ{rows ? ` (${rows.filter(SHOW.no).length})` : ''}</option>
          <option value="het-no">Không còn nợ{rows ? ` (${rows.filter(SHOW['het-no']).length})` : ''}</option>
          <option value="chua-gd">Chưa có giao dịch{rows ? ` (${rows.filter(SHOW['chua-gd']).length})` : ''}</option>
        </Select>
        <div className="flex-1" />
        <ExportButton<Supplier>
          filename="nha-cung-cap"
          sheetName="Nhà cung cấp"
          testId="export-suppliers"
          rows={visible}
          columns={[
            { header: 'Mã NCC', value: (s) => s.code },
            { header: 'Tên nhà cung cấp', value: (s) => s.name },
            { header: 'Số điện thoại', value: (s) => s.phone ?? '' },
            { header: 'Mã số thuế', value: (s) => s.taxCode ?? '' },
            { header: 'Địa chỉ', value: (s) => s.address ?? '' },
            { header: 'Số phiếu nhập', value: (s) => s.receipts },
            { header: 'Đã nhập', value: (s) => s.purchased },
            { header: 'Nợ đầu kỳ', value: (s) => s.openingPayable },
            { header: 'Đã trả', value: (s) => s.paid },
            { header: 'Còn nợ', value: (s) => s.balance },
            { header: 'Ghi chú', value: (s) => s.note ?? '' },
          ]}
        />
        <Button onClick={() => (setEdit({ id: null, v: empty }), setError(null))} data-testid="add-supplier">
          <Plus className="h-4 w-4" />
          Thêm nhà cung cấp
        </Button>
      </div>
      {notice && (
        <Alert tone={notice.tone}>
          <span data-testid="supplier-notice">{notice.text}</span>
        </Alert>
      )}
      {chosen.length > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-brand-600 px-4 py-2.5 text-sm text-white shadow" data-testid="supplier-bulk-bar">
          <span className="font-medium">Đã chọn {chosen.length}</span>
          <button type="button" className="underline-offset-2 hover:underline" onClick={() => setSelected(new Set())}>
            Bỏ chọn
          </button>
          <div className="flex-1" />
          <Button variant="outline" className="border-white/40 bg-white text-rose-600 hover:bg-rose-50" disabled={removing} onClick={() => void remove(chosen)} data-testid="supplier-bulk-delete">
            <Trash2 className="h-4 w-4" />
            Xoá đã chọn
          </Button>
        </div>
      )}
      {deletable.length > 0 && (
        <label className="flex w-fit cursor-pointer items-center gap-2 px-5 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={chosen.length === deletable.length}
            onChange={() => setSelected(new Set(chosen.length === deletable.length ? [] : deletable.map((s) => s.id)))}
            className="h-4 w-4 accent-brand-600"
            data-testid="supplier-select-all"
          />
          Chọn tất cả nhà cung cấp không còn nợ ({deletable.length})
        </label>
      )}
      <Card className="overflow-x-auto">
        {!rows ? (
          <div className="grid place-items-center p-10">
            <Spinner className="h-6 w-6 text-brand-600" />
          </div>
        ) : (
          <table className="m-cards w-full text-sm" data-testid="supplier-table">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3 font-semibold">Nhà cung cấp</th>
                <th className="px-3 py-3 font-semibold">Liên hệ</th>
                <th className="px-3 py-3 text-right font-semibold">Đã nhập</th>
                <th className="px-3 py-3 text-right font-semibold">Còn nợ</th>
                <th className="w-24" />
              </tr>
            </thead>
            <tbody>
              {visible.map((s) => (
                <tr key={s.id} className="border-b border-slate-50 last:border-0" data-testid="supplier-row">
                  <td className="px-5 py-3">
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${s.name}`}
                        title={s.balance ? 'Còn công nợ: không xoá được' : undefined}
                        disabled={s.balance !== 0}
                        checked={s.balance === 0 && selected.has(s.id)}
                        onChange={() => toggle(s.id)}
                        className="mt-1 h-4 w-4 shrink-0 accent-brand-600 disabled:opacity-30"
                      />
                      <div className="min-w-0">
                        <div className="font-medium">{s.name}</div>
                        <div className="text-xs text-slate-500">
                          {s.code}
                          {s.taxCode && ` · MST ${s.taxCode}`}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td data-label="Liên hệ" className="px-3 py-3 text-slate-600">
                    {s.phone ?? '—'}
                    {s.address && <div className="text-xs text-slate-500">{s.address}</div>}
                  </td>
                  <td data-label="Đã nhập" className="px-3 py-3 text-right">
                    <div className="tabular-nums">{fmtMoney(s.purchased)}</div>
                    <div className="text-xs text-slate-500">{s.receipts} phiếu nhập</div>
                  </td>
                  <td data-label="Còn nợ" className={`px-3 py-3 text-right font-semibold tabular-nums ${s.balance > 0 ? 'text-rose-600' : 'text-slate-400'}`} data-testid="supplier-balance">
                    {s.balance ? fmtMoney(s.balance) : '—'}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex justify-end gap-1">
                    <button type="button" aria-label={`Sửa ${s.name}`} onClick={() => (setEdit({ id: s.id, v: { name: s.name, phone: s.phone ?? '', address: s.address ?? '', taxCode: s.taxCode ?? '', note: s.note ?? '', openingPayable: moneyInput(s.openingPayable) } }), setError(null))} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
                      <Pencil className="h-4 w-4" />
                    </button>
                    {s.balance === 0 && (
                      <button type="button" aria-label={`Xoá ${s.name}`} disabled={removing} onClick={() => void remove([s])} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                    </div>
                  </td>
                </tr>
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-slate-500">
                    {q || show ? 'Không tìm thấy.' : 'Chưa có nhà cung cấp.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </Card>
      <Dialog
        open={edit !== null}
        onClose={() => setEdit(null)}
        title={edit?.id ? 'Sửa nhà cung cấp' : 'Thêm nhà cung cấp'}
        footer={
          <>
            <Button variant="outline" onClick={() => setEdit(null)}>
              Huỷ
            </Button>
            <Button type="submit" form="supplier-form" data-testid="save-supplier">
              Lưu
            </Button>
          </>
        }
      >
        {edit && (
          <form id="supplier-form" onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            {error && <Alert className="sm:col-span-2">{error}</Alert>}
            <Field label="Tên nhà cung cấp" className="sm:col-span-2">{(id) => <Input id={id} required value={edit.v.name} onChange={set('name')} autoFocus />}</Field>
            <Field label="Số điện thoại">{(id) => <Input id={id} value={edit.v.phone} onChange={set('phone')} />}</Field>
            <Field label="Mã số thuế">{(id) => <Input id={id} value={edit.v.taxCode} onChange={set('taxCode')} />}</Field>
            <Field label="Địa chỉ" className="sm:col-span-2">{(id) => <Input id={id} value={edit.v.address} onChange={set('address')} />}</Field>
            <Field label="Nợ đầu kỳ (còn nợ NCC lúc bắt đầu dùng hệ thống)" className="sm:col-span-2">
              {(id) => <Input id={id} inputMode="numeric" value={edit.v.openingPayable} onChange={(e) => setEdit({ ...edit, v: { ...edit.v, openingPayable: moneyInput(parseMoney(e.target.value)) } })} placeholder="0" />}
            </Field>
            <Field label="Ghi chú" className="sm:col-span-2">{(id) => <Input id={id} value={edit.v.note} onChange={set('note')} />}</Field>
          </form>
        )}
      </Dialog>
    </div>
  );
}

export default function SuppliersPage() {
  return (
    <RequirePermission permission="purchase.manage">
      <Suppliers />
    </RequirePermission>
  );
}
