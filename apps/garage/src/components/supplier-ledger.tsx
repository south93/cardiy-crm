'use client';

import type { ExportColumn } from '@cardiy/shared';
import { Alert, Spinner } from '@cardiy/ui';
import { useEffect, useState } from 'react';
import { ALL_TIME, applyRange, DateRangeFilter, rangeSuffix, type DateRange } from '@/components/date-range-filter';
import { ExportButton } from '@/components/export-button';
import { api, ApiError } from '@/lib/api';
import { fmtDate, fmtMoney } from '@/lib/crm';

export interface SupplierLine {
  kind: 'NHAP' | 'TRA';
  docId: string;
  code: string;
  refNo: string | null;
  at: string;
  branch: string;
  productCode: string | null;
  description: string;
  unit: string | null;
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
  docTotal: number | null;
  paid: number | null;
  balance: number | null;
  by: string | null;
}

interface LinesResponse {
  supplier: { id: string; code: string; name: string; phone: string | null };
  from: string | null;
  to: string | null;
  seesCost: boolean;
  opening: number;
  purchased: number;
  paid: number;
  closing: number;
  rows: SupplierLine[];
}

/** Dòng xuất Excel: thêm dòng số dư đầu kỳ và dòng cộng cuối */
type ExportRow = SupplierLine & { stt: number | null; special?: 'opening' | 'total' };

const vnDate = (ymd: string | null) => (ymd ? ymd.split('-').reverse().join('/') : '');

/** Sổ chi tiết công nợ NCC theo từng mặt hàng nhập + phiếu trả tiền, số dư luỹ kế (giống file đối chiếu Excel) */
export function SupplierLedger({ supplierId }: { supplierId: string }) {
  const [range, setRange] = useState<DateRange>(ALL_TIME);
  const [d, setD] = useState<LinesResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams();
    applyRange(p, range);
    let on = true;
    setErr(null);
    api<LinesResponse>(`/finance/payables/${supplierId}/lines?${p}`)
      .then((x) => on && setD(x))
      .catch((e) => on && setErr(e instanceof ApiError ? e.message : 'Không tải được sổ chi tiết'));
    return () => {
      on = false;
    };
  }, [supplierId, range]);

  if (err) return <Alert>{err}</Alert>;
  if (!d) return <Spinner className="text-brand-600" />;

  // Đánh số thứ tự theo dòng hàng / phiếu trả
  const rows: ExportRow[] = d.rows.map((r, i) => ({ ...r, stt: i + 1 }));
  const period = d.from || d.to ? `${vnDate(d.from) || 'đầu'} – ${vnDate(d.to) || 'nay'}` : 'Toàn bộ';
  const blank: SupplierLine = { kind: 'NHAP', docId: '', code: '', refNo: null, at: '', branch: '', productCode: null, description: '', unit: null, qty: null, unitPrice: null, amount: null, docTotal: null, paid: null, balance: null, by: null };
  const exportRows: ExportRow[] = [
    { ...blank, stt: null, special: 'opening', description: d.from ? `Số dư đầu kỳ (đến hết ngày trước ${vnDate(d.from)})` : 'Nợ đầu kỳ', balance: d.opening },
    ...rows,
    { ...blank, stt: null, special: 'total', description: 'CỘNG PHÁT SINH TRONG KỲ', amount: d.purchased, paid: d.paid, balance: d.closing },
  ];
  const cols: ExportColumn<ExportRow>[] = [
    { header: 'STT', value: (r) => r.stt },
    { header: 'Số phiếu', value: (r) => r.code },
    { header: 'Ngày tháng', value: (r) => (r.at ? fmtDate(r.at) : '') },
    { header: 'Số HĐ NCC', value: (r) => r.refNo ?? '' },
    { header: 'Mã hàng', value: (r) => r.productCode ?? '' },
    { header: 'Diễn giải', value: (r) => r.description, width: 48 },
    { header: 'Nhập kho chi nhánh', value: (r) => r.branch },
    { header: 'Số lượng', value: (r) => r.qty },
    { header: 'Đơn giá', value: (r) => r.unitPrice, numFmt: 'money' },
    { header: 'Thành tiền', value: (r) => (r.special ? r.amount : (r.amount ?? r.docTotal)), numFmt: 'money' },
    { header: 'Đã thanh toán', value: (r) => r.paid, numFmt: 'money' },
    { header: 'Còn lại', value: (r) => r.balance, numFmt: 'money' },
    { header: 'Nhân sự', value: (r) => r.by ?? '' },
  ];

  return (
    <div className="space-y-3" data-testid="supplier-ledger">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateRangeFilter value={range} onChange={setRange} testId="ledger-range" />
        <ExportButton
          filename={`doi-chieu-cong-no-${d.supplier.code}${rangeSuffix(range)}`}
          sheetName="Đối chiếu công nợ"
          testId="export-supplier-lines"
          rows={exportRows}
          columns={cols}
          title={[`ĐỐI CHIẾU CÔNG NỢ NHÀ CUNG CẤP: ${d.supplier.name} (${d.supplier.code})`, `Kỳ: ${period} · Đầu kỳ: ${fmtMoney(d.opening)} · Nhập: ${fmtMoney(d.purchased)} · Đã trả: ${fmtMoney(d.paid)} · Còn lại: ${fmtMoney(d.closing)}`]}
        />
      </div>
      {!d.seesCost && <p className="text-xs text-slate-500">Bạn không có quyền xem giá nhập: chỉ hiện số lượng từng mặt hàng và tổng tiền mỗi phiếu.</p>}
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-testid="ledger-summary">
        {(
          [
            [d.from ? 'Số dư đầu kỳ' : 'Nợ đầu kỳ', d.opening, ''],
            ['Nhập trong kỳ', d.purchased, ''],
            ['Đã trả trong kỳ', d.paid, ''],
            ['Còn lại cuối kỳ', d.closing, 'text-rose-600'],
          ] as const
        ).map(([label, v, tone]) => (
          <div key={label} className="rounded-xl bg-slate-50 px-3 py-2">
            <div className="text-xs text-slate-500">{label}</div>
            <div className={`font-semibold tabular-nums ${tone}`}>{fmtMoney(v)}</div>
          </div>
        ))}
      </div>
      <div className="max-h-[28rem] overflow-auto rounded-xl border border-slate-100">
        <table className="m-cards w-full text-[13px]" data-testid="ledger-lines">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-2 py-2 font-semibold">#</th>
              <th className="px-2 py-2 font-semibold">Chứng từ</th>
              <th className="px-2 py-2 font-semibold">Diễn giải</th>
              <th className="px-2 py-2 font-semibold">CN</th>
              <th className="px-2 py-2 text-right font-semibold">SL</th>
              <th className="px-2 py-2 text-right font-semibold">Đơn giá</th>
              <th className="px-2 py-2 text-right font-semibold">Thành tiền</th>
              <th className="px-2 py-2 text-right font-semibold">Đã trả</th>
              <th className="px-2 py-2 text-right font-semibold">Còn lại</th>
              <th className="px-2 py-2 font-semibold">Nhân sự</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-slate-100 bg-slate-50/50 text-slate-500">
              <td className="m-hide" />
              <td className="m-hide" />
              <td className="px-2 py-1.5 m-full" data-label="Diễn giải">
                {d.from ? `Số dư đầu kỳ (trước ${vnDate(d.from)})` : 'Nợ đầu kỳ'}
              </td>
              <td className="m-hide" />
              <td className="m-hide" />
              <td className="m-hide" />
              <td className="m-hide" />
              <td className="m-hide" />
              <td className="px-2 py-1.5 text-right font-medium tabular-nums" data-label="Còn lại">
                {fmtMoney(d.opening)}
              </td>
              <td className="m-hide" />
            </tr>
            {rows.map((r) => (
              <tr key={`${r.docId}-${r.stt}`} className={`border-t border-slate-100 align-top ${r.kind === 'TRA' ? 'bg-mint-100/40' : ''}`} data-testid="ledger-line">
                <td className="px-2 py-1.5 text-slate-400" data-label="#">{r.stt}</td>
                <td className="px-2 py-1.5 whitespace-nowrap" data-label="Chứng từ">
                  <div className="font-mono text-xs">{r.code}</div>
                  <div className="text-xs text-slate-500">
                    {fmtDate(r.at)}
                    {r.refNo && ` · HĐ ${r.refNo}`}
                  </div>
                </td>
                <td className="px-2 py-1.5 m-full" data-label="Diễn giải">
                  {r.description}
                  {r.productCode && <span className="block font-mono text-[11px] text-slate-400">{r.productCode}</span>}
                </td>
                <td className="px-2 py-1.5" data-label="CN">{r.branch}</td>
                <td className="px-2 py-1.5 text-right tabular-nums" data-label="SL">{r.qty ?? ''}</td>
                <td className="px-2 py-1.5 text-right tabular-nums" data-label="Đơn giá">{r.unitPrice !== null ? fmtMoney(r.unitPrice) : ''}</td>
                <td className="px-2 py-1.5 text-right tabular-nums" data-label="Thành tiền">
                  {r.amount !== null ? fmtMoney(r.amount) : r.docTotal !== null ? <span title="Tổng phiếu">{fmtMoney(r.docTotal)}</span> : ''}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-mint-700" data-label="Đã trả">{r.paid ? fmtMoney(r.paid) : ''}</td>
                <td className="px-2 py-1.5 text-right font-medium tabular-nums" data-label="Còn lại">{r.balance !== null ? fmtMoney(r.balance) : ''}</td>
                <td className="px-2 py-1.5 text-xs text-slate-500" data-label="Nhân sự">{r.by ?? ''}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={10} className="px-3 py-8 text-center text-slate-500">
                  Không có phiếu nhập / phiếu trả nào trong kỳ này.
                  {d.opening > 0 && ' Số nợ hiện có là nợ đầu kỳ chuyển từ hệ thống cũ.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
