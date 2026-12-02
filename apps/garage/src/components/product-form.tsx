'use client';

import { ORIGIN_COUNTRIES } from '@cardiy/shared';
import { Alert, Button, Checkbox, Field, Input, Select, Spinner } from '@cardiy/ui';
import { ImagePlus, Star, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Category } from '@/lib/inventory';
import { uploadImage } from '@/lib/marketplace';
import { moneyInput, parseMoney, type ItemKind } from '@/lib/orders';

export interface ProductFormValue {
  code: string;
  name: string;
  kind: ItemKind;
  categoryId: string;
  brand: string;
  /** Xuất xứ (tên nước) */
  origin: string;
  unit: string;
  salePrice: string;
  salePriceBd: string;
  vatPrice: string;
  costPrice: string;
  vehicleMakes: string[];
  minStock: string;
  mfgMonth: string;
  mfgYear: string;
  note: string;
  active: boolean;
  trackLots: boolean;
  /** Ảnh sản phẩm (ảnh đầu = ảnh chính) */
  images: ProductImage[];
}

export interface ProductImage {
  fileId: string;
  url: string;
}

export const emptyProduct = (categoryId = ''): ProductFormValue => ({ code: '', name: '', kind: 'PHU_TUNG', categoryId, brand: '', origin: '', unit: '', salePrice: '', salePriceBd: '', vatPrice: '', costPrice: '', vehicleMakes: [], minStock: '', mfgMonth: '', mfgYear: '', note: '', active: true, trackLots: false, images: [] });

/** Chọn hãng xe dùng được: bấm chip hãng hay gặp, hoặc gõ thêm. Không chọn = dùng cho mọi xe. */
function MakesField({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [makes, setMakes] = useState<string[]>([]);
  const [extra, setExtra] = useState('');
  useEffect(() => {
    api<string[]>('/products/vehicle-makes').then(setMakes, () => setMakes([]));
  }, []);
  const has = (m: string) => value.some((v) => v.toLowerCase() === m.toLowerCase());
  const toggle = (m: string) => onChange(has(m) ? value.filter((v) => v.toLowerCase() !== m.toLowerCase()) : [...value, m]);
  const shown = [...new Set([...value, ...makes.slice(0, 20)])];
  return (
    <div className="space-y-2" data-testid="makes-field">
      <div className="flex flex-wrap gap-1.5">
        {shown.map((m) => (
          <button key={m} type="button" onClick={() => toggle(m)} aria-pressed={has(m)} className={`rounded-full border px-2.5 py-1 text-xs ${has(m) ? 'border-brand-500 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300'}`}>
            {m}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Input
          aria-label="Thêm hãng xe khác"
          placeholder="Hãng khác…"
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && extra.trim()) {
              e.preventDefault();
              if (!has(extra.trim())) onChange([...value, extra.trim()]);
              setExtra('');
            }
          }}
          className="h-9 max-w-[200px]"
        />
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600">
            <X className="h-3 w-3" /> Bỏ chọn hết (dùng cho mọi xe)
          </button>
        )}
      </div>
      <p className="text-xs text-slate-500">{value.length ? `Chỉ gợi ý khi đơn có xe ${value.join(', ')}.` : 'Chưa chọn hãng: sản phẩm dùng cho mọi xe.'}</p>
    </div>
  );
}

const MAX_IMAGES = 8;

/** Ảnh sản phẩm: tải nhiều ảnh (tự nén WebP), xoá, đặt ảnh chính (ảnh đầu tiên) */
function ImagesField({ value, onChange }: { value: ProductImage[]; onChange: (v: ProductImage[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const add = async (files: FileList) => {
    setBusy(true);
    setErr(null);
    const next = [...value];
    try {
      for (const f of Array.from(files).slice(0, MAX_IMAGES - value.length)) {
        const up = await uploadImage(f);
        next.push({ fileId: up.id, url: up.url });
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không tải được ảnh');
    } finally {
      onChange(next);
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="space-y-2" data-testid="product-images-field">
      <div className="flex flex-wrap gap-2">
        {value.map((img, i) => (
          <div key={img.fileId} className="group relative h-20 w-20 overflow-hidden rounded-xl border border-slate-200 bg-slate-50" data-testid="product-image-item">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.url} alt={`Ảnh ${i + 1}`} className="h-full w-full object-cover" />
            {i === 0 ? (
              <span className="absolute bottom-0 left-0 right-0 bg-brand-600/85 py-0.5 text-center text-[10px] font-medium text-white">Ảnh chính</span>
            ) : (
              <button
                type="button"
                aria-label={`Đặt ảnh ${i + 1} làm ảnh chính`}
                onClick={() => onChange([img, ...value.filter((x) => x.fileId !== img.fileId)])}
                className="absolute bottom-1 left-1 grid h-6 w-6 place-items-center rounded-full bg-white/90 text-slate-600 opacity-0 shadow group-hover:opacity-100"
              >
                <Star className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              aria-label={`Xoá ảnh ${i + 1}`}
              onClick={() => onChange(value.filter((x) => x.fileId !== img.fileId))}
              className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-slate-900/70 text-white hover:bg-rose-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {value.length < MAX_IMAGES && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={busy}
            className="grid h-20 w-20 place-items-center rounded-xl border border-dashed border-slate-300 text-slate-500 hover:border-brand-400 hover:text-brand-600"
            aria-label="Thêm ảnh sản phẩm"
          >
            {busy ? <Spinner /> : <ImagePlus className="h-5 w-5" />}
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple hidden data-testid="product-image-input" onChange={(e) => e.target.files?.length && void add(e.target.files)} />
      <p className="text-xs text-slate-500">Tối đa {MAX_IMAGES} ảnh (JPG, PNG, WebP), tự nén khi tải lên. Ảnh đầu tiên là ảnh chính; di chuột vào ảnh và bấm ★ để đổi.</p>
      {err && <Alert>{err}</Alert>}
    </div>
  );
}

export function productPayload(v: ProductFormValue) {
  return {
    code: v.code.trim() || null,
    name: v.name.trim(),
    kind: v.kind,
    categoryId: v.categoryId || null,
    brand: v.brand.trim() || null,
    origin: v.origin.trim() || null,
    unit: v.unit.trim() || null,
    salePrice: parseMoney(v.salePrice),
    salePriceBd: v.salePriceBd.trim() ? parseMoney(v.salePriceBd) : null,
    vatPrice: v.vatPrice.trim() ? parseMoney(v.vatPrice) : null,
    costPrice: parseMoney(v.costPrice),
    vehicleMakes: v.kind === 'DICH_VU' && !v.vehicleMakes.length ? [] : v.vehicleMakes,
    minStock: v.kind === 'PHU_TUNG' && v.minStock.trim() ? Number(v.minStock.replace(',', '.')) : null,
    mfgMonth: v.kind === 'PHU_TUNG' && v.mfgMonth ? Number(v.mfgMonth) : null,
    mfgYear: v.kind === 'PHU_TUNG' && v.mfgYear.trim() ? Number(v.mfgYear) : null,
    note: v.note.trim() || null,
    active: v.active,
    trackLots: v.kind === 'PHU_TUNG' && v.trackLots,
    imageFileIds: v.images.map((i) => i.fileId),
  };
}

export function ProductForm({ initial, categories, submitLabel, showCost, onSubmit, onCancel }: { initial: ProductFormValue; categories: Category[]; submitLabel: string; showCost: boolean; onSubmit: (v: ProductFormValue) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ProductFormValue>(k: K, val: ProductFormValue[K]) => setV((x) => ({ ...x, [k]: val }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(v);
    } catch (err) {
      setError(err instanceof ApiError ? (err.errors?.[0]?.message ?? err.message) : 'Không lưu được');
      setBusy(false);
    }
  };

  return (
    <form id="product-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      {error && <Alert className="sm:col-span-2">{error}</Alert>}
      <Field label="Tên sản phẩm / dịch vụ" className="sm:col-span-2">
        {(id) => <Input id={id} required value={v.name} onChange={(e) => set('name', e.target.value)} placeholder="VD: Lốp Michelin Primacy 4 215/55R17" autoFocus />}
      </Field>
      <div className="sm:col-span-2">
        <div className="mb-1.5 text-sm font-medium text-slate-700">Hình ảnh</div>
        <ImagesField value={v.images} onChange={(imgs) => set('images', imgs)} />
      </div>
      <Field label="Loại">
        {(id) => (
          <Select id={id} value={v.kind} onChange={(e) => set('kind', e.target.value as ItemKind)}>
            <option value="PHU_TUNG">Hàng hoá (có tồn kho)</option>
            <option value="DICH_VU">Dịch vụ (không tồn kho)</option>
          </Select>
        )}
      </Field>
      <Field label="Mã hàng" hint="Để trống: tự sinh SP… / DV…">
        {(id) => <Input id={id} value={v.code} onChange={(e) => set('code', e.target.value)} placeholder="VD: mã cũ, mã vạch" />}
      </Field>
      <Field label="Nhóm">
        {(id) => (
          <Select id={id} value={v.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">— Chưa xếp nhóm —</option>
            {categories.map((c) => (
              <optgroup key={c.id} label={c.name}>
                <option value={c.id}>{c.name} (chung)</option>
                {c.children.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Thương hiệu">{(id) => <Input id={id} value={v.brand} onChange={(e) => set('brand', e.target.value)} placeholder="VD: Michelin, GS, Castrol" />}</Field>
      <Field label="Xuất xứ" hint="Tên nước sản xuất; để trống thì lấy từ đuôi tên (VD … - Thái Lan)">
        {(id) => (
          <>
            <Input id={id} value={v.origin} onChange={(e) => set('origin', e.target.value)} list="origin-countries" placeholder="VD: Thái Lan, Nhật Bản" maxLength={60} />
            <datalist id="origin-countries">
              {ORIGIN_COUNTRIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </>
        )}
      </Field>
      <Field label="Đơn vị tính">{(id) => <Input id={id} value={v.unit} onChange={(e) => set('unit', e.target.value)} placeholder={v.kind === 'DICH_VU' ? 'lần' : 'cái, bộ, lít…'} />}</Field>
      <Field label="Giá bán (Bình Phước)">{(id) => <Input id={id} inputMode="numeric" value={v.salePrice} onChange={(e) => set('salePrice', moneyInput(parseMoney(e.target.value)))} />}</Field>
      <Field label="Giá Bình Dương" hint="Trống = dùng giá bán chính">{(id) => <Input id={id} inputMode="numeric" value={v.salePriceBd} onChange={(e) => set('salePriceBd', e.target.value.trim() ? moneyInput(parseMoney(e.target.value)) : '')} />}</Field>
      <Field label="Giá VAT" hint="Giá khi xuất hoá đơn VAT">{(id) => <Input id={id} inputMode="numeric" value={v.vatPrice} onChange={(e) => set('vatPrice', e.target.value.trim() ? moneyInput(parseMoney(e.target.value)) : '')} />}</Field>
      {showCost && <Field label="Giá vốn" hint="Tự cập nhật theo lần nhập hàng gần nhất">{(id) => <Input id={id} inputMode="numeric" value={v.costPrice} onChange={(e) => set('costPrice', moneyInput(parseMoney(e.target.value)))} />}</Field>}
      {v.kind === 'PHU_TUNG' && (
        <Field label="Tồn tối thiểu" hint="Cảnh báo khi tồn ở chi nhánh xuống tới mức này">
          {(id) => <Input id={id} inputMode="decimal" value={v.minStock} onChange={(e) => set('minStock', e.target.value)} />}
        </Field>
      )}
      {v.kind === 'PHU_TUNG' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Tháng sản xuất">
            {(id) => (
              <Select id={id} value={v.mfgMonth} onChange={(e) => set('mfgMonth', e.target.value)}>
                <option value="">—</option>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={String(i + 1)}>
                    Tháng {i + 1}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Năm sản xuất">{(id) => <Input id={id} inputMode="numeric" maxLength={4} value={v.mfgYear} onChange={(e) => set('mfgYear', e.target.value.replace(/\D/g, ''))} placeholder="VD: 2026" />}</Field>
        </div>
      )}
      <div className="sm:col-span-2">
        <div className="mb-1.5 text-sm font-medium text-slate-700">Hãng xe dùng được</div>
        <MakesField value={v.vehicleMakes} onChange={(m) => set('vehicleMakes', m)} />
      </div>
      <Field label="Ghi chú" className="sm:col-span-2">{(id) => <Input id={id} value={v.note} onChange={(e) => set('note', e.target.value)} placeholder="VD: đời xe, thông số, vị trí kệ" />}</Field>
      {v.kind === 'PHU_TUNG' && (
        <Checkbox
          className="sm:col-span-2"
          checked={v.trackLots}
          onChange={(e) => set('trackLots', e.target.checked)}
          label="Quản lý theo lô (ghi số lô khi nhập hàng; xuất kho lấy lô nhập trước)"
          data-testid="track-lots"
        />
      )}
      <Checkbox className="sm:col-span-2" checked={v.active} onChange={(e) => set('active', e.target.checked)} label="Đang bán (bỏ chọn để ẩn khỏi gợi ý khi tạo đơn)" />
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Huỷ
        </Button>
        <Button type="submit" disabled={busy} data-testid="save-product">
          {busy && <Spinner />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
