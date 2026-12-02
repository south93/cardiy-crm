'use client';

import { Button, Select } from '@cardiy/ui';
import { ClipboardCopy, Minus, Plus, ShoppingCart, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/crm';
import { PRICE_MODES, quoteText, unitPriceOf, useQuoteCart, type PriceMode } from '@/lib/quote-cart';

/** Nút + / số lượng trên từng sản phẩm của bảng giá */
export function CartStepper({ qty, onAdd, onSet, name }: { qty: number; onAdd: () => void; onSet: (q: number) => void; name: string }) {
  if (!qty)
    return (
      <button
        type="button"
        onClick={(e) => (e.stopPropagation(), onAdd())}
        aria-label={`Thêm ${name} vào giỏ báo giá`}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-600 text-white shadow-sm active:scale-95"
        data-testid="cart-add"
      >
        <Plus className="h-4 w-4" />
      </button>
    );
  return (
    <div className="flex shrink-0 items-center rounded-full bg-brand-50 text-brand-700" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label={`Bớt ${name}`} onClick={() => onSet(qty - 1)} className="grid h-9 w-8 place-items-center rounded-full active:bg-brand-100">
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-5 text-center text-sm font-semibold tabular-nums" data-testid="cart-qty">
        {qty}
      </span>
      <button type="button" aria-label={`Thêm 1 ${name}`} onClick={onAdd} className="grid h-9 w-8 place-items-center rounded-full active:bg-brand-100">
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Giỏ báo giá: thanh nổi cuối màn hình → mở danh sách, đổi số lượng / loại giá, tạo đơn hoặc sao chép gửi khách */
export function QuoteCart() {
  const router = useRouter();
  const { me } = useAuth();
  const cart = useQuoteCart();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!cart.items.length && !open) return null;

  const copy = async () => {
    const text = quoteText(cart.items, cart.mode, me?.workspace.tenantName);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Trình duyệt chặn clipboard: chọn sẵn để người dùng tự sao chép
      window.prompt('Sao chép báo giá', text);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-testid="cart-bar"
          className="fixed inset-x-3 bottom-3 z-30 flex items-center gap-3 rounded-2xl bg-brand-600 px-4 py-3 text-left text-white shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:min-w-80"
        >
          <span className="relative">
            <ShoppingCart className="h-5 w-5" />
            <span className="absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-full bg-white px-1 text-[11px] font-bold text-brand-700">{cart.count}</span>
          </span>
          <span className="flex-1 text-sm font-medium">Giỏ báo giá · {cart.items.length} sản phẩm</span>
          <span className="font-semibold tabular-nums" data-testid="cart-total">
            {fmtMoney(cart.total)}
          </span>
        </button>
      )}
      {open && (
        <div className="fixed inset-0 z-40 flex items-end justify-end bg-slate-900/30 md:items-stretch" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-label="Giỏ báo giá"
            data-testid="cart-panel"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full flex-col rounded-t-3xl bg-white shadow-xl md:max-h-none md:w-[440px] md:rounded-none md:rounded-l-3xl"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
              <ShoppingCart className="h-5 w-5 text-brand-600" />
              <div className="flex-1 font-semibold">Giỏ báo giá</div>
              <Select value={cart.mode} onChange={(e) => cart.setMode(e.target.value as PriceMode)} className="h-10 w-auto rounded-full py-0 text-sm leading-normal" aria-label="Loại giá báo">
                {PRICE_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
              <button type="button" aria-label="Đóng giỏ" onClick={() => setOpen(false)} className="grid h-9 w-9 place-items-center rounded-full hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="flex-1 divide-y divide-slate-50 overflow-y-auto px-4">
              {cart.items.map((i) => {
                const p = unitPriceOf(i, cart.mode);
                return (
                  <li key={i.productId} className="flex items-center gap-3 py-2.5" data-testid="cart-item">
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-sm font-medium leading-snug">{i.name}</div>
                      <div className="truncate text-xs text-slate-500">
                        {fmtMoney(p)}
                        {i.lots ? ` · ${i.lots}` : ''}
                      </div>
                    </div>
                    <CartStepper qty={i.qty} name={i.name} onAdd={() => cart.setQty(i.productId, i.qty + 1)} onSet={(q) => cart.setQty(i.productId, q)} />
                    <div className="w-24 text-right text-sm font-semibold tabular-nums">{fmtMoney(p * i.qty)}</div>
                  </li>
                );
              })}
              {!cart.items.length && <li className="py-10 text-center text-sm text-slate-500">Giỏ trống. Bấm + ở sản phẩm để thêm.</li>}
            </ul>
            <div className="space-y-3 border-t border-slate-100 p-4">
              <div className="flex items-center justify-between text-base font-semibold">
                <span>Tổng cộng</span>
                <span className="tabular-nums">{fmtMoney(cart.total)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => void copy()} disabled={!cart.items.length} data-testid="cart-copy">
                  <ClipboardCopy className="h-4 w-4" />
                  {copied ? 'Đã sao chép' : 'Sao chép gửi Zalo'}
                </Button>
                <Button onClick={() => router.push('/ban-hang?tu=gio')} disabled={!cart.items.length} data-testid="cart-order">
                  <ShoppingCart className="h-4 w-4" />
                  Tạo đơn / báo giá
                </Button>
              </div>
              <button type="button" onClick={cart.clear} disabled={!cart.items.length} className="flex w-full items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-rose-600 disabled:opacity-40">
                <Trash2 className="h-3.5 w-3.5" /> Xoá giỏ
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
