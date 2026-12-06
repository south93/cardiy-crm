'use client';

import { Button } from '@cardiy/ui';
import { Package, Trash2, Wrench } from 'lucide-react';
import { OrderLinesImport } from '@/components/order-lines-import';
import { ProductPicker } from '@/components/product-picker';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/crm';
import type { ReactNode } from 'react';
import { adjustmentsTotal, draftAmount, draftTotals, KINDS, moneyInput, newAdj, newItem, parseMoney, parseQty, parseSigned, signedInput, VAT_RATES, type AdjDraft, type ItemDraft } from '@/lib/orders';

/** Giá trị chọn giữ nguyên tên KTV cũ (chưa có tài khoản) */
const LEGACY = '__ten-cu';
const cell = 'h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100';

/** Bảng hạng mục có thể sửa: dịch vụ (công) và phụ tùng. Tổng tiền tính ngay khi gõ. */
export function OrderItemsEditor({
  rows,
  onChange,
  orderDiscount,
  onDiscountChange,
  make,
  branchId,
  techs,
  adjustments,
  onAdjustmentsChange,
  children,
}: {
  rows: ItemDraft[];
  onChange: (rows: ItemDraft[]) => void;
  orderDiscount: string;
  onDiscountChange: (v: string) => void;
  /** Hãng xe của đơn: gợi ý sản phẩm hợp xe */
  make?: string | null;
  branchId?: string;
  /** KTV của chi nhánh: có thì hiện cột chọn KTV cho từng dòng */
  techs?: { id: string; name: string }[];
  /** Dòng thêm dưới phần tổng (phí khác +, giảm thêm −): có thì hiện ô sửa */
  adjustments?: AdjDraft[];
  onAdjustmentsChange?: (list: AdjDraft[]) => void;
  /** Phần thêm dưới tổng cộng (VD thu cọc, dư nợ cũ) */
  children?: ReactNode;
}) {
  const { can } = useAuth();
  const set = (key: string, patch: Partial<ItemDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const adjTotal = adjustments ? adjustmentsTotal(adjustments) : 0;
  const { subtotal, vat, total } = draftTotals(rows, parseMoney(orderDiscount), adjTotal);
  const setAdj = (key: string, patch: Partial<AdjDraft>) => onAdjustmentsChange?.((adjustments ?? []).map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const sections = [...new Set(['Phần lốp', 'Phần gầm', 'Phần bảo dưỡng', ...rows.map((r) => r.section.trim()).filter(Boolean)])];
  const lastSection = [...rows].reverse().find((r) => r.section.trim())?.section ?? '';
  const discount = parseMoney(orderDiscount);

  return (
    <div className="space-y-3" data-testid="items-editor">
      <datalist id="order-sections">
        {sections.map((x) => (
          <option key={x} value={x} />
        ))}
      </datalist>
      {can('inventory.view') && (
        <div className="max-w-xl">
          <ProductPicker
            label="Thêm từ danh mục"
            placeholder={make ? `Thêm từ danh mục (gợi ý hàng cho ${make})…` : 'Thêm từ danh mục: gõ mã hoặc tên sản phẩm, dịch vụ…'}
            make={make}
            branchId={branchId}
            onPick={(p) => {
              // Bỏ dòng trống mặc định nếu chưa gõ gì
              const kept = rows.filter((r) => r.name.trim() || r.unitPrice);
              onChange([...kept, { ...newItem(p.kind, lastSection), productId: p.id, code: p.code, name: p.name, unit: p.unit ?? '', unitPrice: moneyInput(p.price ?? p.salePrice) }]);
            }}
          />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="m-cards w-full min-w-[980px] text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="w-28 pb-2 font-medium">Phần</th>
              <th className="w-28 pb-2 font-medium">Loại</th>
              <th className="pb-2 font-medium">Hạng mục</th>
              <th className="w-20 pb-2 font-medium">ĐVT</th>
              <th className="w-20 pb-2 font-medium">SL</th>
              <th className="w-32 pb-2 font-medium">Đơn giá</th>
              <th className="w-28 pb-2 font-medium">Giảm</th>
              <th className="w-20 pb-2 font-medium">% Thuế</th>
              {techs && <th className="w-36 pb-2 font-medium">KTV</th>}
              <th className="w-32 pb-2 text-right font-medium">Thành tiền</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const badQty = r.quantity !== '' && parseQty(r.quantity) === null;
              return (
                <tr key={r.key} className="align-top" data-testid="item-row">
                  <td data-label="Phần" className="m-half py-1 pr-2">
                    <input aria-label={`Phần dòng ${i + 1}`} list="order-sections" className={cell} value={r.section} placeholder="—" onChange={(e) => set(r.key, { section: e.target.value })} />
                  </td>
                  <td data-label="Loại" className="py-1 pr-2">
                    <select aria-label={`Loại dòng ${i + 1}`} className={cell} value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as ItemDraft['kind'] })}>
                      {KINDS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Hạng mục" className="py-1 pr-2 m-full">
                    {r.code && <div className="mb-0.5 font-mono text-[11px] text-brand-600">{r.code}</div>}
                    <input aria-label={`Tên hạng mục dòng ${i + 1}`} className={cell} value={r.name} placeholder={r.kind === 'DICH_VU' ? 'VD: Thay dầu máy' : 'VD: Lốp Michelin 215/55R17'} onChange={(e) => set(r.key, { name: e.target.value })} />
                  </td>
                  <td data-label="ĐVT" className="py-1 pr-2">
                    <input aria-label={`ĐVT dòng ${i + 1}`} className={cell} value={r.unit} placeholder={r.kind === 'DICH_VU' ? 'lần' : 'cái'} onChange={(e) => set(r.key, { unit: e.target.value })} />
                  </td>
                  <td data-label="SL" className="py-1 pr-2">
                    <input aria-label={`Số lượng dòng ${i + 1}`} inputMode="decimal" className={`${cell} ${badQty ? 'border-rose-400' : ''}`} value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} />
                  </td>
                  <td data-label="Đơn giá" className="py-1 pr-2">
                    <input aria-label={`Đơn giá dòng ${i + 1}`} inputMode="numeric" className={`${cell} text-right`} value={r.unitPrice} onChange={(e) => set(r.key, { unitPrice: moneyInput(parseMoney(e.target.value)) })} />
                  </td>
                  <td data-label="Giảm" className="py-1 pr-2">
                    <input aria-label={`Giảm giá dòng ${i + 1}`} inputMode="numeric" className={`${cell} text-right`} value={r.discount} onChange={(e) => set(r.key, { discount: moneyInput(parseMoney(e.target.value)) })} />
                  </td>
                  <td data-label="% Thuế" className="py-1 pr-2">
                    <select aria-label={`% thuế dòng ${i + 1}`} className={cell} value={r.vatRate} onChange={(e) => set(r.key, { vatRate: e.target.value })}>
                      {VAT_RATES.map((v) => (
                        <option key={v} value={String(v)}>
                          {v}%
                        </option>
                      ))}
                    </select>
                  </td>
                  {techs && (
                    <td data-label="KTV" className="py-1 pr-2">
                      <select
                        aria-label={`KTV dòng ${i + 1}`}
                        className={cell}
                        value={r.technicianId ?? (r.technicianName ? LEGACY : '')}
                        onChange={(e) => {
                          if (e.target.value === LEGACY) return;
                          const t = techs.find((x) => x.id === e.target.value);
                          set(r.key, t ? { technicianId: t.id, technicianName: t.name } : { technicianId: null, technicianName: null });
                        }}
                      >
                        <option value="">—</option>
                        {!r.technicianId && r.technicianName && <option value={LEGACY}>{r.technicianName}</option>}
                        {r.technicianId && !techs.some((t) => t.id === r.technicianId) && <option value={r.technicianId}>{r.technicianName ?? 'KTV khác'}</option>}
                        {techs.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                  <td data-label="Thành tiền" className="py-1 pr-2 pt-3 text-right font-medium tabular-nums">{fmtMoney(draftAmount(r))}</td>
                  <td className="py-1">
                    <button type="button" aria-label={`Xoá dòng ${i + 1}`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={techs ? 11 : 10} className="rounded-xl bg-slate-50 p-4 text-center text-slate-500">
                  Chưa có hạng mục. Thêm dịch vụ hoặc phụ tùng.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => onChange([...rows, newItem('DICH_VU', lastSection)])}>
            <Wrench className="h-4 w-4" />
            Thêm dịch vụ
          </Button>
          <Button type="button" variant="outline" onClick={() => onChange([...rows, newItem('PHU_TUNG', lastSection)])}>
            <Package className="h-4 w-4" />
            Thêm phụ tùng
          </Button>
          <OrderLinesImport rows={rows} onChange={onChange} section={lastSection} />
        </div>
        <dl className="w-full max-w-xs space-y-1.5 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-500">Tổng tiền</dt>
            <dd className="tabular-nums">{fmtMoney(subtotal)}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Chiết khấu</dt>
            <dd>
              <input aria-label="Chiết khấu" inputMode="numeric" className={`${cell} w-32 text-right ${discount > subtotal ? 'border-rose-400' : ''}`} value={orderDiscount} onChange={(e) => onDiscountChange(moneyInput(parseMoney(e.target.value)))} />
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Cộng (chưa thuế)</dt>
            <dd className="tabular-nums">{fmtMoney(Math.max(0, subtotal - discount))}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Thuế VAT</dt>
            <dd className="tabular-nums" data-testid="draft-vat">
              {fmtMoney(vat)}
            </dd>
          </div>
          {adjustments && onAdjustmentsChange && (
            <div className="space-y-1.5" data-testid="adjustments">
              {adjustments.length > 0 && (
                <div className="grid grid-cols-[minmax(0,1fr)_7.5rem_2rem] gap-1.5 text-xs text-slate-500">
                  <span>Tên dòng</span>
                  <span className="text-right">Số tiền</span>
                  <span />
                </div>
              )}
              {adjustments.map((x, i) => (
                <div key={x.key} className="grid grid-cols-[minmax(0,1fr)_7.5rem_2rem] items-center gap-1.5">
                  <input
                    aria-label={`Tên dòng thêm ${i + 1}`}
                    list="adjustment-labels"
                    className={cell}
                    value={x.label}
                    placeholder="VD: Phí cứu hộ"
                    maxLength={60}
                    onChange={(e) => setAdj(x.key, { label: e.target.value })}
                  />
                  <input
                    aria-label={`Số tiền dòng thêm ${i + 1}`}
                    inputMode="numeric"
                    className={`${cell} text-right`}
                    value={x.amount}
                    placeholder="VD: -100.000"
                    onChange={(e) => setAdj(x.key, { amount: signedInput(parseSigned(e.target.value)) || (e.target.value.trim() === '-' ? '-' : '') })}
                  />
                  <button type="button" aria-label={`Xoá dòng thêm ${i + 1}`} onClick={() => onAdjustmentsChange(adjustments.filter((y) => y.key !== x.key))} className="grid h-9 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <datalist id="adjustment-labels">
                {['Phí cứu hộ', 'Phí vận chuyển', 'Phí gửi xe', 'Giảm thêm', 'Khuyến mãi', 'Làm tròn'].map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
              {adjustments.length < 10 && (
                <button type="button" onClick={() => onAdjustmentsChange([...adjustments, newAdj()])} className="text-xs font-medium text-brand-600 hover:underline" data-testid="add-adjustment">
                  + Thêm dòng (phí khác / giảm thêm: ghi số âm)
                </button>
              )}
            </div>
          )}
          <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold">
            <dt>Tổng cộng</dt>
            <dd className="tabular-nums" data-testid="draft-total">
              {fmtMoney(total)}
            </dd>
          </div>
          {children}
        </dl>
      </div>
    </div>
  );
}
