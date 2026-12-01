'use client';

import { Badge, Button, Card, Input, Select, Spinner } from '@cardiy/ui';
import { FileUp, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { Pager } from '@/components/pager';
import { RequirePermission } from '@/components/require-permission';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysUntil, expiryText, expiryTone, fmtDate, fmtKm, type Paged } from '@/lib/crm';
import { fetchAllPages } from '@/lib/export';
import { badgeTypeLabel } from '@/lib/fleet';

interface Row {
  id: string;
  plate: string;
  plateValid: boolean;
  make: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  tireSize: string | null;
  odometerKm: number | null;
  registrationExpiry: string | null;
  insuranceExpiry: string | null;
  badgeNo: string | null;
  badgeType: string | null;
  badgeExpiry: string | null;
  owner: { id: string; name: string; phone: string | null } | null;
}

function VehiclesList() {
  const router = useRouter();
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<Row> | null>(null);

  const buildQuery = useCallback(
    (p: number, ps: number) => {
      const qs = new URLSearchParams({ page: String(p), pageSize: String(ps) });
      if (q.trim()) qs.set('q', q.trim());
      if (filter === 'expiring') qs.set('expiringDays', '30');
      if (filter === 'review') qs.set('needsReview', 'true');
      return `/vehicles?${qs}`;
    },
    [q, filter],
  );

  const load = useCallback(async () => {
    setData(await api<Paged<Row>>(buildQuery(page, 20)));
  }, [buildQuery, page]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 300);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full md:w-72">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Biển số, hãng, dòng xe, size lốp, màu, SĐT chủ…" className="rounded-full bg-white/80 pl-10" aria-label="Tìm xe" />
        </div>
        <Select value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} className="w-auto rounded-full bg-white/80" aria-label="Lọc xe">
          <option value="">Tất cả xe</option>
          <option value="expiring">Sắp hết hạn đăng kiểm / bảo hiểm / phù hiệu (30 ngày)</option>
          <option value="review">Biển số cần xem lại</option>
        </Select>
        <div className="flex-1" />
        <ExportButton<Row>
          filename="danh-sach-xe"
          sheetName="Danh sách xe"
          testId="export-vehicles"
          disabled={!data || data.total === 0}
          fetchRows={() => fetchAllPages<Row>(buildQuery)}
          columns={[
            { header: 'Biển số', value: (v) => v.plate },
            { header: 'Biển số hợp lệ', value: (v) => (v.plateValid ? 'Hợp lệ' : 'Cần xem lại') },
            { header: 'Hãng xe', value: (v) => v.make ?? '' },
            { header: 'Dòng xe', value: (v) => v.model ?? '' },
            { header: 'Đời xe', value: (v) => v.year },
            { header: 'Màu xe', value: (v) => v.color ?? '' },
            { header: 'Size lốp', value: (v) => v.tireSize ?? '' },
            { header: 'Chủ xe', value: (v) => v.owner?.name ?? '' },
            { header: 'SĐT chủ xe', value: (v) => v.owner?.phone ?? '' },
            { header: 'Số km', value: (v) => v.odometerKm },
            { header: 'Hạn đăng kiểm', value: (v) => (v.registrationExpiry ? fmtDate(v.registrationExpiry) : '') },
            { header: 'Hạn bảo hiểm', value: (v) => (v.insuranceExpiry ? fmtDate(v.insuranceExpiry) : '') },
            { header: 'Số phù hiệu', value: (v) => v.badgeNo ?? '' },
            { header: 'Loại phù hiệu', value: (v) => badgeTypeLabel(v.badgeType) },
            { header: 'Hạn phù hiệu', value: (v) => (v.badgeExpiry ? fmtDate(v.badgeExpiry) : '') },
          ]}
        />
        {can('data.import') && (
          <Link href="/xe/nhap" data-testid="vehicle-import-link">
            <Button variant="outline">
              <FileUp className="h-4 w-4" />
              Nhập từ Excel
            </Button>
          </Link>
        )}
      </div>
      <Card className="overflow-hidden">
        {!data ? (
          <div className="grid place-items-center p-10"><Spinner className="h-6 w-6 text-brand-600" /></div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="m-cards w-full text-sm" data-testid="vehicle-table">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-5 py-3 font-semibold">Biển số</th>
                    <th className="px-3 py-3 font-semibold">Hãng xe</th>
                    <th className="px-3 py-3 font-semibold">Dòng xe</th>
                    <th className="px-3 py-3 font-semibold">Đời xe</th>
                    <th className="px-3 py-3 font-semibold">Màu xe</th>
                    <th className="px-3 py-3 font-semibold">Size lốp</th>
                    <th className="px-3 py-3 font-semibold">Chủ xe</th>
                    <th className="px-3 py-3 font-semibold">Số km</th>
                    <th className="px-3 py-3 font-semibold">Đăng kiểm</th>
                    <th className="px-5 py-3 font-semibold">Bảo hiểm / Phù hiệu</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((v) => (
                    <tr key={v.id} onClick={() => router.push(`/xe/${v.id}`)} className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-white/70" data-testid="vehicle-row">
                      <td className="px-5 py-3">
                        <Link href={`/xe/${v.id}`} onClick={(e) => e.stopPropagation()} className="font-mono font-semibold hover:text-brand-600">{v.plate}</Link>
                        {!v.plateValid && <Badge tone="peach" className="ml-2">Cần xem lại</Badge>}
                      </td>
                      <td data-label="Hãng xe" className="px-3 py-3 text-slate-600">{v.make ?? '—'}</td>
                      <td data-label="Dòng xe" className="px-3 py-3 text-slate-600">{v.model ?? '—'}</td>
                      <td data-label="Đời xe" className="px-3 py-3 tabular-nums text-slate-600">{v.year ?? '—'}</td>
                      <td data-label="Màu xe" className="px-3 py-3 text-slate-600">{v.color ?? '—'}</td>
                      <td data-label="Size lốp" className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-600">{v.tireSize ?? '—'}</td>
                      <td data-label="Chủ xe" className="px-3 py-3">
                        {v.owner ? (
                          <Link href={`/khach-hang/${v.owner.id}`} onClick={(e) => e.stopPropagation()} className="hover:text-brand-600">
                            {v.owner.name} <span className="text-xs text-slate-500">{v.owner.phone ?? ''}</span>
                          </Link>
                        ) : (
                          <span className="text-slate-400">Chưa có chủ</span>
                        )}
                      </td>
                      <td data-label="Số km" className="px-3 py-3 text-slate-600">{fmtKm(v.odometerKm)}</td>
                      <td data-label="Đăng kiểm" className="px-3 py-3"><Badge tone={expiryTone(daysUntil(v.registrationExpiry))}>{expiryText(daysUntil(v.registrationExpiry), v.registrationExpiry)}</Badge></td>
                      <td data-label="Bảo hiểm / Phù hiệu" className="px-5 py-3">
                        <div className="flex flex-wrap gap-1">
                          {v.insuranceExpiry && (
                            <Badge tone={expiryTone(daysUntil(v.insuranceExpiry))}>
                              BH: {expiryText(daysUntil(v.insuranceExpiry), v.insuranceExpiry)}
                            </Badge>
                          )}
                          {v.badgeExpiry && (
                            <Badge tone={expiryTone(daysUntil(v.badgeExpiry))}>
                              PH: {expiryText(daysUntil(v.badgeExpiry), v.badgeExpiry)}
                            </Badge>
                          )}
                          {!v.insuranceExpiry && !v.badgeExpiry && <span className="text-slate-400">—</span>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!data.items.length && (
                    <tr><td colSpan={10} className="px-5 py-12 text-center text-slate-500">Không có xe phù hợp</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}

export default function VehiclesPage() {
  return (
    <RequirePermission permission="vehicle.view">
      <VehiclesList />
    </RequirePermission>
  );
}
