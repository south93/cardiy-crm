'use client';

import { CalendarDays } from 'lucide-react';

/** Khoảng ngày lọc danh sách: from / to dạng YYYY-MM-DD ('' = không giới hạn) */
export interface DateRange {
  preset: DatePreset;
  from: string;
  to: string;
}
export type DatePreset = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'custom';

const PRESETS: { value: DatePreset; label: string }[] = [
  { value: 'all', label: 'Mọi thời gian' },
  { value: 'today', label: 'Hôm nay' },
  { value: 'yesterday', label: 'Hôm qua' },
  { value: 'week', label: 'Tuần này' },
  { value: 'month', label: 'Tháng này' },
  { value: 'lastMonth', label: 'Tháng trước' },
  { value: 'custom', label: 'Tuỳ chọn ngày…' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Khoảng ngày của một mốc chọn nhanh (tuần tính từ thứ Hai) */
export function presetRange(p: DatePreset, now = new Date()): { from: string; to: string } {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (p) {
    case 'today':
      return { from: ymd(d), to: ymd(d) };
    case 'yesterday': {
      const y = new Date(d.getTime() - 86_400_000);
      return { from: ymd(y), to: ymd(y) };
    }
    case 'week': {
      const monday = new Date(d);
      monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return { from: ymd(monday), to: ymd(d) };
    }
    case 'month':
      return { from: ymd(new Date(d.getFullYear(), d.getMonth(), 1)), to: ymd(d) };
    case 'lastMonth':
      return { from: ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: ymd(new Date(d.getFullYear(), d.getMonth(), 0)) };
    default:
      return { from: '', to: '' };
  }
}

export const ALL_TIME: DateRange = { preset: 'all', from: '', to: '' };

/** Thêm from / to vào tham số truy vấn */
export function applyRange(p: URLSearchParams, r: DateRange) {
  if (r.from) p.set('from', r.from);
  if (r.to) p.set('to', r.to);
}

/** Hậu tố tên file xuất Excel theo khoảng ngày (VD "_2026-11-01_2026-11-30") */
export function rangeSuffix(r: DateRange) {
  return r.from || r.to ? `_${r.from || 'dau'}_${r.to || 'nay'}` : '';
}

/** Chọn nhanh hôm nay / tuần / tháng… hoặc tự chọn từ ngày – đến ngày */
export function DateRangeFilter({ value, onChange, testId = 'date-range' }: { value: DateRange; onChange: (r: DateRange) => void; testId?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      <div className="relative">
        <CalendarDays className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <select
          aria-label="Khoảng thời gian"
          value={value.preset}
          onChange={(e) => {
            const preset = e.target.value as DatePreset;
            onChange(preset === 'custom' ? { preset, from: value.from || presetRange('month').from, to: value.to || presetRange('today').to } : { preset, ...presetRange(preset) });
          }}
          className="h-10 rounded-full border border-slate-200 bg-white/80 pl-9 pr-8 text-sm"
        >
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      {value.preset === 'custom' && (
        <>
          <input type="date" aria-label="Từ ngày" value={value.from} max={value.to || undefined} onChange={(e) => onChange({ ...value, from: e.target.value })} className="h-10 rounded-full border border-slate-200 bg-white/80 px-3 text-sm" />
          <span className="text-slate-400">–</span>
          <input type="date" aria-label="Đến ngày" value={value.to} min={value.from || undefined} onChange={(e) => onChange({ ...value, to: e.target.value })} className="h-10 rounded-full border border-slate-200 bg-white/80 px-3 text-sm" />
        </>
      )}
    </div>
  );
}
