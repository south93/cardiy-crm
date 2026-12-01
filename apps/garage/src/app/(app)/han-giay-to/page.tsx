'use client';

import { Alert, Badge, Button, Card, CardTitle, Dialog, Field, Input, Select, Spinner, Tabs } from '@cardiy/ui';
import { Pencil, Search, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { Pager } from '@/components/pager';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { DOC_KINDS, DOC_STATE, docText, type ComplianceBoard, type ComplianceRow, type DocKind } from '@/lib/fleet-board';

type View = 'can-xu-ly' | 'qua-han' | 'sap-het' | 'con-han' | 'chua-co' | 'tat-ca';
const errMsg = (e: unknown, f: string) => (e instanceof ApiError ? (e.errors?.[0]?.message ?? e.message) : f);

/** Ô một loại giấy tờ: ngày hết hạn + còn / quá bao nhiêu ngày (màu theo trạng thái) */
function DocCell({ row, kind }: { row: ComplianceRow; kind: DocKind }) {
  const d = row.docs[kind];
  const st = DOC_STATE[d.state];
  return (
    <div className="min-w-[8.5rem]">
      {d.expiry ? <div className="tabular-nums">{new Date(d.expiry).toLocaleDateString('vi-VN', { timeZone: 'UTC' })}</div> : <div className="text-slate-400">Chưa nhập</div>}
      {d.expiry && (
        <Badge tone={st.tone} className="mt-0.5">
          {docText(d)}
        </Badge>
      )}
      <div className="mt-0.5 text-[11px] text-slate-500">
        Nhắc trước {d.remindDays} ngày{d.customRemind ? ' (riêng xe)' : ''}
      </div>
    </div>
  );
}

/** Sửa ngày hết hạn và số ngày nhắc trước riêng của một xe (để trống = dùng mặc định garage) */
function EditDialog({ row, defaults, onClose, onSaved }: { row: ComplianceRow; defaults: ComplianceBoard['defaults']; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    registrationExpiry: row.docs.DANG_KIEM.expiry ?? '',
    insuranceExpiry: row.docs.BAO_HIEM.expiry ?? '',
    badgeExpiry: row.docs.PHU_HIEU.expiry ?? '',
    badgeNo: row.badgeNo ?? '',
    registrationRemindDays: row.docs.DANG_KIEM.customRemind ? String(row.docs.DANG_KIEM.remindDays) : '',
    insuranceRemindDays: row.docs.BAO_HIEM.customRemind ? String(row.docs.BAO_HIEM.remindDays) : '',
    badgeRemindDays: row.docs.PHU_HIEU.customRemind ? String(row.docs.PHU_HIEU.remindDays) : '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const days = (v: string) => (v.trim() ? Number(v) : null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/vehicles/${row.vehicle.id}`, {
        method: 'PATCH',
        body: {
          registrationExpiry: f.registrationExpiry || null,
          insuranceExpiry: f.insuranceExpiry || null,
          badgeExpiry: f.badgeExpiry || null,
          badgeNo: f.badgeNo.trim() || null,
          registrationRemindDays: days(f.registrationRemindDays),
          insuranceRemindDays: days(f.insuranceRemindDays),
          badgeRemindDays: days(f.badgeRemindDays),
        },
      });
      onSaved();
    } catch (e) {
      setError(errMsg(e, 'Không lưu được'));
    } finally {
      setBusy(false);
    }
  };
  const rows: { label: string; date: keyof typeof f; remind: keyof typeof f; def: number }[] = [
    { label: 'Hạn đăng kiểm', date: 'registrationExpiry', remind: 'registrationRemindDays', def: defaults.registrationDays },
    { label: 'Hạn bảo hiểm', date: 'insuranceExpiry', remind: 'insuranceRemindDays', def: defaults.insuranceDays },
    { label: 'Hạn phù hiệu', date: 'badgeExpiry', remind: 'badgeRemindDays', def: defaults.badgeDays },
  ];
  return (
    <Dialog open onClose={onClose} title={`Hạn giấy tờ xe ${row.vehicle.plate}`}>
      <div className="space-y-3" data-testid="doc-edit-dialog">
        {error && <Alert>{error}</Alert>}
        {rows.map((r) => (
          <div key={r.date} className="grid grid-cols-2 gap-3">
            <Field label={r.label}>{(id) => <Input id={id} type="date" value={f[r.date]} onChange={set(r.date)} />}</Field>
            <Field label="Nhắc trước (ngày)" hint={`Để trống = mặc định ${r.def} ngày`}>
              {(id) => <Input id={id} inputMode="numeric" value={f[r.remind]} onChange={set(r.remind)} placeholder={String(r.def)} />}
            </Field>
          </div>
        ))}
        <Field label="Số phù hiệu">{(id) => <Input id={id} value={f.badgeNo} onChange={set('badgeNo')} placeholder="VD: HP-612409" />}</Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Huỷ
          </Button>
          <Button onClick={() => void save()} disabled={busy} data-testid="save-doc-dates">
            {busy && <Spinner />}
            Lưu
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Số ngày nhắc trước mặc định của garage (áp cho xe không đặt riêng) */
function DefaultsCard({ defaults, onSaved }: { defaults: ComplianceBoard['defaults']; onSaved: () => void }) {
  const [f, setF] = useState({ registrationDays: String(defaults.registrationDays), insuranceDays: String(defaults.insuranceDays), badgeDays: String(defaults.badgeDays) });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api('/care/settings', { method: 'PUT', body: { registrationDays: Number(f.registrationDays), insuranceDays: Number(f.insuranceDays), badgeDays: Number(f.badgeDays) } });
      setMsg({ ok: true, text: 'Đã lưu. Lịch gọi và tin nhắc tự động dùng số ngày mới.' });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e, 'Không lưu được') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-3 p-4 lg:p-5" data-testid="doc-defaults">
      <CardTitle className="flex items-center gap-2">
        <Settings2 className="h-4 w-4 text-brand-600" />
        Thời điểm gửi thông báo trước khi hết hạn (mặc định garage)
      </CardTitle>
      <div className="grid gap-3 sm:grid-cols-3">
        {(
          [
            ['registrationDays', 'Đăng kiểm'],
            ['insuranceDays', 'Bảo hiểm'],
            ['badgeDays', 'Phù hiệu'],
          ] as const
        ).map(([k, label]) => (
          <Field key={k} label={`${label}: nhắc trước (ngày)`}>
            {(id) => <Input id={id} inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={busy} data-testid="save-doc-defaults">
          {busy && <Spinner />}
          Lưu mặc định
        </Button>
        <span className="text-xs text-slate-500">Từng xe có thể đặt riêng ở nút Sửa. Gửi qua App / Zalo / SMS theo cài đặt nhắc tự động.</span>
      </div>
      {msg && <Alert tone={msg.ok ? 'mint' : 'rose'}>{msg.text}</Alert>}
    </Card>
  );
}

function Board() {
  const { can } = useAuth();
  const [type, setType] = useState<'ALL' | DocKind>('ALL');
  const [view, setView] = useState<View>('can-xu-ly');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ComplianceBoard | null>(null);
  const [editing, setEditing] = useState<ComplianceRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ type, view, page: String(page), pageSize: '30' });
    if (q.trim()) p.set('q', q.trim());
    try {
      setData(await api<ComplianceBoard>(`/fleet/compliance?${p}`));
      setError(null);
    } catch (e) {
      setError(errMsg(e, 'Không tải được danh sách'));
    }
  }, [type, view, q, page]);
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const c = data?.counts;
  const kinds: DocKind[] = type === 'ALL' ? ['DANG_KIEM', 'BAO_HIEM', 'PHU_HIEU'] : [type];
  return (
    <div className="space-y-4" data-testid="compliance-board">
      <p className="text-sm text-slate-600">
        Hồ sơ từng xe và hạn <b>đăng kiểm, bảo hiểm, phù hiệu</b>. Đến mốc nhắc, hệ thống tạo việc ở{' '}
        <Link href="/lich-goi" className="text-brand-600 hover:underline">
          Lịch gọi
        </Link>{' '}
        và gửi nhắc tự động (nếu đã bật).
      </p>
      {data && can('settings.manage') && <DefaultsCard defaults={data.defaults} onSaved={() => void load()} />}

      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          tabs={[
            { value: 'can-xu-ly' as const, label: `Cần xử lý${c ? ` (${c['can-xu-ly']})` : ''}` },
            { value: 'qua-han' as const, label: `Đã hết hạn${c ? ` (${c['qua-han']})` : ''}` },
            { value: 'sap-het' as const, label: `Sắp hết hạn${c ? ` (${c['sap-het']})` : ''}` },
            { value: 'con-han' as const, label: `Còn hạn${c ? ` (${c['con-han']})` : ''}` },
            { value: 'chua-co' as const, label: `Chưa nhập hạn${c ? ` (${c['chua-co']})` : ''}` },
            { value: 'tat-ca' as const, label: 'Tất cả xe' },
          ]}
          value={view}
          onChange={(v) => (setView(v), setPage(1))}
        />
        <Select value={type} onChange={(e) => (setType(e.target.value as 'ALL' | DocKind), setPage(1))} className="w-auto rounded-full bg-white/80" aria-label="Loại giấy tờ">
          <option value="ALL">Mọi loại giấy tờ</option>
          {DOC_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </Select>
        <div className="relative w-full md:w-64">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Biển số, tên, SĐT chủ xe…" className="rounded-full bg-white/80 pl-10" aria-label="Tìm xe" />
        </div>
        {data && (
          <ExportButton
            filename="han-giay-to-xe"
            sheetName="Hạn giấy tờ"
            testId="export-compliance"
            rows={data.items}
            columns={[
              { header: 'Biển số', value: (r) => r.vehicle.plate },
              { header: 'Chủ xe', value: (r) => r.owner?.name ?? '' },
              { header: 'SĐT', value: (r) => r.owner?.phone ?? '' },
              ...DOC_KINDS.flatMap((k) => [
                { header: `Hạn ${k.label.toLowerCase()}`, value: (r: ComplianceRow) => r.docs[k.value].expiry ?? '' },
                { header: `${k.label}: tình trạng`, value: (r: ComplianceRow) => (r.docs[k.value].expiry ? docText(r.docs[k.value]) : 'Chưa nhập') },
              ]),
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
          <table className="m-cards w-full text-sm" data-testid="compliance-table">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs text-slate-500">
                <th className="px-4 py-2.5 font-medium">Xe · chủ xe</th>
                {kinds.map((k) => (
                  <th key={k} className="px-3 py-2.5 font-medium">
                    {DOC_KINDS.find((d) => d.value === k)!.label}
                  </th>
                ))}
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.vehicle.id} className="border-b border-slate-50 align-top last:border-0" data-testid="compliance-row">
                  <td className="px-4 py-3">
                    <Link href={`/xe/${r.vehicle.id}`} className="font-semibold text-brand-700 hover:underline">
                      {r.vehicle.plate}
                    </Link>
                    <div className="text-xs text-slate-500">{[r.vehicle.make, r.vehicle.model].filter(Boolean).join(' ')}</div>
                    {r.owner && (
                      <div className="mt-1 text-xs">
                        <Link href={`/khach-hang/${r.owner.id}`} className="hover:underline">
                          {r.owner.name}
                        </Link>
                        {r.owner.phone && <span className="text-slate-500"> · {r.owner.phone}</span>}
                      </div>
                    )}
                    {r.badgeNo && <div className="text-xs text-slate-500">Phù hiệu: {r.badgeNo}</div>}
                  </td>
                  {kinds.map((k) => (
                    <td key={k} data-label={DOC_KINDS.find((d) => d.value === k)!.label} className="px-3 py-3">
                      <DocCell row={r} kind={k} />
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right">
                    {can('vehicle.manage') && (
                      <Button variant="outline" className="px-3 py-1.5 text-xs" onClick={() => setEditing(r)} data-testid="edit-doc-dates">
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {!data.items.length && (
                <tr>
                  <td colSpan={kinds.length + 2} className="p-8 text-center text-slate-500">
                    Không có xe nào trong mục này.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </Card>
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      {editing && data && <EditDialog row={editing} defaults={data.defaults} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), void load())} />}
    </div>
  );
}

export default function ComplianceBoardPage() {
  return (
    <RequirePermission permission="vehicle.view">
      <Board />
    </RequirePermission>
  );
}
