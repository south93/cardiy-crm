'use client';

import { Card, Checkbox, Input, Select, Spinner } from '@cardiy/ui';
import { ChevronDown, SlidersHorizontal, Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { CartStepper, QuoteCart } from '@/components/quote-cart';
import { Pager } from '@/components/pager';
import { RequirePermission } from '@/components/require-permission';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtMoney, type Paged } from '@/lib/crm';
import { fetchAllPages } from '@/lib/export';
import { fmtLotMfg, fmtQty, type Category } from '@/lib/inventory';
import { useQuoteCart } from '@/lib/quote-cart';

interface LotGroup {
  lotNo: string | null;
  mfgDate: string | null;
  mfgPrecision: string | null;
  qty: number;
  branches: Record<string, number>;
}
interface PriceRow {
  id: string;
  code: string;
  name: string;
  brand: string | null;
  origin: string | null;
  unit: string | null;
  category: string | null;
  tire: boolean;
  priceBd: number;
  priceBp: number;
  vatPrice: number | null;
  costPrice: number | null;
  stock: Record<string, number>;
  total: number;
  lots: LotGroup[];
}
interface PriceList extends Paged<PriceRow> {
  branches: { id: string; code: string; name: string }[];
  origins: string[];
}

const PAGE = 50;

/** "DOT 2625 (4)" cho lốp; hàng khác "Lô L01 · 06/2025 (3)" */
function lotText(l: LotGroup, tire: boolean) {
  const date = fmtLotMfg(l.mfgDate, l.mfgPrecision);
  if (tire && l.mfgPrecision === 'WEEK') return `${date?.split(' (')[0] ?? `DOT ${l.lotNo}`} (${fmtQty(l.qty)})`;
  const parts = [l.lotNo ? `Lô ${l.lotNo}` : null, date].filter(Boolean);
  return `${parts.length ? parts.join(' · ') : 'Không số lô'} (${fmtQty(l.qty)})`;
}

/** Màn hình điện thoại (< md): hiện danh sách gọn thay cho bảng */
function useIsMobile() {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const on = () => setMobile(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return mobile;
}

function PriceListView() {
  const mobile = useIsMobile();
  const cart = useQuoteCart();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const toCart = (p: PriceRow) =>
    cart.add({ productId: p.id, code: p.code, name: p.name, unit: p.unit, origin: p.origin, priceBd: p.priceBd, priceBp: p.priceBp, vatPrice: p.vatPrice, lots: p.lots.map((l) => lotText(l, p.tire)).join(', ') || undefined });
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [cats, setCats] = useState<Category[]>([]);
  const [make, setMake] = useState('');
  const [makes, setMakes] = useState<string[]>([]);
  const [origin, setOrigin] = useState('');
  const [inStock, setInStock] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PriceList | null>(null);
  useEffect(() => {
    api<Category[]>('/product-categories').then(setCats, () => setCats([]));
    api<string[]>('/products/vehicle-makes').then(setMakes, () => setMakes([]));
  }, []);
  const buildQuery = useCallback(
    (pg: number, ps: number) => {
      const p = new URLSearchParams({ page: String(pg), pageSize: String(ps) });
      if (q.trim()) p.set('q', q.trim());
      if (cat) p.set('categoryId', cat);
      if (make) p.set('make', make);
      if (origin) p.set('origin', origin);
      if (inStock) p.set('inStock', 'true');
      return `/price-list?${p}`;
    },
    [q, cat, make, origin, inStock],
  );
  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => api<PriceList>(buildQuery(page, PAGE)).then((r) => !stale && setData(r)), q ? 250 : 0);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [buildQuery, page, q]);
  const branches = data?.branches ?? [];
  const showCost = !!data?.items.some((p) => p.costPrice !== null);
  const reset = () => setPage(1);

  const activeFilters = [cat, make, origin, inStock ? '1' : ''].filter(Boolean).length;
  const filters = (
    <>
      <Select value={cat} onChange={(e) => (setCat(e.target.value), reset())} className="w-auto rounded-full bg-white/80" aria-label="Lọc nhóm hàng">
        <option value="">Mọi nhóm hàng</option>
        {cats.map((c) => (
          <optgroup key={c.id} label={c.name}>
            <option value={c.id}>{c.name} (tất cả)</option>
            {c.children.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
      <Select value={make} onChange={(e) => (setMake(e.target.value), reset())} className="w-auto rounded-full bg-white/80" aria-label="Lọc hãng xe">
        <option value="">Mọi hãng xe</option>
        {makes.map((m) => (
          <option key={m} value={m}>
            Hợp xe {m}
          </option>
        ))}
      </Select>
      <Select value={origin} onChange={(e) => (setOrigin(e.target.value), reset())} className="w-auto rounded-full bg-white/80" aria-label="Lọc xuất xứ">
        <option value="">Mọi xuất xứ</option>
        {(data?.origins ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
      <Checkbox checked={inStock} onChange={(e) => (setInStock(e.target.checked), reset())} label="Chỉ hàng còn" />
    </>
  );

  return (
    <div className="space-y-3 pb-20" data-testid="price-list">
      <div className="flex flex-wrap items-center gap-2">
        {mobile ? (
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            className="flex items-center gap-1.5 rounded-full bg-white/80 px-3.5 py-2 text-sm"
            data-testid="price-filters-toggle"
          >
            <SlidersHorizontal className="h-4 w-4 text-brand-600" />
            Bộ lọc{activeFilters ? ` (${activeFilters})` : ''}
            <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
          </button>
        ) : (
          filters
        )}
        <div className="flex-1" />
        <ExportButton<PriceRow>
          filename="bang-gia"
          sheetName="Bảng giá"
          testId="export-price-list"
          disabled={!data || data.total === 0}
          fetchRows={() => fetchAllPages<PriceRow>(buildQuery)}
          columns={() => [
            { header: 'Tên hàng', value: (p) => p.name },
            { header: 'Mã hàng', value: (p) => p.code },
            { header: 'Nhóm hàng', value: (p) => p.category ?? '' },
            { header: 'Thương hiệu', value: (p) => p.brand ?? '' },
            { header: 'Xuất xứ', value: (p) => p.origin ?? '' },
            { header: 'Giá BD', value: (p) => p.priceBd },
            { header: 'Giá BP', value: (p) => p.priceBp },
            { header: 'Giá VAT', value: (p) => p.vatPrice },
            ...(showCost ? [{ header: 'Giá vốn', value: (p: PriceRow) => p.costPrice }] : []),
            { header: 'Tổng kho', value: (p) => p.total },
            ...branches.map((b) => ({ header: `Tồn ${b.code}`, value: (p: PriceRow) => p.stock[b.id] ?? 0 })),
            { header: 'DOT / Lô date đang còn', value: (p) => p.lots.map((l) => lotText(l, p.tire)).join('; ') },
          ]}
        />
      </div>
      {mobile && filtersOpen && <div className="flex flex-wrap items-center gap-2">{filters}</div>}

      {/* Ô tìm dính ngay trên danh sách: cuộn xuống vẫn gõ được */}
      <div className="sticky top-0 z-10 -mx-1 rounded-b-2xl bg-white/70 px-1 py-1.5 backdrop-blur">
        <div className="relative md:w-96">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <Input
            value={q}
            onChange={(e) => (setQ(e.target.value), reset())}
            placeholder="Tên, mã hàng, size lốp (185/60R15)…"
            className="rounded-full bg-white pl-10"
            aria-label="Tìm trong bảng giá"
            inputMode="search"
            enterKeyHint="search"
          />
        </div>
      </div>
      {!mobile && (
        <p className="text-xs text-slate-500">
          Tồn của <b>tất cả chi nhánh</b> để báo giá nhanh. Giá BD trống thì dùng giá BP. DOT / lô date lấy từ các lô đang còn trong kho. Bấm <b>+</b> để thêm vào giỏ báo giá.
        </p>
      )}

      <Card className="overflow-hidden">
        {!data ? (
          <div className="grid place-items-center p-10">
            <Spinner className="h-6 w-6 text-brand-600" />
          </div>
        ) : mobile ? (
          <>
            {/* Điện thoại: danh sách gọn, mỗi sản phẩm một dòng; chạm để xem giá BD / VAT, tồn từng chi nhánh */}
            <ul className="divide-y divide-slate-100" data-testid="price-table">
              {data.items.map((p) => {
                const open = expanded === p.id;
                return (
                  <li key={p.id} data-testid="price-row" className="px-3 py-2.5" onClick={() => setExpanded(open ? null : p.id)}>
                    <div className="flex items-start gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm font-medium leading-snug">{p.name}</div>
                        {/* Một dòng: mã · xuất xứ · DOT (dài thì cắt, chạm dòng để xem đủ) */}
                        <div className={`mt-0.5 text-xs text-slate-500 ${open ? '' : 'truncate'}`}>
                          <span className="font-mono">{p.code}</span>
                          {p.origin && <span> · {p.origin}</span>}
                          {p.lots.length > 0 && (
                            <span className="text-slate-600" data-testid="price-lots">
                              {' · '}
                              {p.lots.map((l) => lotText(l, p.tire)).join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-semibold tabular-nums">{fmtMoney(p.priceBp)}</div>
                        <div className={`text-xs ${p.total > 0 ? 'text-slate-600' : 'text-slate-400'}`}>
                          Tồn: <span data-testid="price-total">{fmtQty(p.total)}</span> {p.unit ?? ''}
                        </div>
                      </div>
                      <CartStepper qty={cart.qtyOf(p.id)} name={p.name} onAdd={() => toCart(p)} onSet={(q) => cart.setQty(p.id, q)} />
                    </div>
                    {open && (
                      <div className="mt-2 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs" data-testid="price-detail">
                        <div>
                          <div className="text-slate-500">Giá BD</div>
                          <div className="font-semibold tabular-nums">{fmtMoney(p.priceBd)}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">Giá BP</div>
                          <div className="font-semibold tabular-nums">{fmtMoney(p.priceBp)}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">Giá VAT</div>
                          <div className="font-semibold tabular-nums">{p.vatPrice === null ? '—' : fmtMoney(p.vatPrice)}</div>
                        </div>
                        {p.costPrice !== null && (
                          <div>
                            <div className="text-slate-500">Giá vốn</div>
                            <div className="tabular-nums">{fmtMoney(p.costPrice)}</div>
                          </div>
                        )}
                        <div className="col-span-3 flex flex-wrap gap-x-3 gap-y-1">
                          {branches.map((b) => (
                            <span key={b.id} className={(p.stock[b.id] ?? 0) > 0 ? 'text-slate-700' : 'text-slate-400'}>
                              {b.code}: <b>{fmtQty(p.stock[b.id] ?? 0)}</b>
                            </span>
                          ))}
                        </div>
                        {(p.category || p.brand) && <div className="col-span-3 text-slate-500">{[p.category, p.brand, p.origin && `Xuất xứ: ${p.origin}`].filter(Boolean).join(' · ')}</div>}
                      </div>
                    )}
                  </li>
                );
              })}
              {!data.items.length && <li className="px-4 py-12 text-center text-slate-500">Không có sản phẩm phù hợp</li>}
            </ul>
            <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="price-table">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3 font-semibold">Tên hàng</th>
                    <th className="px-3 py-3 text-right font-semibold">Giá BD</th>
                    <th className="px-3 py-3 text-right font-semibold">Giá BP</th>
                    <th className="px-3 py-3 text-right font-semibold">Giá VAT</th>
                    {showCost && <th className="px-3 py-3 text-right font-semibold">Giá vốn</th>}
                    <th className="px-3 py-3 text-right font-semibold">Tổng kho</th>
                    {branches.map((b) => (
                      <th key={b.id} className="px-3 py-3 text-right font-semibold" title={b.name}>
                        Tồn {b.code}
                      </th>
                    ))}
                    <th className="px-3 py-3 font-semibold">Mã hàng</th>
                    <th className="px-3 py-3 font-semibold">DOT / Lô date</th>
                    <th className="w-24 px-3 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((p) => (
                    <tr key={p.id} className="border-b border-slate-50 align-top last:border-0 hover:bg-slate-50/60" data-testid="price-row">
                      <td className="px-4 py-2.5">
                        {can('inventory.view') ? (
                          <Link href={`/danh-muc/${p.id}`} className="font-medium hover:text-brand-600">
                            {p.name}
                          </Link>
                        ) : (
                          <span className="font-medium">{p.name}</span>
                        )}
                        <div className="text-xs text-slate-500">{[p.category, p.brand, p.origin && `Xuất xứ: ${p.origin}`].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{fmtMoney(p.priceBd)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{fmtMoney(p.priceBp)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600">{p.vatPrice === null ? '—' : fmtMoney(p.vatPrice)}</td>
                      {showCost && <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-500">{p.costPrice === null ? '—' : fmtMoney(p.costPrice)}</td>}
                      <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${p.total > 0 ? '' : 'text-slate-400'}`} data-testid="price-total">
                        {fmtQty(p.total)}
                      </td>
                      {branches.map((b) => (
                        <td key={b.id} className={`px-3 py-2.5 text-right tabular-nums ${(p.stock[b.id] ?? 0) > 0 ? '' : 'text-slate-300'}`}>
                          {(p.stock[b.id] ?? 0) === 0 ? '·' : fmtQty(p.stock[b.id])}
                        </td>
                      ))}
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{p.code}</td>
                      <td className="px-3 py-2.5 text-xs" data-testid="price-lots">
                        {p.lots.length ? (
                          <div className="flex flex-wrap gap-1">
                            {p.lots.map((l, i) => (
                              <span
                                key={i}
                                className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700"
                                title={branches
                                  .filter((b) => l.branches[b.id])
                                  .map((b) => `${b.code}: ${fmtQty(l.branches[b.id])}`)
                                  .join(', ')}
                              >
                                {lotText(l, p.tire)}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <CartStepper qty={cart.qtyOf(p.id)} name={p.name} onAdd={() => toCart(p)} onSet={(q) => cart.setQty(p.id, q)} />
                      </td>
                    </tr>
                  ))}
                  {!data.items.length && (
                    <tr>
                      <td colSpan={8 + branches.length} className="px-5 py-12 text-center text-slate-500">
                        Không có sản phẩm phù hợp
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <QuoteCart />
    </div>
  );
}

export default function PriceListPage() {
  return (
    <RequirePermission permission="inventory.view">
      <PriceListView />
    </RequirePermission>
  );
}
