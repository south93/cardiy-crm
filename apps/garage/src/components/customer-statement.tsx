'use client';

import type { ExportColumn } from '@cardiy/shared';
import { Alert, Card, Select, Spinner } from '@cardiy/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ALL_TIME, applyRange, DateRangeFilter, rangeSuffix, type DateRange } from '@/components/date-range-filter';
import { ExportButton } from '@/components/export-button';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney } from '@/lib/crm';

interface StatementRow {
  kind: 'HANG' | 'DIEU_CHINH' | 'THANH_TOAN' | 'THU_NO';
  at: string;
  code: string;
  orderId: string | null;
  branch: string;
  plate: string | null;
  description: string;
  qty: number | null;
  unitPrice: number | null;
  amount: number;
  /** Số đã thanh toán (dòng thanh toán / thu nợ) */
  paid: number;
  balance: number;
}

interface Statement {
  customer: { id: string; code: string; name: string; phone: string | null; address: string | null; taxCode: string | null };
  from: string | null;
  to: string | null;
  branch: string | null;
  opening: number;
  sales: number;
  paid: number;
  closing: number;
  orders: number;
  rows: StatementRow[];
}

type ExportRow = Partial<StatementRow> & { label?: string };

const vnDate = (ymd: string | null) => (ymd ? ymd.split('-').reverse().join('/') : '');
/** Tiền âm hiện trong ngoặc như sổ kế toán: (8.061.000) */
const money = (v: number) => (v < 0 ? `(${fmtMoney(-v)})` : fmtMoney(v));

/** Sao kê công nợ / đề nghị thanh toán: gộp mọi đơn của khách, từng dòng hàng, thanh toán, dư nợ luỹ kế */
export function CustomerStatement({ customerId }: { customerId: string }) {
  const { me } = useAuth();
  const [range, setRange] = useState<DateRange>(ALL_TIME);
  const [branchId, setBranchId] = useState('');
  const [d, setD] = useState<Statement | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams();
    applyRange(p, range);
    if (branchId) p.set('branchId', branchId);
    let on = true;
    setErr(null);
    api<Statement>(`/finance/debts/${customerId}/statement?${p}`)
      .then((x) => on && setD(x))
      .catch((e) => on && setErr(e instanceof ApiError ? e.message : 'Không tải được sao kê'));
    return () => {
      on = false;
    };
  }, [customerId, range, branchId]);

  if (err) return <Alert>{err}</Alert>;
  if (!d) return <Spinner className="h-6 w-6 text-brand-600" />;

  const period = d.from || d.to ? `${vnDate(d.from) || 'đầu'} – ${vnDate(d.to) || 'nay'}` : 'Toàn bộ';
  const openingLabel = d.from ? `Dư nợ đến hết ngày ${vnDate(new Date(new Date(`${d.from}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10))}` : 'Công nợ cũ (trước khi dùng phần mềm)';
  const exportRows: ExportRow[] = [{ label: openingLabel, balance: d.opening }, ...d.rows, { label: `TỔNG DƯ NỢ${d.branch ? ` ${d.branch}` : ''}`, amount: d.sales, paid: d.paid, balance: d.closing }];
  const cols: ExportColumn<ExportRow>[] = [
    { header: 'NGÀY', value: (r) => (r.at ? fmtDate(r.at) : '') },
    { header: 'CHỨNG TỪ', value: (r) => r.code ?? '' },
    { header: 'TÊN HÀNG', value: (r) => r.label ?? r.description ?? '', width: 52 },
    { header: 'BIỂN SỐ', value: (r) => r.plate ?? '' },
    { header: 'SL', value: (r) => r.qty ?? null },
    { header: 'ĐƠN GIÁ', value: (r) => r.unitPrice ?? null, numFmt: 'money' },
    { header: 'THÀNH TIỀN', value: (r) => (r.amount === undefined || (r.kind && r.paid && !r.amount) ? null : r.amount), numFmt: 'money' },
    { header: 'ĐÃ THANH TOÁN', value: (r) => (r.paid ? r.paid : null), numFmt: 'money' },
    { header: 'DƯ NỢ', value: (r) => r.balance ?? null, numFmt: 'money' },
    { header: 'CHI NHÁNH', value: (r) => r.branch ?? '' },
  ];
  const c = d.customer;

  return (
    <div className="space-y-3" data-testid="customer-statement">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <DateRangeFilter value={range} onChange={setRange} testId="statement-range" />
          {(me?.branches.length ?? 0) > 1 && (
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="w-auto rounded-full bg-white/80" aria-label="Chi nhánh sao kê">
              <option value="">Mọi chi nhánh</option>
              {me!.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </div>
        <ExportButton
          filename={`de-nghi-thanh-toan-${c.code}${rangeSuffix(range)}`}
          sheetName="Đề nghị thanh toán"
          label="Xuất đề nghị thanh toán"
          testId="export-statement"
          rows={exportRows}
          columns={cols}
          title={[
            'ĐỀ NGHỊ THANH TOÁN',
            `KHÁCH HÀNG: ${c.name}${c.phone ? ` · ${c.phone}` : ''}${c.taxCode ? ` · MST ${c.taxCode}` : ''}`,
            `Kỳ: ${period}${d.branch ? ` · Chi nhánh ${d.branch}` : ''} · ${d.orders} đơn · Dư nợ đầu kỳ ${fmtMoney(d.opening)} · Phát sinh ${fmtMoney(d.sales)} · Đã thanh toán ${fmtMoney(d.paid)} · Còn phải thanh toán ${fmtMoney(d.closing)}`,
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-testid="statement-summary">
        {(
          [
            [d.from ? 'Dư nợ đầu kỳ' : 'Công nợ cũ', d.opening, ''],
            [`Mua hàng (${d.orders} đơn)`, d.sales, ''],
            ['Đã thanh toán', d.paid, 'text-mint-700'],
            [d.closing < 0 ? 'Khách trả dư' : 'Còn phải thanh toán', Math.abs(d.closing), d.closing > 0 ? 'text-rose-600' : 'text-mint-700'],
          ] as const
        ).map(([label, v, tone]) => (
          <Card key={label} className="px-3 py-2.5">
            <div className="text-xs text-slate-500">{label}</div>
            <div className={`font-semibold tabular-nums ${tone}`}>{fmtMoney(v)}</div>
          </Card>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="max-h-[36rem] overflow-auto">
          <table className="m-cards w-full text-[13px]" data-testid="statement-table">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-semibold">Ngày</th>
                <th className="px-2 py-2 font-semibold">Chứng từ</th>
                <th className="px-2 py-2 font-semibold">Tên hàng</th>
                <th className="px-2 py-2 text-right font-semibold">SL</th>
                <th className="px-2 py-2 text-right font-semibold">Đơn giá</th>
                <th className="px-2 py-2 text-right font-semibold">Thành tiền</th>
                <th className="px-2 py-2 text-right font-semibold">Đã thanh toán</th>
                <th className="px-3 py-2 text-right font-semibold">Dư nợ</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-slate-100 bg-peach-100/50">
                <td className="m-hide" />
                <td className="m-hide" />
                <td className="px-2 py-1.5 font-medium m-full" data-label="Diễn giải">{openingLabel}</td>
                <td className="m-hide" />
                <td className="m-hide" />
                <td className="m-hide" />
                <td className="m-hide" />
                <td className="px-3 py-1.5 text-right font-semibold tabular-nums" data-label="Dư nợ">{money(d.opening)}</td>
              </tr>
              {d.rows.map((r, i) => {
                const pay = r.kind === 'THANH_TOAN' || r.kind === 'THU_NO';
                return (
                  <tr key={i} className={`border-t border-slate-100 align-top ${pay ? 'bg-mint-100/40' : ''}`} data-testid="statement-row">
                    <td className="px-3 py-1.5 whitespace-nowrap" data-label="Ngày">{fmtDate(r.at)}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap" data-label="Chứng từ">
                      {r.orderId ? (
                        <Link href={`/don-hang/${r.orderId}`} className="font-mono text-xs text-brand-700 hover:underline">
                          {r.code}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs">{r.code}</span>
                      )}
                      <span className="block text-[11px] text-slate-400">
                        {r.branch}
                        {r.plate && ` · ${r.plate}`}
                      </span>
                    </td>
                    <td className={`px-2 py-1.5 m-full ${r.kind === 'DIEU_CHINH' ? 'italic text-slate-500' : ''}`} data-label="Tên hàng">{r.description}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums" data-label="SL">{r.qty ?? ''}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums" data-label="Đơn giá">{r.unitPrice !== null ? fmtMoney(r.unitPrice) : ''}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums" data-label="Thành tiền">{pay ? '' : money(r.amount)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-mint-700" data-label="Đã thanh toán">{r.paid ? fmtMoney(r.paid) : ''}</td>
                    <td className="px-3 py-1.5 text-right font-medium tabular-nums" data-label="Dư nợ">{money(r.balance)}</td>
                  </tr>
                );
              })}
              {!d.rows.length && (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                    Không có đơn hoàn thành / thanh toán nào trong kỳ này.
                  </td>
                </tr>
              )}
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                <td className="m-hide" />
                <td className="m-hide" />
                <td className="px-2 py-2 m-full" data-label="Tổng">TỔNG DƯ NỢ{d.branch ? ` ${d.branch}` : ''}</td>
                <td className="m-hide" />
                <td className="m-hide" />
                <td className="px-2 py-2 text-right tabular-nums" data-label="Thành tiền">{money(d.sales)}</td>
                <td className="px-2 py-2 text-right tabular-nums text-mint-700" data-label="Đã thanh toán">{fmtMoney(d.paid)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${d.closing > 0 ? 'text-rose-600' : ''}`} data-label="Dư nợ" data-testid="statement-closing">
                  {money(d.closing)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-xs text-slate-500">Chỉ tính đơn đã hoàn thành / đã giao. Đơn đang sửa (và tiền cọc của đơn đó) chưa vào công nợ.</p>
    </div>
  );
}
