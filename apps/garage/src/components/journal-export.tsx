'use client';

import type { ExportColumn } from '@cardiy/shared';
import { Spinner } from '@cardiy/ui';
import { BookOpenText } from 'lucide-react';
import { useState } from 'react';
import type { DateRange } from '@/components/date-range-filter';
import { api, ApiError } from '@/lib/api';
import { fmtDate, fmtMoney } from '@/lib/crm';
import { downloadTableExport } from '@/lib/export';

interface JournalRow {
  at: string;
  code: string;
  plate: string | null;
  customer: string;
  group: string;
  productCode: string | null;
  name: string;
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
  payment: string | null;
  advisor: string | null;
  technician: string | null;
  thuTm: number | null;
  thuCk: number | null;
  congNo: number | null;
  chiTm: number | null;
  chiCk: number | null;
  fundTm: number | null;
  fundNh: number | null;
  note: string | null;
  branch: string;
}
interface Journal {
  from: string;
  to: string;
  branch: string | null;
  seesFund: boolean;
  orders: number;
  opening: { tm: number; nh: number } | null;
  closing: { tm: number; nh: number } | null;
  totals: { amount: number; thuTm: number; thuCk: number; congNo: number; chiTm: number; chiCk: number };
  rows: JournalRow[];
}

const vn = (ymd: string) => ymd.split('-').reverse().join('/');

/** Xuất "Sổ nhập liệu": dòng hàng đơn hoàn thành + thu tiền + phiếu thu / chi + tồn quỹ (cột giống sheet garage đang dùng) */
export function JournalExportButton({ branch, range }: { branch: string; range: DateRange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setErr(null);
    try {
      const p = new URLSearchParams();
      if (range.from) p.set('from', range.from);
      if (range.to) p.set('to', range.to);
      if (branch) p.set('branchId', branch);
      const j = await api<Journal>(`/orders/journal?${p}`);
      const money = (h: string, f: (r: JournalRow) => number | null): ExportColumn<JournalRow> => ({ header: h, value: f, numFmt: 'money' });
      const cols: ExportColumn<JournalRow>[] = [
        { header: 'SỐ PHIẾU', value: (r) => r.code },
        { header: 'NGÀY', value: (r) => fmtDate(r.at) },
        { header: 'BIỂN SỐ XE', value: (r) => r.plate ?? '' },
        { header: 'KHÁCH HÀNG', value: (r) => r.customer },
        { header: 'NHÓM HÀNG', value: (r) => r.group },
        { header: 'MÃ HÀNG HOÁ', value: (r) => r.productCode ?? '' },
        { header: 'TÊN HÀNG HOÁ', value: (r) => r.name, width: 48 },
        { header: 'SỐ LƯỢNG', value: (r) => r.qty },
        money('ĐƠN GIÁ', (r) => r.unitPrice),
        money('THÀNH TIỀN', (r) => r.amount),
        { header: 'THANH TOÁN', value: (r) => r.payment ?? '' },
        { header: 'CVDV - SALE', value: (r) => r.advisor ?? '' },
        { header: 'KỸ THUẬT VIÊN', value: (r) => r.technician ?? '' },
        money('THU TIỀN MẶT', (r) => r.thuTm),
        money('THU CHUYỂN KHOẢN', (r) => r.thuCk),
        money('CÔNG NỢ', (r) => r.congNo),
        ...(j.seesFund
          ? [money('CHI TIỀN MẶT', (r) => r.chiTm), money('CHI CHUYỂN KHOẢN', (r) => r.chiCk), money('TỒN QUỸ TIỀN MẶT', (r) => r.fundTm), money('TỒN QUỸ NGÂN HÀNG', (r) => r.fundNh)]
          : []),
        { header: 'GHI CHÚ', value: (r) => r.note ?? '' },
        { header: 'CHI NHÁNH', value: (r) => r.branch },
      ];
      const t = j.totals;
      downloadTableExport({
        format: 'xlsx',
        filename: `so-nhap-lieu${j.branch ? `-${j.branch}` : ''}_${j.from}_${j.to}`,
        sheetName: 'Nhập liệu xuất',
        columns: cols,
        rows: j.rows,
        title: [
          `SỔ NHẬP LIỆU XUẤT${j.branch ? ` · CHI NHÁNH ${j.branch}` : ''} · ${vn(j.from)} – ${vn(j.to)}`,
          `${j.orders} đơn hoàn thành · Doanh thu ${fmtMoney(t.amount)} · Thu TM ${fmtMoney(t.thuTm)} · Thu CK ${fmtMoney(t.thuCk)} · Công nợ ${fmtMoney(t.congNo)}${j.seesFund ? ` · Chi TM ${fmtMoney(t.chiTm)} · Chi CK ${fmtMoney(t.chiCk)}` : ''}`,
          ...(j.opening && j.closing ? [`Tồn quỹ đầu kỳ: TM ${fmtMoney(j.opening.tm)} · NH ${fmtMoney(j.opening.nh)}  →  cuối kỳ: TM ${fmtMoney(j.closing.tm)} · NH ${fmtMoney(j.closing.nh)}`] : []),
        ],
      });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không xuất được sổ nhập liệu');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-end">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        title={range.from || range.to ? 'Xuất sổ nhập liệu theo khoảng ngày đang lọc' : 'Chưa chọn khoảng ngày: xuất tháng này'}
        data-testid="export-journal"
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
      >
        {busy ? <Spinner className="h-4 w-4 text-brand-600" /> : <BookOpenText className="h-4 w-4" />}
        {busy ? 'Đang xuất…' : 'Xuất sổ nhập liệu'}
      </button>
      {err && <span className="mt-1 text-xs text-rose-600">{err}</span>}
    </div>
  );
}
