'use client';

import { Alert, Button, Card, CardTitle, Field, Input, Select, Spinner } from '@cardiy/ui';
import { ChevronLeft, CopyPlus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { ProductPicker } from '@/components/product-picker';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/crm';
import { DOC_TYPES, fmtMfg, fmtQty, lotMfgHint, type DocType, type ProductRow } from '@/lib/inventory';
import { moneyInput, parseMoney, parseQty } from '@/lib/orders';

interface Line {
  /** Khoá dòng: phiếu nhập cho một sản phẩm nhiều dòng (mỗi dòng một lô) */
  key: string;
  product: ProductRow;
  qty: string;
  cost: string;
  lotNo?: string;
  /** Lô date: lốp "2625" (tuần/năm DOT), hàng khác "15/06/2025" hoặc "06/2025" */
  mfg?: string;
}
let seq = 0;
const lineKey = () => `l${++seq}`;

const cell = 'h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm text-right outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100';

function NewDoc() {
  const params = useSearchParams();
  const router = useRouter();
  const { me, can } = useAuth();
  const type = (['NHAP', 'CHUYEN', 'DIEU_CHINH'].includes(params.get('loai') ?? '') ? params.get('loai') : 'NHAP') as DocType;
  const [branchId, setBranchId] = useState(params.get('cn') ?? '');
  const [toBranchId, setToBranchId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [suppliers, setSuppliers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [refNo, setRefNo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!branchId && me?.branches.length) setBranchId(me.branches[0]!.id);
  }, [me, branchId]);
  useEffect(() => {
    // Ai lập được phiếu nhập (thủ kho, quản lý chi nhánh có quyền giá nhập, chủ garage) đều chọn được NCC để vào công nợ
    if (type === 'NHAP' && (can('inventory.manage') || can('purchase.manage') || can('cost.view'))) api<{ id: string; code: string; name: string }[]>('/suppliers/options').then(setSuppliers, () => setSuppliers([]));
  }, [type, can]);
  // Đổi chi nhánh: tồn hiện tại của các dòng (kiểm kê) phải tải lại theo kho mới
  useEffect(() => setLines([]), [branchId]);

  const add = (p: ProductRow) => {
    if (lines.some((l) => l.product.id === p.id)) return;
    setLines([...lines, { key: lineKey(), product: p, qty: type === 'DIEU_CHINH' ? String(p.stock ?? 0) : '1', cost: moneyInput(p.costPrice ?? 0) }]);
  };
  const set = (key: string, patch: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** Phiếu nhập: thêm một lô khác của cùng sản phẩm ngay dưới dòng đang có */
  const addLot = (l: Line) => {
    const i = lines.findIndex((x) => x.key === l.key);
    setLines([...lines.slice(0, i + 1), { key: lineKey(), product: l.product, qty: '1', cost: l.cost }, ...lines.slice(i + 1)]);
  };
  // Giá nhập chỉ chủ garage / quản lý ghi; người khác nhập hàng theo giá vốn hiện có
  const costOk = can('cost.view');
  const total = lines.reduce((s, l) => s + Math.round((parseQty(l.qty) ?? 0) * parseMoney(l.cost)), 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>('/stock-documents', {
        body: {
          type,
          branchId,
          toBranchId: type === 'CHUYEN' ? toBranchId : null,
          supplierId: supplierId || null,
          refNo: refNo || null,
          note: note || null,
          lines: lines.map((l) =>
            type === 'DIEU_CHINH'
              ? { productId: l.product.id, countedQty: l.qty.replace(',', '.') }
              : {
                  productId: l.product.id,
                  quantity: l.qty.replace(',', '.'),
                  ...(type === 'NHAP'
                    ? { ...(costOk ? { unitCost: parseMoney(l.cost) } : {}), ...(l.lotNo?.trim() ? { lotNo: l.lotNo.trim() } : {}), ...(l.mfg?.trim() ? { mfg: l.mfg.trim() } : {}) }
                    : {}),
                },
          ),
        },
      });
      router.push(`/ton-kho/phieu/${r.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? (err.errors?.[0]?.message ?? err.message) : 'Không lưu được phiếu');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="new-doc">
      <Link href="/ton-kho?tab=phieu" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-brand-600">
        <ChevronLeft className="h-4 w-4" />
        Tồn kho
      </Link>
      <h2 className="text-xl font-semibold">{DOC_TYPES[type].title}</h2>
      {error && <Alert>{error}</Alert>}
      <Card className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4 lg:p-5">
        <Field label={type === 'CHUYEN' ? 'Chuyển từ kho' : 'Kho chi nhánh'}>
          {(id) => (
            <Select id={id} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {me?.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {type === 'CHUYEN' && (
          <Field label="Chuyển đến kho">
            {(id) => (
              <Select id={id} value={toBranchId} onChange={(e) => setToBranchId(e.target.value)} required>
                <option value="">— Chọn —</option>
                {me?.branches
                  .filter((b) => b.id !== branchId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        )}
        {type === 'NHAP' && (
          <>
            <Field label="Nhà cung cấp">
              {(id) => (
                <Select id={id} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} data-testid="receipt-supplier">
                  <option value="">— Không ghi —</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Số hoá đơn NCC">{(id) => <Input id={id} value={refNo} onChange={(e) => setRefNo(e.target.value)} />}</Field>
          </>
        )}
        <Field label="Ghi chú" className={type === 'NHAP' ? '' : 'lg:col-span-2'}>
          {(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </Card>

      <Card className="space-y-3 p-4 lg:p-5">
        <CardTitle>Hàng hoá</CardTitle>
        <div className="max-w-xl">
          <ProductPicker label="Thêm hàng vào phiếu" placeholder="Gõ mã hoặc tên hàng để thêm vào phiếu…" kind="PHU_TUNG" branchId={branchId} onPick={add} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm" data-testid="doc-lines">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="w-28 pb-2 font-medium">Mã hàng</th>
                <th className="pb-2 font-medium">Tên hàng</th>
                <th className="pb-2 font-medium">Nhóm hàng</th>
                <th className="w-28 pb-2 text-right font-medium">Tồn hiện tại</th>
                <th className="w-32 pb-2 text-right font-medium">{type === 'DIEU_CHINH' ? 'Số đếm thực tế' : 'Số lượng'}</th>
                {type === 'NHAP' && costOk && <th className="w-36 pb-2 text-right font-medium">Giá nhập</th>}
                {type === 'NHAP' && costOk && <th className="w-32 pb-2 text-right font-medium">Thành tiền</th>}
                {type === 'DIEU_CHINH' && <th className="w-28 pb-2 text-right font-medium">Chênh lệch</th>}
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, idx) => {
                const q = parseQty(l.qty);
                const sameBefore = lines.slice(0, idx).filter((x) => x.product.id === l.product.id).length;
                const lotLabel = sameBefore ? ` (lô ${sameBefore + 1})` : '';
                const diff = type === 'DIEU_CHINH' ? Number(l.qty.replace(',', '.') || 0) - (l.product.stock ?? 0) : 0;
                return (
                  <tr key={l.key} className="border-t border-slate-50" data-testid="doc-line">
                    <td className="py-1.5 pr-2 font-mono text-xs">{l.product.code}</td>
                    <td className="py-1.5 pr-2">
                      <div className="font-medium">{l.product.name}</div>
                      {fmtMfg(l.product.mfgMonth, l.product.mfgYear) && <div className="text-xs text-slate-500">SX {fmtMfg(l.product.mfgMonth, l.product.mfgYear)}</div>}
                      {type === 'NHAP' && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {/* Số lô: hàng quản lý lô, hoặc khi đã ghi lô date (sản phẩm sẽ chuyển sang quản lý lô) */}
                          {(l.product.trackLots || !!l.mfg?.trim()) && (
                            <input
                              aria-label={`Số lô ${l.product.name}${lotLabel}`}
                              placeholder={l.product.tire ? 'Số lô (mặc định = DOT)' : 'Số lô'}
                              maxLength={40}
                              className="h-8 w-32 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
                              value={l.lotNo ?? ''}
                              onChange={(e) => set(l.key, { lotNo: e.target.value })}
                            />
                          )}
                          <input
                            aria-label={`Lô date ${l.product.name}${lotLabel}`}
                            placeholder={lotMfgHint(l.product.tire)}
                            title={lotMfgHint(l.product.tire)}
                            maxLength={20}
                            className="h-8 w-56 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
                            value={l.mfg ?? ''}
                            onChange={(e) => set(l.key, { mfg: e.target.value })}
                          />
                          <button type="button" onClick={() => addLot(l)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-brand-600 hover:bg-brand-50" aria-label={`Thêm lô khác ${l.product.name}`}>
                            <CopyPlus className="h-3.5 w-3.5" /> Lô khác
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 pr-2 text-slate-600">{l.product.category?.name ?? '—'}</td>
                    <td className="py-1.5 text-right tabular-nums text-slate-500">
                      {fmtQty(l.product.stock)} {l.product.unit}
                    </td>
                    <td className="py-1.5 pl-2">
                      <input aria-label={`Số lượng ${l.product.name}${lotLabel}`} inputMode="decimal" className={`${cell} ${q === null && !(type === 'DIEU_CHINH' && l.qty.trim() === '0') ? 'border-rose-400' : ''}`} value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} />
                    </td>
                    {type === 'NHAP' && costOk && (
                      <td className="py-1.5 pl-2">
                        <input aria-label={`Giá nhập ${l.product.name}${lotLabel}`} inputMode="numeric" className={cell} value={l.cost} onChange={(e) => set(l.key, { cost: moneyInput(parseMoney(e.target.value)) })} />
                      </td>
                    )}
                    {type === 'NHAP' && costOk && <td className="py-1.5 text-right tabular-nums">{fmtMoney(Math.round((q ?? 0) * parseMoney(l.cost)))}</td>}
                    {type === 'DIEU_CHINH' && <td className={`py-1.5 text-right font-medium tabular-nums ${diff < 0 ? 'text-rose-600' : diff > 0 ? 'text-mint-700' : 'text-slate-400'}`}>{diff > 0 ? '+' : ''}{fmtQty(diff)}</td>}
                    <td className="py-1.5 pl-1">
                      <button type="button" aria-label={`Bỏ ${l.product.name}${lotLabel}`} onClick={() => setLines(lines.filter((x) => x.key !== l.key))} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!lines.length && (
                <tr>
                  <td colSpan={8} className="rounded-xl bg-slate-50 p-4 text-center text-slate-500">
                    Chưa có hàng. Gõ mã hoặc tên ở ô trên để thêm.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {type === 'NHAP' && lines.length > 0 && !costOk && (
          <p className="text-xs text-slate-500" data-testid="no-cost-note">Giá nhập do chủ garage / quản lý ghi. Phiếu này nhập theo giá vốn hiện có của sản phẩm.</p>
        )}
        {type === 'NHAP' && lines.length > 0 && costOk && (
          <div className="text-right text-base font-semibold">
            Tổng tiền nhập: <span data-testid="doc-total">{fmtMoney(total)}</span>
          </div>
        )}
        {type === 'NHAP' && lines.length > 0 && (
          <p className="text-xs text-slate-500">
            Lô date: lốp ghi <b>tuần/năm theo mã DOT</b> (VD 2625 = tuần 26 năm 2025); hàng khác ghi <b>ngày/tháng/năm</b> hoặc <b>tháng/năm</b>. Ghi lô date thì sản phẩm chuyển
            sang quản lý theo lô (xuất lô cũ trước).
          </p>
        )}
        {type === 'DIEU_CHINH' && <p className="text-xs text-slate-500">Nhập số đếm thực tế; hệ thống ghi phần chênh lệch so với sổ. Dòng khớp sổ sẽ bỏ qua.</p>}
      </Card>
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || !lines.length || (type === 'CHUYEN' && !toBranchId)} data-testid="save-doc">
          {busy && <Spinner />}
          Lưu {DOC_TYPES[type].title.toLowerCase()}
        </Button>
      </div>
    </form>
  );
}

export default function NewDocPage() {
  return (
    <RequirePermission permission="inventory.view">
      <Suspense>
        <NewDoc />
      </Suspense>
    </RequirePermission>
  );
}
