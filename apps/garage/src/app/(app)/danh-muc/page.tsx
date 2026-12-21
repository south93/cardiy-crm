'use client';

import { Alert, Badge, Button, Card, Dialog, Input, Select, Spinner } from '@cardiy/ui';
import { CaseSensitive, ChevronDown, FileUp, FolderPlus, ListTree, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ExportButton } from '@/components/export-button';
import { Pager } from '@/components/pager';
import { ProductForm, emptyProduct, productPayload } from '@/components/product-form';
import { ProductNameNormalize } from '@/components/product-name-normalize';
import { RequirePermission } from '@/components/require-permission';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { setCurrentBranch, useCurrentBranch } from '@/lib/branch';
import { fmtMoney } from '@/lib/crm';
import { fetchAllPages } from '@/lib/export';
import { fmtMfg, fmtQty, type Category, type ProductRow } from '@/lib/inventory';
import type { Paged } from '@/lib/crm';

function Catalog() {
  const router = useRouter();
  const { can, me } = useAuth();
  const branchId = useCurrentBranch();
  const [cats, setCats] = useState<Category[] | null>(null);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [make, setMake] = useState('');
  const [makes, setMakes] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<ProductRow> | null>(null);
  const [open, setOpen] = useState(false);
  // Chọn nhiều để xoá hàng loạt; chuẩn hoá tên
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [normOpen, setNormOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'mint' | 'peach'; text: string } | null>(null);
  const [reload, setReload] = useState(0);
  // Điện thoại: danh mục thu gọn mặc định, bấm để mở
  const [catsOpen, setCatsOpen] = useState(false);
  const [catDialog, setCatDialog] = useState<{ parentId: string | null; editId?: string } | null>(null);
  const [catCode, setCatCode] = useState('');
  const [catName, setCatName] = useState('');
  const [catError, setCatError] = useState<string | null>(null);
  // Xoá nhóm: còn sản phẩm thì chọn nhóm nhận để chuyển sang
  const [delCat, setDelCat] = useState<{ id: string; name: string; count: number; children: number } | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [delError, setDelError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadCats = useCallback(() => api<Category[]>('/product-categories').then(setCats), []);
  useEffect(() => {
    void loadCats();
    api<string[]>('/products/vehicle-makes').then(setMakes, () => setMakes([]));
  }, [loadCats]);

  const buildQuery = useCallback(
    (pg: number, ps: number) => {
      const p = new URLSearchParams({ page: String(pg), pageSize: String(ps), branchId });
      if (cat) p.set('categoryId', cat);
      if (q.trim()) p.set('q', q.trim());
      if (kind) p.set('kind', kind);
      if (make) p.set('make', make);
      return `/products?${p}`;
    },
    [branchId, cat, q, kind, make],
  );

  useEffect(() => {
    if (!branchId) return;
    const t = setTimeout(() => api<Paged<ProductRow>>(buildQuery(page, 25)).then(setData), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [buildQuery, page, branchId, q, reload]);

  const manage = can('inventory.manage');
  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  /** Xoá nhiều sản phẩm (sản phẩm còn tồn được giữ lại, báo lý do) */
  const removeMany = async (ids: string[], label: string) => {
    if (!ids.length || !window.confirm(`Xoá ${label}? Sản phẩm còn tồn kho sẽ được giữ lại.`)) return;
    try {
      const r = await api<{ deleted: number; skipped: { code: string; name: string; reason: string }[] }>('/products/bulk-delete', { body: { ids } });
      setNotice({
        tone: r.skipped.length ? 'peach' : 'mint',
        text: `Đã xoá ${r.deleted} sản phẩm.` + (r.skipped.length ? ` Giữ lại ${r.skipped.length} (còn tồn kho): ${r.skipped.slice(0, 5).map((x) => x.code).join(', ')}${r.skipped.length > 5 ? '…' : ''}` : ''),
      });
      setSelected(new Set());
      setReload((x) => x + 1);
      void loadCats();
    } catch (e) {
      setNotice({ tone: 'peach', text: e instanceof ApiError ? e.message : 'Không xoá được' });
    }
  };

  const pickCat = (id: string) => (setCat(id), setPage(1), setCatsOpen(false));
  const total = cats?.reduce((s, c) => s + c.count, 0) ?? 0;
  const showCost = !!data?.items.some((p) => p.costPrice !== null);
  const catLabel = (id: string) => cats?.flatMap((c) => [c, ...c.children]).find((c) => c.id === id)?.name;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
      <button
        type="button"
        onClick={() => setCatsOpen((o) => !o)}
        aria-expanded={catsOpen}
        data-testid="toggle-categories"
        className="flex items-center gap-2 rounded-2xl bg-white/80 px-4 py-3 text-left text-sm font-medium shadow-card lg:hidden"
      >
        <ListTree className="h-4 w-4 text-brand-600" />
        <span className="flex-1 truncate">Danh mục: {cat ? (catLabel(cat) ?? '…') : 'Tất cả'}</span>
        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${catsOpen ? 'rotate-180' : ''}`} />
      </button>
      <Card className={`h-fit p-3 ${catsOpen ? '' : 'hidden'} lg:block`} data-testid="category-tree">
        <button type="button" onClick={() => pickCat('')} className={`flex w-full justify-between rounded-xl px-3 py-2 text-sm ${!cat ? 'bg-brand-600 text-white' : 'hover:bg-slate-50'}`}>
          <span>Tất cả</span>
          <span className="opacity-70">{total}</span>
        </button>
        {!cats ? (
          <Spinner className="m-3 text-brand-600" />
        ) : (
          cats.map((c) => (
            <div key={c.id} className="mt-1">
              <button type="button" onClick={() => pickCat(c.id)} className={`flex w-full justify-between rounded-xl px-3 py-2 text-left text-sm font-medium ${cat === c.id ? 'bg-brand-600 text-white' : 'hover:bg-slate-50'}`}>
                <span>
                  {c.name}
                  {c.code && <span className="ml-1.5 font-mono text-[11px] opacity-60">{c.code}</span>}
                </span>
                <span className="opacity-70">{c.count}</span>
              </button>
              {(cat === c.id || c.children.some((ch) => ch.id === cat)) &&
                c.children.map((ch) => (
                  <button key={ch.id} type="button" onClick={() => pickCat(ch.id)} className={`ml-3 flex w-[calc(100%-0.75rem)] justify-between rounded-lg px-3 py-1.5 text-left text-sm ${cat === ch.id ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-50'}`}>
                    <span>
                      {ch.name}
                      {ch.code && <span className="ml-1.5 font-mono text-[11px] opacity-60">{ch.code}</span>}
                    </span>
                    <span className="opacity-70">{ch.count}</span>
                  </button>
                ))}
              {can('inventory.manage') && cat === c.id && (
                <button type="button" onClick={() => (setCatDialog({ parentId: c.id }), setCatName(''), setCatCode(''), setCatError(null))} className="ml-3 mt-0.5 flex items-center gap-1 px-3 py-1 text-xs text-brand-600 hover:underline">
                  <Plus className="h-3 w-3" /> Thêm nhóm con
                </button>
              )}
              {can('inventory.manage') &&
                [c, ...c.children]
                  .filter((x) => x.id === cat)
                  .map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      onClick={() => (setCatDialog({ parentId: null, editId: x.id }), setCatName(x.name), setCatCode(x.code ?? ''), setCatError(null))}
                      className="ml-3 flex items-center gap-1 px-3 py-1 text-xs text-brand-600 hover:underline"
                      data-testid="edit-category"
                    >
                      <Pencil className="h-3 w-3" /> Sửa tên / mã viết tắt
                    </button>
                  ))}
              {can('inventory.manage') &&
                [c, ...c.children]
                  .filter((x) => x.id === cat)
                  .map((x) => (
                    <button
                      key={`del-${x.id}`}
                      type="button"
                      onClick={() => (setDelCat({ id: x.id, name: x.name, count: x.count, children: x.id === c.id ? c.children.length : 0 }), setMoveTo(''), setDelError(null))}
                      className="ml-3 flex items-center gap-1 px-3 py-1 text-xs text-rose-600 hover:underline"
                      data-testid="delete-category"
                    >
                      <Trash2 className="h-3 w-3" /> Xoá nhóm
                    </button>
                  ))}
            </div>
          ))
        )}
        {can('inventory.manage') && (
          <button type="button" onClick={() => (setCatDialog({ parentId: null }), setCatName(''), setCatCode(''), setCatError(null))} className="mt-2 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-brand-600 hover:bg-brand-50">
            <FolderPlus className="h-4 w-4" /> Thêm nhóm
          </button>
        )}
      </Card>

      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
            <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Mã, tên, thương hiệu…" className="rounded-full bg-white/80 pl-10" aria-label="Tìm sản phẩm" />
          </div>
          {/* Điện thoại: thanh trên cùng không có ô chi nhánh → chọn ngay tại đây */}
          {(me?.branches.length ?? 0) > 1 && (
            <Select value={branchId} onChange={(e) => (setCurrentBranch(e.target.value), setPage(1))} className="w-auto rounded-full bg-white/80 md:hidden" aria-label="Chi nhánh" data-testid="catalog-branch">
              {me!.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
          <Select value={kind} onChange={(e) => (setKind(e.target.value), setPage(1))} className="w-auto rounded-full bg-white/80" aria-label="Lọc loại">
            <option value="">Hàng hoá & dịch vụ</option>
            <option value="PHU_TUNG">Hàng hoá</option>
            <option value="DICH_VU">Dịch vụ</option>
          </Select>
          <Select value={make} onChange={(e) => (setMake(e.target.value), setPage(1))} className="w-auto rounded-full bg-white/80" aria-label="Lọc hãng xe">
            <option value="">Mọi hãng xe</option>
            {makes.map((m) => (
              <option key={m} value={m}>
                Hợp xe {m}
              </option>
            ))}
          </Select>
          <div className="flex-1" />
          <ExportButton<ProductRow>
            filename="danh-muc-san-pham"
            sheetName="Sản phẩm"
            testId="export-products"
            disabled={!branchId || !data || data.total === 0}
            fetchRows={() => fetchAllPages<ProductRow>(buildQuery)}
            columns={() => [
              { header: 'Mã SP', value: (p) => p.code },
              { header: 'Tên sản phẩm / dịch vụ', value: (p) => p.name },
              { header: 'Loại', value: (p) => (p.kind === 'DICH_VU' ? 'Dịch vụ' : 'Hàng hoá') },
              { header: 'Thương hiệu', value: (p) => p.brand ?? '' },
              { header: 'Xuất xứ', value: (p) => p.origin ?? '' },
              { header: 'Nhóm', value: (p) => p.category?.name ?? '' },
              { header: 'Đơn vị', value: (p) => p.unit ?? '' },
              { header: 'Hãng xe phù hợp', value: (p) => (p.vehicleMakes.length ? p.vehicleMakes.join(', ') : 'Mọi xe') },
              { header: 'Giá bán', value: (p) => p.salePrice },
              ...(showCost ? [{ header: 'Giá vốn', value: (p: ProductRow) => p.costPrice }] : []),
              { header: 'Tồn chi nhánh', value: (p) => (p.kind === 'DICH_VU' ? null : p.stock) },
              { header: 'Tồn tối thiểu', value: (p) => (p.kind === 'DICH_VU' ? null : p.minStock) },
              { header: 'SX', value: (p) => fmtMfg(p.mfgMonth, p.mfgYear) ?? '' },
              { header: 'Trạng thái', value: (p) => (p.active ? 'Đang bán' : 'Ngừng bán') },
            ]}
          />
          {manage && (
            <Button variant="outline" onClick={() => setNormOpen(true)} data-testid="open-normalize">
              <CaseSensitive className="h-4 w-4" />
              Chuẩn hoá tên
            </Button>
          )}
          {can('inventory.manage') && (
            <Link href="/danh-muc/nhap" className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" data-testid="open-product-import">
              <FileUp className="h-4 w-4" />
              Nhập từ Excel
            </Link>
          )}
          {can('inventory.manage') && (
            <Button onClick={() => setOpen(true)} data-testid="add-product">
              <Plus className="h-4 w-4" />
              Thêm sản phẩm
            </Button>
          )}
        </div>

        {notice && (
          <Alert tone={notice.tone}>
            <span data-testid="catalog-notice">{notice.text}</span>
          </Alert>
        )}
        {manage && selected.size > 0 && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-brand-600 px-4 py-2.5 text-sm text-white shadow" data-testid="bulk-bar">
            <span className="font-medium">Đã chọn {selected.size}</span>
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => setSelected(new Set([...selected, ...(data?.items.map((p) => p.id) ?? [])]))}>
              Chọn cả trang
            </button>
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => setSelected(new Set())}>
              Bỏ chọn
            </button>
            <div className="flex-1" />
            <Button variant="outline" className="border-white/40 bg-white text-rose-600 hover:bg-rose-50" onClick={() => void removeMany([...selected], `${selected.size} sản phẩm đã chọn`)} data-testid="bulk-delete">
              <Trash2 className="h-4 w-4" />
              Xoá đã chọn
            </Button>
          </div>
        )}
        <Card className="overflow-hidden">
          {!data ? (
            <div className="grid place-items-center p-10">
              <Spinner className="h-6 w-6 text-brand-600" />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="m-cards w-full text-sm" data-testid="product-table">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-5 py-3 font-semibold">Sản phẩm</th>
                      <th className="px-3 py-3 font-semibold">Nhóm</th>
                      <th className="px-3 py-3 font-semibold">Hãng xe</th>
                      <th className="px-3 py-3 text-right font-semibold">Giá bán</th>
                      {data.items[0]?.costPrice !== null && data.items.length > 0 && <th className="px-3 py-3 text-right font-semibold">Giá vốn</th>}
                      <th className="px-5 py-3 text-right font-semibold">Tồn CN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((p) => (
                      <tr key={p.id} onClick={() => router.push(`/danh-muc/${p.id}`)} className={`cursor-pointer border-b border-slate-50 last:border-0 hover:bg-white/70 ${p.active ? '' : 'opacity-50'}`} data-testid="product-row">
                        <td className="px-5 py-3">
                          <div className="flex items-start gap-3">
                          {manage && (
                            <input
                              type="checkbox"
                              aria-label={`Chọn ${p.name}`}
                              checked={selected.has(p.id)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggle(p.id)}
                              className="mt-3 h-4 w-4 shrink-0 accent-brand-600"
                              data-testid="select-product"
                            />
                          )}
                          {p.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-slate-100 object-cover" data-testid="product-thumb" />
                          ) : (
                            <div className="h-10 w-10 shrink-0 rounded-lg bg-slate-100" />
                          )}
                          <div className="min-w-0">
                          <Link href={`/danh-muc/${p.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-brand-600">
                            {p.name}
                          </Link>
                          <div className="text-xs text-slate-500">
                            <span className="font-mono">{p.code}</span>
                            {p.brand && ` · ${p.brand}`}
                            {p.origin && ` · ${p.origin}`}
                            {p.kind === 'DICH_VU' && ' · Dịch vụ'}
                            {fmtMfg(p.mfgMonth, p.mfgYear) && ` · SX ${fmtMfg(p.mfgMonth, p.mfgYear)}`}
                            {!p.active && ' · Ngừng bán'}
                          </div>
                          </div>
                          {manage && (
                            <button
                              type="button"
                              aria-label={`Xoá ${p.name}`}
                              title="Xoá nhanh"
                              onClick={(e) => (e.stopPropagation(), void removeMany([p.id], `"${p.name}"`))}
                              className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-300 hover:bg-rose-50 hover:text-rose-600"
                              data-testid="quick-delete"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                          </div>
                        </td>
                        <td data-label="Nhóm" className="px-3 py-3 text-slate-600">{p.category?.name ?? '—'}</td>
                        <td data-label="Hãng xe" className="px-3 py-3">
                          {p.vehicleMakes.length ? (
                            <div className="flex flex-wrap gap-1">
                              {p.vehicleMakes.slice(0, 3).map((m) => (
                                <Badge key={m} tone="sky">
                                  {m}
                                </Badge>
                              ))}
                              {p.vehicleMakes.length > 3 && <span className="text-xs text-slate-500">+{p.vehicleMakes.length - 3}</span>}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Mọi xe</span>
                          )}
                        </td>
                        <td data-label="Giá bán" className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{fmtMoney(p.salePrice)}</td>
                        {p.costPrice !== null && <td data-label="Giá vốn" className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-slate-500">{fmtMoney(p.costPrice)}</td>}
                        <td data-label="Tồn CN" className={`px-5 py-3 text-right tabular-nums ${p.stock !== null && p.minStock !== null && p.stock <= p.minStock ? 'font-semibold text-rose-600' : ''}`}>
                          {p.kind === 'DICH_VU' ? '—' : fmtQty(p.stock)} {p.kind !== 'DICH_VU' && p.unit}
                        </td>
                      </tr>
                    ))}
                    {!data.items.length && (
                      <tr>
                        <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                          {q || cat || make || kind ? 'Không có sản phẩm khớp bộ lọc.' : 'Chưa có sản phẩm. Bấm "Thêm sản phẩm" để bắt đầu.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </>
          )}
        </Card>
      </div>

      <ProductNameNormalize
        open={normOpen}
        onClose={() => setNormOpen(false)}
        categoryId={cat || undefined}
        onDone={(n) => (setNotice({ tone: 'mint', text: `Đã chuẩn hoá tên ${n} sản phẩm.` }), setReload((x) => x + 1))}
      />
      <Dialog open={open} onClose={() => setOpen(false)} title="Thêm sản phẩm / dịch vụ" wide>
        {open && cats && (
          <ProductForm
            initial={emptyProduct(cat)}
            categories={cats}
            submitLabel="Thêm sản phẩm"
            showCost={can('cost.view')}
            onCancel={() => setOpen(false)}
            onSubmit={async (v) => {
              const r = await api<{ id: string }>('/products', { body: productPayload(v) });
              router.push(`/danh-muc/${r.id}`);
            }}
          />
        )}
      </Dialog>

      <Dialog
        open={catDialog !== null}
        onClose={() => setCatDialog(null)}
        title={catDialog?.editId ? 'Sửa nhóm sản phẩm' : catDialog?.parentId ? `Thêm nhóm con của "${cats?.find((c) => c.id === catDialog.parentId)?.name}"` : 'Thêm nhóm sản phẩm'}
        footer={
          <>
            <Button variant="outline" onClick={() => setCatDialog(null)}>
              Huỷ
            </Button>
            <Button
              disabled={!catName.trim()}
              onClick={async () => {
                try {
                  if (catDialog?.editId) {
                    await api(`/product-categories/${catDialog.editId}`, { method: 'PATCH', body: { name: catName, code: catCode.trim() || null } });
                  } else {
                    const created = await api<{ id: string }>('/product-categories', { body: { name: catName, parentId: catDialog?.parentId } });
                    if (catCode.trim()) await api(`/product-categories/${created.id}`, { method: 'PATCH', body: { code: catCode.trim() } });
                  }
                  setCatDialog(null);
                  await loadCats();
                } catch (e) {
                  setCatError(e instanceof ApiError ? e.message : 'Không lưu được');
                }
              }}
            >
              Lưu
            </Button>
          </>
        }
      >
        {catError && <p className="mb-2 text-sm text-rose-600">{catError}</p>}
        <div className="space-y-3">
          <Input aria-label="Tên nhóm" value={catName} onChange={(e) => setCatName(e.target.value)} autoFocus />
          <div>
            <Input aria-label="Mã viết tắt" value={catCode} onChange={(e) => setCatCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))} placeholder="Mã viết tắt (VD: DVL, PTBD, LX)" maxLength={20} />
            <p className="mt-1 text-xs text-slate-500">Dùng ở cột Nhóm hàng khi xuất sổ nhập liệu. Để trống = dùng tên nhóm.</p>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={delCat !== null}
        onClose={() => setDelCat(null)}
        title={`Xoá nhóm "${delCat?.name ?? ''}"`}
        footer={
          <>
            <Button variant="outline" onClick={() => setDelCat(null)}>
              Huỷ
            </Button>
            <Button
              className="bg-rose-600 hover:bg-rose-700"
              disabled={!delCat || delCat.children > 0 || (delCat.count > 0 && !moveTo) || deleting}
              onClick={async () => {
                if (!delCat) return;
                setDeleting(true);
                setDelError(null);
                try {
                  const r = await api<{ moved: number }>(`/product-categories/${delCat.id}/delete`, { body: { moveTo: moveTo || null } });
                  const target = cats?.flatMap((g) => [g, ...g.children]).find((g) => g.id === moveTo)?.name;
                  setNotice({ tone: 'mint', text: r.moved ? `Đã xoá nhóm "${delCat.name}", chuyển ${r.moved} sản phẩm sang "${target}".` : `Đã xoá nhóm "${delCat.name}".` });
                  setDelCat(null);
                  pickCat('');
                  await loadCats();
                  setReload((x) => x + 1);
                } catch (e) {
                  setDelError(e instanceof ApiError ? e.message : 'Không xoá được nhóm');
                } finally {
                  setDeleting(false);
                }
              }}
            >
              Xoá nhóm
            </Button>
          </>
        }
      >
        {delError && <p className="mb-2 text-sm text-rose-600">{delError}</p>}
        {delCat && delCat.children > 0 ? (
          <p className="text-sm text-slate-600">
            Nhóm này còn <b>{delCat.children} nhóm con</b>. Xoá (hoặc gộp) các nhóm con trước rồi mới xoá được nhóm cha.
          </p>
        ) : delCat && delCat.count > 0 ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-600">
              Nhóm còn <b>{delCat.count} sản phẩm</b>. Chọn nhóm để chuyển các sản phẩm này sang, sau đó nhóm sẽ bị xoá.
            </p>
            <Select aria-label="Chuyển sản phẩm sang nhóm" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">— Chọn nhóm nhận —</option>
              {cats?.map((g) => (
                <optgroup key={g.id} label={g.name}>
                  {[g, ...g.children]
                    .filter((x) => x.id !== delCat.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.id === g.id ? g.name : `${g.name} › ${x.name}`}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          </div>
        ) : (
          <p className="text-sm text-slate-600">Nhóm đang trống (không có sản phẩm). Xoá nhóm này? Mã viết tắt của nhóm (nếu có) cũng bị xoá.</p>
        )}
      </Dialog>
    </div>
  );
}

export default function CatalogPage() {
  return (
    <RequirePermission permission="inventory.view">
      <Catalog />
    </RequirePermission>
  );
}
