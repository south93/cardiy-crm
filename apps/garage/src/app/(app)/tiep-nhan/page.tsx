'use client';

import { nextOilChange, OIL_TYPES, VEHICLE_COLORS, VEHICLE_MAKES, type OilTypeCode } from '@cardiy/shared';
import { Alert, Button, Spinner } from '@cardiy/ui';
import { Camera, Check, ChevronUp, History, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { useCurrentBranch } from '@/lib/branch';
import { fmtDate } from '@/lib/crm';
import { convertImageToWebp } from '@/lib/image-webp';

type PhotoSlot = 'Đầu xe' | 'Đuôi xe' | 'Phiếu giấy';
const SLOTS: { tag: PhotoSlot; required?: boolean }[] = [{ tag: 'Đầu xe', required: true }, { tag: 'Đuôi xe' }, { tag: 'Phiếu giấy' }];

interface Lookup {
  plate: string | null;
  vehicle: { id: string; make: string | null; model: string | null; year: number | null; color: string | null; vin: string | null; tireSize: string | null; odometerKm: number | null } | null;
  owner?: { id: string; name: string; phone: string | null } | null;
  lastMaintenance?: { date: string; km: number | null; oilType: OilTypeCode | null; nextDueKm: number | null; nextDueDate: string | null } | null;
  openOrder?: { id: string; code: string; status: string } | null;
}

interface Form {
  plate: string;
  km: string;
  phone: string;
  name: string;
  make: string;
  makeOther: string;
  model: string;
  year: string;
  tireSize: string;
  color: string;
  vin: string;
  maintDate: string;
  maintKm: string;
  oilType: OilTypeCode;
  note: string;
}
const EMPTY: Form = { plate: '', km: '', phone: '', name: '', make: '', makeOther: '', model: '', year: '', tireSize: '', color: '', vin: '', maintDate: '', maintKm: '', oilType: 'KHOANG', note: '' };

const digits = (s: string) => s.replace(/\D/g, '');
const kmText = (s: string) => (digits(s) ? Number(digits(s)).toLocaleString('vi-VN') : '');
const YEARS = Array.from({ length: new Date().getFullYear() + 1 - 1985 + 1 }, (_, i) => String(new Date().getFullYear() + 1 - i));

function Section({ n, title, hint, children, id }: { n: number; title: string; hint?: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
      <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
        <h2 className="text-[15px] font-semibold text-brand-800">
          {n}. {title}
        </h2>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      <div className="space-y-4 p-4 sm:p-5">{children}</div>
    </section>
  );
}

function Label({ htmlFor, children, required, right }: { htmlFor: string; children: ReactNode; required?: boolean; right?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-center justify-between">
      <label htmlFor={htmlFor} className="text-sm font-medium text-slate-700">
        {children}
        {required && <span className="text-rose-500"> *</span>}
      </label>
      {right}
    </div>
  );
}

/** Dưới lg: danh sách hồ sơ chuẩn ở cuối trang + thanh lưu cố định dưới cùng */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

const input = 'h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

function IntakePage() {
  const router = useRouter();
  const branchId = useCurrentBranch();
  const narrow = useNarrow();
  const [f, setF] = useState<Form>(EMPTY);
  const [photos, setPhotos] = useState<Partial<Record<PhotoSlot, { fileId: string; url: string } | 'uploading'>>>({});
  const [found, setFound] = useState<Lookup | null>(null);
  const [reused, setReused] = useState(false);
  const [knownCustomer, setKnownCustomer] = useState<{ name: string } | null>(null);
  const [tireOptions, setTireOptions] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRefs = useRef<Partial<Record<PhotoSlot, HTMLInputElement | null>>>({});
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const make = f.make === 'Khác' ? f.makeOther.trim() : f.make;

  // Tra biển số: xe đã có hồ sơ → gợi ý dùng lại
  useEffect(() => {
    const p = f.plate.replace(/[^A-Za-z0-9]/g, '');
    if (p.length < 6) {
      setFound(null);
      return;
    }
    const t = setTimeout(() => {
      api<Lookup>(`/intake/lookup?plate=${encodeURIComponent(f.plate)}`).then(setFound, () => setFound(null));
    }, 400);
    return () => clearTimeout(t);
  }, [f.plate]);

  // SĐT khách quen → điền sẵn tên
  useEffect(() => {
    if (digits(f.phone).length < 9) {
      setKnownCustomer(null);
      return;
    }
    const t = setTimeout(() => {
      api<{ name: string } | null>(`/intake/customer?phone=${encodeURIComponent(f.phone)}`).then(
        (c) => {
          setKnownCustomer(c);
          if (c) setF((x) => (x.name.trim() ? x : { ...x, name: c.name }));
        },
        () => setKnownCustomer(null),
      );
    }, 400);
    return () => clearTimeout(t);
  }, [f.phone]);

  // Cỡ lốp hay gặp của cùng hãng + dòng
  useEffect(() => {
    if (!make || !f.model.trim()) {
      setTireOptions([]);
      return;
    }
    const t = setTimeout(() => {
      api<string[]>(`/intake/tire-sizes?make=${encodeURIComponent(make)}&model=${encodeURIComponent(f.model.trim())}`).then(setTireOptions, () => setTireOptions([]));
    }, 400);
    return () => clearTimeout(t);
  }, [make, f.model]);

  function reuse() {
    if (!found?.vehicle) return;
    const v = found.vehicle;
    const known = v.make && (VEHICLE_MAKES as readonly string[]).includes(v.make);
    const lm = found.lastMaintenance;
    setF((x) => ({
      ...x,
      phone: found.owner?.phone ?? x.phone,
      name: found.owner?.name ?? x.name,
      make: v.make ? (known ? v.make : 'Khác') : x.make,
      makeOther: v.make && !known ? v.make : x.makeOther,
      model: v.model ?? x.model,
      year: v.year ? String(v.year) : x.year,
      color: v.color ?? x.color,
      vin: v.vin ?? x.vin,
      tireSize: v.tireSize ?? x.tireSize,
      maintDate: lm?.date ?? x.maintDate,
      maintKm: lm?.km != null ? kmText(String(lm.km)) : x.maintKm,
      oilType: lm?.oilType ?? x.oilType,
    }));
    setReused(true);
  }

  async function upload(tag: PhotoSlot, file?: File) {
    if (!file) return;
    setErr(null);
    setPhotos((p) => ({ ...p, [tag]: 'uploading' }));
    try {
      const webp = await convertImageToWebp(file);
      const form = new FormData();
      form.append('file', webp);
      const r = await api<{ id: string; url: string }>('/files', { form });
      setPhotos((p) => ({ ...p, [tag]: { fileId: r.id, url: r.url } }));
    } catch (e) {
      setPhotos((p) => ({ ...p, [tag]: undefined }));
      setErr(e instanceof ApiError ? e.message : 'Không tải được ảnh');
    }
  }

  const oil = OIL_TYPES.find((o) => o.code === f.oilType)!;
  const due = nextOilChange({ date: f.maintDate || null, km: digits(f.maintKm) ? Number(digits(f.maintKm)) : null }, oil);
  const head = photos['Đầu xe'];

  const checks = useMemo(() => {
    const req = [
      { key: 'plate', label: 'Biển số', ok: f.plate.replace(/[^A-Za-z0-9]/g, '').length >= 6 },
      { key: 'name', label: 'Tên chủ xe', ok: !!f.name.trim() },
      { key: 'phone', label: 'Số điện thoại', ok: digits(f.phone).length >= 9 },
      { key: 'make', label: 'Hãng xe', ok: !!make },
      { key: 'model', label: 'Dòng xe', ok: !!f.model.trim() },
      { key: 'km', label: 'Số km', ok: digits(f.km) !== '' },
      { key: 'photo', label: 'Ảnh đầu xe', ok: !!head && head !== 'uploading' },
    ];
    const std = [
      { key: 'year', label: 'Đời xe', ok: !!f.year },
      { key: 'color', label: 'Màu xe', ok: !!f.color },
      { key: 'vin', label: 'Số VIN', ok: f.vin.replace(/\s/g, '').length === 17 },
      { key: 'tire', label: 'Cỡ lốp', ok: !!f.tireSize.trim() },
    ];
    return { req, std };
  }, [f, make, head]);
  const done = checks.req.filter((c) => c.ok).length + checks.std.filter((c) => c.ok).length;
  const missing = checks.req.filter((c) => !c.ok).map((c) => c.label);

  function focusField(key: string) {
    const el = document.getElementById(`f-${key}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) setTimeout(() => el.focus(), 300);
    if (key === 'photo') fileRefs.current['Đầu xe']?.click();
  }

  async function save() {
    if (missing.length || saving) return;
    setSaving(true);
    setErr(null);
    try {
      const r = await api<{ orderId: string; code: string }>('/intake', {
        body: {
          branchId,
          plate: f.plate,
          odometerKm: Number(digits(f.km)),
          phone: f.phone,
          ownerName: f.name,
          make,
          model: f.model,
          year: f.year || null,
          color: f.color || null,
          vin: f.vin.replace(/\s/g, '') || null,
          tireSize: f.tireSize || null,
          lastMaintenance: f.maintDate || digits(f.maintKm) ? { date: f.maintDate || null, km: digits(f.maintKm) ? Number(digits(f.maintKm)) : null, oilType: f.oilType } : null,
          note: f.note || null,
          photos: SLOTS.flatMap((s) => {
            const p = photos[s.tag];
            return p && p !== 'uploading' ? [{ fileId: p.fileId, tag: s.tag }] : [];
          }),
        },
      });
      router.push(`/don-hang/${r.orderId}`);
    } catch (e) {
      setErr(e instanceof ApiError ? (e.errors?.[0]?.message ?? e.message) : 'Không lưu được hồ sơ');
      setSaving(false);
    }
  }

  const Checklist = ({ compact = false }: { compact?: boolean }) => (
    <div className={compact ? '' : 'rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs'} data-testid="intake-checklist">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-brand-800">Hồ sơ chuẩn</span>
        <span className="text-lg font-bold text-brand-800" data-testid="intake-score">
          {done}/11
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(done / 11) * 100}%` }} />
      </div>
      {(
        [
          ['Bắt buộc khi nhận xe', checks.req, 'text-rose-400'],
          ['Để đủ hồ sơ chuẩn', checks.std, 'text-amber-400'],
        ] as const
      ).map(([title, list, tone]) => (
        <div key={title} className="mt-4">
          <div className="mb-1 flex justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span>{title}</span>
            <span>
              {list.filter((c) => c.ok).length}/{list.length}
            </span>
          </div>
          <ul className="space-y-0.5">
            {list.map((c) => (
              <li key={c.key} className="flex items-center gap-2 py-1 text-sm">
                {c.ok ? <Check className="h-4 w-4 rounded-full bg-emerald-500 p-0.5 text-white" /> : <span className={`h-4 w-4 rounded-full border-2 border-dashed border-current ${tone}`} />}
                <span className={`flex-1 ${c.ok ? 'text-slate-500' : ''}`}>{c.label}</span>
                {!c.ok && (
                  <button type="button" className="text-xs font-medium text-brand-600 hover:underline" onClick={() => focusField(c.key)}>
                    Nhập
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <Button className="mt-4 w-full" disabled={!!missing.length || saving} onClick={save} data-testid="intake-save">
        {saving ? 'Đang lưu…' : 'Lưu hồ sơ'}
      </Button>
      {missing.length > 0 && <p className="mt-2 text-xs text-rose-600">Cần thêm: {missing.join(', ')}</p>}
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl pb-28 lg:pb-6" data-testid="intake-page">
      <p className="mb-4 text-sm text-slate-500">Chụp ảnh, nhập biển số và số km. Xe đã có hồ sơ thì chỉ cần bấm dùng lại.</p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
        <div className="space-y-4">
          {err && <Alert>{err}</Alert>}

          <Section n={1} title="Ảnh xe" hint="Ảnh đầu xe phải thấy rõ biển số" id="f-photo">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {SLOTS.map((s) => {
                const p = photos[s.tag];
                return (
                  <div key={s.tag}>
                    <div className="mb-1.5 text-xs font-medium text-slate-600">
                      {s.tag}
                      {s.required && <span className="text-rose-500"> *</span>}
                    </div>
                    <div className={`relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl border-2 border-dashed ${s.required ? 'border-brand-300 bg-brand-50/30' : 'border-slate-200 bg-slate-50/50'}`}>
                      {p === 'uploading' ? (
                        <Spinner className="h-6 w-6 text-brand-600" />
                      ) : p ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.url} alt={s.tag} className="h-full w-full object-cover" />
                          <button type="button" onClick={() => setPhotos((x) => ({ ...x, [s.tag]: undefined }))} className="absolute right-1.5 top-1.5 rounded-full bg-slate-900/60 p-1 text-white" aria-label={`Bỏ ảnh ${s.tag}`}>
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <button type="button" onClick={() => fileRefs.current[s.tag]?.click()} className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-slate-500" aria-label={`Chụp ảnh ${s.tag}`}>
                          <Camera className="h-6 w-6 text-slate-500" />
                          Chụp ảnh
                        </button>
                      )}
                    </div>
                    <input
                      ref={(el) => {
                        fileRefs.current[s.tag] = el;
                      }}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        void upload(s.tag, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                      data-testid={`photo-${s.tag === 'Đầu xe' ? 'front' : s.tag === 'Đuôi xe' ? 'back' : 'paper'}`}
                    />
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-slate-500">Ảnh được thu nhỏ rồi tải lên hệ thống khi bạn chọn.</p>
          </Section>

          <Section n={2} title="Biển số và số km">
            <div>
              <Label htmlFor="f-plate" required>
                Biển số
              </Label>
              <input
                id="f-plate"
                value={f.plate}
                onChange={(e) => (set({ plate: e.target.value.toUpperCase() }), setReused(false))}
                placeholder="51G-123.45"
                className={`${input} h-14 text-center font-mono text-2xl font-semibold tracking-widest uppercase`}
                autoComplete="off"
              />
              {found?.vehicle && (
                <div className="mt-2 rounded-xl bg-sky-100/70 p-3 text-sm" data-testid="intake-found">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <History className="mr-1 inline h-4 w-4 text-sky-700" />
                      Xe đã có hồ sơ: <b>{[found.vehicle.make, found.vehicle.model, found.vehicle.year].filter(Boolean).join(' ') || found.plate}</b>
                      {found.owner && ` · ${found.owner.name}`}
                      {found.vehicle.odometerKm != null && ` · lần trước ${found.vehicle.odometerKm.toLocaleString('vi-VN')} km`}
                    </span>
                    {!reused ? (
                      <Button variant="outline" onClick={reuse} data-testid="intake-reuse">
                        Dùng lại hồ sơ
                      </Button>
                    ) : (
                      <span className="text-xs font-medium text-emerald-700">✓ Đã điền từ hồ sơ</span>
                    )}
                  </div>
                  {found.openOrder && (
                    <p className="mt-2 text-rose-700">
                      Xe đang có đơn{' '}
                      <Link href={`/don-hang/${found.openOrder.id}`} className="font-mono font-semibold underline">
                        {found.openOrder.code}
                      </Link>{' '}
                      chưa giao: mở đơn đó để làm tiếp.
                    </p>
                  )}
                </div>
              )}
            </div>
            <div>
              <Label htmlFor="f-km" required right={found?.vehicle?.odometerKm != null ? <span className="text-xs text-slate-500">Lần trước: {found.vehicle.odometerKm.toLocaleString('vi-VN')} km</span> : null}>
                Số km trên đồng hồ
              </Label>
              <div className="relative">
                <input id="f-km" inputMode="numeric" value={f.km} onChange={(e) => set({ km: kmText(e.target.value) })} placeholder="0" className={`${input} pr-12`} />
                <span className="pointer-events-none absolute right-3.5 top-3 text-sm text-slate-400">km</span>
              </div>
            </div>
          </Section>

          <Section n={3} title="Chủ xe">
            <div>
              <Label htmlFor="f-phone" required right={knownCustomer ? <span className="text-xs text-emerald-700">Khách quen: {knownCustomer.name}</span> : null}>
                Số điện thoại
              </Label>
              <input id="f-phone" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="0901 234 567" className={input} />
            </div>
            <div>
              <Label htmlFor="f-name" required>
                Tên chủ xe
              </Label>
              <input id="f-name" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Anh Nam, Công ty Vận tải An Bình" className={input} />
            </div>
          </Section>

          <Section n={4} title="Thông tin xe">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="f-make" required>
                  Hãng xe
                </Label>
                <select id="f-make" value={f.make} onChange={(e) => set({ make: e.target.value })} className={input}>
                  <option value="">Chọn hãng</option>
                  {VEHICLE_MAKES.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                  <option>Khác</option>
                </select>
                {f.make === 'Khác' && <input aria-label="Tên hãng khác" value={f.makeOther} onChange={(e) => set({ makeOther: e.target.value })} placeholder="Nhập tên hãng" className={`${input} mt-2`} />}
              </div>
              <div>
                <Label htmlFor="f-model" required>
                  Dòng xe
                </Label>
                <input id="f-model" value={f.model} onChange={(e) => set({ model: e.target.value })} placeholder="Ví dụ: Vios" className={input} />
              </div>
              <div>
                <Label htmlFor="f-year">Đời xe (năm sản xuất)</Label>
                <select id="f-year" value={f.year} onChange={(e) => set({ year: e.target.value })} className={input}>
                  <option value="">Chọn năm</option>
                  {YEARS.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="f-tire">Cỡ lốp</Label>
                <input id="f-tire" value={f.tireSize} onChange={(e) => set({ tireSize: e.target.value.toUpperCase() })} placeholder="185/60R15" className={`${input} font-mono`} />
                <p className="mt-1 text-xs text-slate-500">Đọc trên hông lốp, ví dụ 185/60R15.</p>
                {tireOptions.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="tire-options">
                    <span className="text-xs text-slate-500">Cùng dòng xe:</span>
                    {tireOptions.map((t) => (
                      <button key={t} type="button" onClick={() => set({ tireSize: t })} className={`rounded-full border px-2.5 py-1 font-mono text-[11px] ${f.tireSize === t ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 hover:border-brand-300'}`}>
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div id="f-color">
              <div className="mb-1.5 text-sm font-medium text-slate-700">Màu xe</div>
              <div className="flex flex-wrap gap-2">
                {VEHICLE_COLORS.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    aria-pressed={f.color === c.name}
                    onClick={() => set({ color: f.color === c.name ? '' : c.name })}
                    className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${f.color === c.name ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 hover:border-slate-300'}`}
                  >
                    {c.hex && <span className="h-3.5 w-3.5 rounded-full border border-slate-300" style={{ background: c.hex }} />}
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="f-vin" right={<span className="text-xs text-slate-500">{f.vin.replace(/\s/g, '').length}/17</span>}>
                Số VIN (số khung)
              </Label>
              <input id="f-vin" value={f.vin} maxLength={20} onChange={(e) => set({ vin: e.target.value.toUpperCase() })} placeholder="17 ký tự" className={`${input} font-mono`} />
              <p className="mt-1 text-xs text-slate-500">Xem trên cà vẹt (giấy đăng ký xe) hoặc góc dưới kính lái, phía tài xế.</p>
            </div>
          </Section>

          <Section n={5} title="Bảo dưỡng gần nhất" hint="Xem tem nhớt trên kính hoặc sổ bảo dưỡng. Không bắt buộc.">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="f-mdate">Ngày bảo dưỡng</Label>
                <input id="f-mdate" type="date" value={f.maintDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set({ maintDate: e.target.value })} className={input} />
              </div>
              <div>
                <Label htmlFor="f-mkm">Số km lúc bảo dưỡng</Label>
                <div className="relative">
                  <input id="f-mkm" inputMode="numeric" value={f.maintKm} onChange={(e) => set({ maintKm: kmText(e.target.value) })} placeholder="0" className={`${input} pr-12`} />
                  <span className="pointer-events-none absolute right-3.5 top-3 text-sm text-slate-400">km</span>
                </div>
              </div>
            </div>
            <div>
              <Label htmlFor="f-oil">Loại dầu và chu kỳ</Label>
              <select id="f-oil" value={f.oilType} onChange={(e) => set({ oilType: e.target.value as OilTypeCode })} className={input}>
                {OIL_TYPES.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                {oil.intervalKm.toLocaleString('vi-VN')} km hoặc {oil.intervalMonths} tháng, mốc nào đến trước.
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 px-3.5 py-3 text-sm" data-testid="intake-next-due">
              {due.dueKm != null || due.dueDate ? (
                <>
                  Bảo dưỡng tiếp theo: <b>{[due.dueKm != null ? `${due.dueKm.toLocaleString('vi-VN')} km` : null, due.dueDate ? fmtDate(due.dueDate) : null].filter(Boolean).join(' hoặc ')}</b>, mốc nào đến trước.
                </>
              ) : (
                <span className="text-slate-500">Nhập ngày và số km để tính hạn bảo dưỡng tiếp theo.</span>
              )}
            </div>
          </Section>

          <Section n={6} title="Ghi chú" hint="Không bắt buộc">
            <textarea id="f-note" value={f.note} onChange={(e) => set({ note: e.target.value })} rows={3} maxLength={2000} placeholder="Khách báo: phanh kêu khi đạp mạnh, đèn check engine sáng…" className={`${input} h-auto py-2.5`} aria-label="Ghi chú" />
          </Section>

          {/* Điện thoại: danh sách hồ sơ chuẩn ở cuối trang */}
          {narrow && (
            <div id="intake-checklist-mobile">
              <Checklist />
            </div>
          )}
        </div>

        {!narrow && (
          <aside className="lg:sticky lg:top-4">
            <Checklist />
          </aside>
        )}
      </div>

      {/* Điện thoại: thanh lưu cố định dưới cùng */}
      {narrow && (
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur" data-testid="intake-bottom-bar">
        <div className="flex items-center gap-3">
          <button type="button" className="flex min-w-0 flex-1 flex-col text-left" onClick={() => document.getElementById('intake-checklist-mobile')?.scrollIntoView({ behavior: 'smooth' })}>
            <span className="flex items-center gap-1 text-sm font-semibold text-brand-800">
              Hồ sơ chuẩn {done}/11 <ChevronUp className="h-4 w-4" />
            </span>
            {missing.length > 0 && <span className="truncate text-xs text-rose-600">Cần thêm: {missing.join(', ')}</span>}
          </button>
          <Button disabled={!!missing.length || saving} onClick={save} data-testid="intake-save-mobile">
            {saving ? 'Đang lưu…' : 'Lưu hồ sơ'}
          </Button>
        </div>
      </div>
      )}
    </div>
  );
}

export default function IntakeRoute() {
  return (
    <RequirePermission permission="ro.manage">
      <IntakePage />
    </RequirePermission>
  );
}
