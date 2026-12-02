'use client';

import { useCallback, useEffect, useState } from 'react';

/** Giá dùng khi báo giá: Bình Dương / Bình Phước / giá xuất VAT */
export type PriceMode = 'BD' | 'BP' | 'VAT';
export const PRICE_MODES: { value: PriceMode; label: string }[] = [
  { value: 'BP', label: 'Giá Bình Phước' },
  { value: 'BD', label: 'Giá Bình Dương' },
  { value: 'VAT', label: 'Giá VAT' },
];

export interface CartItem {
  productId: string;
  code: string;
  name: string;
  unit: string | null;
  origin: string | null;
  priceBd: number;
  priceBp: number;
  vatPrice: number | null;
  qty: number;
  /** DOT / lô date đang còn (để ghi vào báo giá) */
  lots?: string;
}
interface CartState {
  items: CartItem[];
  mode: PriceMode;
}

const KEY = 'cardiy.quote-cart.v1';
const EVENT = 'cardiy:quote-cart';
const EMPTY: CartState = { items: [], mode: 'BP' };

/** Giỏ báo giá lưu trên trình duyệt (riêng từng người, không cần mạng); lỗi lưu trữ thì giỏ chỉ sống trong phiên */
let memory: CartState = EMPTY;
function read(): CartState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return memory;
    const v = JSON.parse(raw) as CartState;
    return { items: Array.isArray(v.items) ? v.items : [], mode: v.mode === 'BD' || v.mode === 'VAT' ? v.mode : 'BP' };
  } catch {
    return memory;
  }
}
function write(s: CartState) {
  memory = s;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* chế độ riêng tư / chặn lưu trữ: giữ trong bộ nhớ */
  }
  window.dispatchEvent(new Event(EVENT));
}

export const unitPriceOf = (i: Pick<CartItem, 'priceBd' | 'priceBp' | 'vatPrice'>, mode: PriceMode) => (mode === 'BD' ? i.priceBd : mode === 'VAT' ? (i.vatPrice ?? i.priceBp) : i.priceBp);

export function useQuoteCart() {
  const [state, setState] = useState<CartState>(EMPTY);
  useEffect(() => {
    const sync = () => setState(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const update = useCallback((fn: (s: CartState) => CartState) => write(fn(read())), []);
  const add = useCallback(
    (item: Omit<CartItem, 'qty'>, qty = 1) =>
      update((s) => {
        const ex = s.items.find((i) => i.productId === item.productId);
        return { ...s, items: ex ? s.items.map((i) => (i.productId === item.productId ? { ...i, ...item, qty: i.qty + qty } : i)) : [...s.items, { ...item, qty }] };
      }),
    [update],
  );
  const setQty = useCallback(
    (productId: string, qty: number) => update((s) => ({ ...s, items: qty <= 0 ? s.items.filter((i) => i.productId !== productId) : s.items.map((i) => (i.productId === productId ? { ...i, qty } : i)) })),
    [update],
  );
  const setMode = useCallback((mode: PriceMode) => update((s) => ({ ...s, mode })), [update]);
  const clear = useCallback(() => update((s) => ({ ...s, items: [] })), [update]);
  /** Lấy giỏ ra (VD đưa vào đơn hàng) và làm trống */
  const take = useCallback(() => {
    const s = read();
    write({ ...s, items: [] });
    return s;
  }, []);

  const count = state.items.reduce((s, i) => s + i.qty, 0);
  const total = state.items.reduce((s, i) => s + i.qty * unitPriceOf(i, state.mode), 0);
  return { ...state, count, total, add, setQty, setMode, clear, take, qtyOf: (id: string) => state.items.find((i) => i.productId === id)?.qty ?? 0 };
}

/** Nội dung báo giá dạng chữ để gửi Zalo / Messenger */
export function quoteText(items: CartItem[], mode: PriceMode, shop?: string) {
  const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
  const lines = items.map((i, idx) => {
    const p = unitPriceOf(i, mode);
    const extra = [i.origin, i.lots].filter(Boolean).join(' · ');
    return `${idx + 1}. ${i.name}${extra ? ` (${extra})` : ''}\n   ${i.qty} ${i.unit ?? ''} x ${vnd(p)} = ${vnd(p * i.qty)}`.replace(/ {2,}x/, ' x');
  });
  const total = items.reduce((s, i) => s + i.qty * unitPriceOf(i, mode), 0);
  const label = PRICE_MODES.find((m) => m.value === mode)!.label;
  return [`BÁO GIÁ${shop ? ` - ${shop}` : ''}`, ...lines, `Tổng cộng: ${vnd(total)} (${label}${mode === 'VAT' ? ', đã gồm VAT' : ''})`].join('\n');
}
