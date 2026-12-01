'use client';

import { Badge, Card, Input, Select, Spinner } from '@cardiy/ui';
import { Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { Pager } from '@/components/pager';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, type Paged } from '@/lib/crm';
import { fetchAllPages } from '@/lib/export';
import { fmtLotMfg, fmtQty, lotAge, type Category } from '@/lib/inventory';

export interface LotRow {
  id: string;
  product: { id: string; code: string; name: string; unit: string | null; category: string | null };
  lotNo: string | null;
  mfgDate: string | null;
  mfgPrecision: string | null;
  qtyIn: number;
  qtyLeft: number;
  unitCost: number | null;
  receivedAt: string;
  source: string;
}

const SOURCE: Record<string, string> = { NHAP_HANG: 'Nhập hàng', CHUYEN_DEN: 'Chuyển đến', DIEU_CHINH: 'Kiểm kê', DAU_KY: 'Tồn đầu kỳ' };
const AGE_FILTERS = [
  { value: '', label: 'Mọi lô date' },
  { value: '6', label: 'Sản xuất hơn 6 tháng' },
  { value: '12', label: 'Sản xuất hơn 1 năm' },
  { value: '24', label: 'Sản xuất hơn 2 năm' },
  { value: '36', label: 'Sản xuất hơn 3 năm' },
];

/** Tồn theo lô ở chi nhánh: số lô / DOT, lô date, tuổi lô (lô cũ trước để ưu tiên bán) */
export function StockLots({ branchId, categories }: { branchId: string; categories: Category[] }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [older, setOlder] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<LotRow> | null>(null);
  const buildQuery = useCallback(
    (pg: number, ps: number) => {
      const p = new URLSearchParams({ branchId, page: String(pg), pageSize: String(ps) });
      if (q.trim()) p.set('q', q.trim());
      if (cat) p.set('categoryId', cat);
      if (older) p.set('olderThanMonths', older);
      return `/stock-lots?${p}`;
    },
    [branchId, q, cat, older],
  );
  useEffect(() => {
    if (!branchId) return;
    let stale = false;
    const t = setTimeout(() => api<Paged<LotRow>>(buildQuery(page, 25)).then((r) => !stale && setData(r)), q ? 250 : 0);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [branchId, buildQuery, page, q]);
  const showCost = !!data?.items.some((l) => l.unitCost !== null);

  return (
    <div className="space-y-3" data-testid="stock-lots">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full md:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Mã, tên sản phẩm…" className="rounded-full bg-white/80 pl-10" aria-label="Tìm lô hàng" />
        </div>
        <Select value={cat} onChange={(e) => (setCat(e.target.value), setPage(1))} className="w-auto rounded-full bg-white/80" aria-label="Lọc nhóm hàng (lô)">
          <option value="">Mọi nhóm hàng</option>
          {categories.map((c) => (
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
        <Select value={older} onChange={(e) => (setOlder(e.target.value), setPage(1))} className="w-auto rounded-full bg-white/80" aria-label="Lọc tuổi lô">
          {AGE_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </Select>
        <div className="flex-1" />
        <ExportButton<LotRow>
          filename="ton-kho-theo-lo"
          sheetName="Tồn theo lô"
          testId="export-lots"
          disabled={!branchId || !data || data.total === 0}
          fetchRows={() => fetchAllPages<LotRow>(buildQuery)}
          columns={() => [
            { header: 'Mã hàng', value: (l) => l.product.code },
            { header: 'Tên hàng', value: (l) => l.product.name },
            { header: 'Nhóm hàng', value: (l) => l.product.category ?? '' },
            { header: 'Số lô / DOT', value: (l) => l.lotNo ?? '' },
            { header: 'Lô date', value: (l) => fmtLotMfg(l.mfgDate, l.mfgPrecision) ?? '' },
            { header: 'Tuổi lô', value: (l) => lotAge(l.mfgDate)?.text ?? '' },
            { header: 'Tồn lô', value: (l) => l.qtyLeft },
            { header: 'Đã nhập', value: (l) => l.qtyIn },
            { header: 'Đơn vị', value: (l) => l.product.unit ?? '' },
            ...(showCost ? [{ header: 'Giá vốn lô', value: (l: LotRow) => l.unitCost }] : []),
            { header: 'Ngày nhập kho', value: (l) => fmtDate(l.receivedAt) },
            { header: 'Nguồn', value: (l) => SOURCE[l.source] ?? l.source },
          ]}
        />
      </div>
      <Card className="overflow-hidden">
        {!data ? (
          <div className="grid place-items-center p-10">
            <Spinner className="h-6 w-6 text-brand-600" />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="m-cards w-full text-sm" data-testid="lot-table">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-5 py-3 font-semibold">Sản phẩm</th>
                    <th className="px-3 py-3 font-semibold">Số lô / DOT</th>
                    <th className="px-3 py-3 font-semibold">Lô date</th>
                    <th className="px-3 py-3 font-semibold">Tuổi lô</th>
                    <th className="px-3 py-3 text-right font-semibold">Tồn lô</th>
                    {showCost && <th className="px-3 py-3 text-right font-semibold">Giá vốn lô</th>}
                    <th className="px-5 py-3 font-semibold">Nhập kho</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((l) => {
                    const age = lotAge(l.mfgDate);
                    return (
                      <tr key={l.id} className="border-b border-slate-50 last:border-0" data-testid="lot-row">
                        <td className="px-5 py-3">
                          <Link href={`/danh-muc/${l.product.id}`} className="font-medium hover:text-brand-600">
                            {l.product.name}
                          </Link>
                          <div className="font-mono text-xs text-slate-500">
                            {l.product.code}
                            {l.product.category ? ` · ${l.product.category}` : ''}
                          </div>
                        </td>
                        <td data-label="Số lô / DOT" className="px-3 py-3 font-mono text-xs">
                          {l.lotNo ?? (l.source === 'DAU_KY' ? <span className="font-sans text-slate-400">Tồn đầu kỳ</span> : '—')}
                        </td>
                        <td data-label="Lô date" className="whitespace-nowrap px-3 py-3" data-testid="lot-mfg">
                          {fmtLotMfg(l.mfgDate, l.mfgPrecision) ?? <span className="text-slate-400">Chưa ghi</span>}
                        </td>
                        <td data-label="Tuổi lô" className="px-3 py-3">
                          {age ? <Badge tone={age.months >= 36 ? 'rose' : age.months >= 24 ? 'peach' : 'slate'}>{age.text}</Badge> : '—'}
                        </td>
                        <td data-label="Tồn lô" className="px-3 py-3 text-right font-semibold tabular-nums">
                          {fmtQty(l.qtyLeft)} <span className="text-xs font-normal text-slate-500">/ {fmtQty(l.qtyIn)}</span>
                        </td>
                        {showCost && <td data-label="Giá vốn lô" className="px-3 py-3 text-right tabular-nums text-slate-600">{l.unitCost === null ? '—' : fmtMoney(l.unitCost)}</td>}
                        <td data-label="Nhập kho" className="px-5 py-3 text-slate-500">
                          {fmtDate(l.receivedAt)}
                          <div className="text-xs">{SOURCE[l.source] ?? l.source}</div>
                        </td>
                      </tr>
                    );
                  })}
                  {!data.items.length && (
                    <tr>
                      <td colSpan={7} className="px-5 py-12 text-center text-slate-500">
                        Chưa có lô nào còn hàng. Ghi số lô / lô date khi nhập hàng (hoặc nhập từ file) để theo dõi theo lô.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={25} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
