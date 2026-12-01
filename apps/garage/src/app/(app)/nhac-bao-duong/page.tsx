'use client';

import { Alert, Badge, Card, Input, Select, Spinner, Tabs } from '@cardiy/ui';
import { Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { Pager } from '@/components/pager';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtKm, MAINT_STATE, type MaintenanceBoard } from '@/lib/fleet-board';

type View = 'can-xu-ly' | 'qua-han' | 'sap-den' | 'binh-thuong' | 'tat-ca';
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('vi-VN', { timeZone: 'UTC' }) : '—');
const interval = (km: number | null, months: number | null) => [km ? fmtKm(km) : '', months ? `${months} tháng` : ''].filter(Boolean).join(' hoặc ') || '—';

function Board() {
  const { can } = useAuth();
  const [view, setView] = useState<View>('can-xu-ly');
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<MaintenanceBoard | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ view, page: String(page), pageSize: '30' });
    if (category) p.set('category', category);
    if (q.trim()) p.set('q', q.trim());
    try {
      setData(await api<MaintenanceBoard>(`/fleet/maintenance?${p}`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Không tải được danh sách');
    }
  }, [view, category, q, page]);
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const c = data?.counts;
  return (
    <div className="space-y-4" data-testid="maintenance-board">
      <p className="text-sm text-slate-600">
        Mỗi lần lắp / thay <b>lốp, dầu nhớt, ắc quy…</b> được ghi ngày, số km lúc thay; hệ thống tính số km đã chạy và nhắc theo <b>km hoặc thời gian</b> tuỳ hạng mục. Ghi lần thay mới ở trang chi
        tiết xe (khối &quot;Theo dõi sử dụng &amp; Nhắc bảo dưỡng&quot;) hoặc tự động khi giao xe có hạng mục khớp định mức.
        {can('settings.manage') && (
          <>
            {' '}
            Định mức km / tháng từng hạng mục:{' '}
            <Link href="/cai-dat" className="text-brand-600 hover:underline">
              Cài đặt
            </Link>
            .
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          tabs={[
            { value: 'can-xu-ly' as const, label: `Cần nhắc${c ? ` (${c['can-xu-ly']})` : ''}` },
            { value: 'qua-han' as const, label: `Đến hạn${c ? ` (${c['qua-han']})` : ''}` },
            { value: 'sap-den' as const, label: `Sắp đến hạn${c ? ` (${c['sap-den']})` : ''}` },
            { value: 'binh-thuong' as const, label: `Bình thường${c ? ` (${c['binh-thuong']})` : ''}` },
            { value: 'tat-ca' as const, label: 'Tất cả' },
          ]}
          value={view}
          onChange={(v) => (setView(v), setPage(1))}
        />
        <Select value={category} onChange={(e) => (setCategory(e.target.value), setPage(1))} className="w-auto rounded-full bg-white/80" aria-label="Hạng mục">
          <option value="">Mọi hạng mục</option>
          {data?.categories.map((x) => (
            <option key={x.code} value={x.code}>
              {x.name}
            </option>
          ))}
        </Select>
        <div className="relative w-full md:w-64">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Biển số, tên, SĐT chủ xe…" className="rounded-full bg-white/80 pl-10" aria-label="Tìm xe" />
        </div>
        {data && (
          <ExportButton
            filename="nhac-bao-duong"
            sheetName="Nhắc bảo dưỡng"
            testId="export-maintenance"
            rows={data.items}
            columns={[
              { header: 'Biển số', value: (r) => r.vehicle.plate },
              { header: 'Chủ xe', value: (r) => r.owner?.name ?? '' },
              { header: 'SĐT', value: (r) => r.owner?.phone ?? '' },
              { header: 'Hạng mục', value: (r) => r.itemName },
              { header: 'Ngày lắp / thay', value: (r) => r.installedAt },
              { header: 'Km lúc thay', value: (r) => r.installedKm ?? '' },
              { header: 'Km đã chạy', value: (r) => r.kmDriven ?? '' },
              { header: 'Hạn kế tiếp (km)', value: (r) => r.nextDueKm ?? '' },
              { header: 'Hạn kế tiếp (ngày)', value: (r) => r.nextDueDate ?? '' },
              { header: 'Tình trạng', value: (r) => r.reasonText },
            ]}
          />
        )}
      </div>
      {error && <Alert>{error}</Alert>}

      <Card className="overflow-x-auto p-0">
        {!data ? (
          <div className="p-6">
            <Spinner className="h-6 w-6 text-brand-600" />
          </div>
        ) : (
          <table className="m-cards w-full text-sm" data-testid="maintenance-table">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs text-slate-500">
                <th className="px-4 py-2.5 font-medium">Xe · chủ xe</th>
                <th className="px-3 py-2.5 font-medium">Hạng mục</th>
                <th className="px-3 py-2.5 font-medium">Lắp / thay</th>
                <th className="px-3 py-2.5 text-right font-medium">Đã chạy</th>
                <th className="px-3 py-2.5 font-medium">Định mức</th>
                <th className="px-3 py-2.5 font-medium">Hạn kế tiếp</th>
                <th className="px-3 py-2.5 font-medium">Tình trạng</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 align-top last:border-0" data-testid="maintenance-row">
                  <td className="px-4 py-3">
                    <Link href={`/xe/${r.vehicle.id}`} className="font-semibold text-brand-700 hover:underline">
                      {r.vehicle.plate}
                    </Link>
                    <div className="text-xs text-slate-500">{[r.vehicle.make, r.vehicle.model].filter(Boolean).join(' ')}</div>
                    {r.owner && (
                      <div className="mt-1 text-xs">
                        {r.owner.name}
                        {r.owner.phone && <span className="text-slate-500"> · {r.owner.phone}</span>}
                      </div>
                    )}
                  </td>
                  <td data-label="Hạng mục" className="px-3 py-3 font-medium">{r.itemName}</td>
                  <td data-label="Lắp / thay" className="whitespace-nowrap px-3 py-3">
                    <div>{day(r.installedAt)}</div>
                    <div className="text-xs text-slate-500">{fmtKm(r.installedKm)}</div>
                  </td>
                  <td data-label="Đã chạy" className="whitespace-nowrap px-3 py-3 text-right tabular-nums" data-testid="maintenance-km-driven">
                    {fmtKm(r.kmDriven)}
                    <div className="text-xs text-slate-500">ODO {fmtKm(r.currentKm)}</div>
                  </td>
                  <td data-label="Định mức" className="px-3 py-3 text-xs">{interval(r.intervalKm, r.intervalMonths)}</td>
                  <td data-label="Hạn kế tiếp" className="whitespace-nowrap px-3 py-3">
                    {r.nextDueKm !== null && <div className="tabular-nums">{fmtKm(r.nextDueKm)}</div>}
                    {r.nextDueDate && <div className="text-xs text-slate-500">{day(r.nextDueDate)}</div>}
                  </td>
                  <td data-label="Tình trạng" className="px-3 py-3">
                    <Badge tone={MAINT_STATE[r.alertState].tone}>{MAINT_STATE[r.alertState].label}</Badge>
                    <div className="mt-1 max-w-[16rem] text-xs text-slate-600">{r.reasonText}</div>
                  </td>
                </tr>
              ))}
              {!data.items.length && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-500">
                    Không có hạng mục nào trong mục này.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </Card>
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </div>
  );
}

export default function MaintenanceBoardPage() {
  return (
    <RequirePermission permission="vehicle.view">
      <Board />
    </RequirePermission>
  );
}
