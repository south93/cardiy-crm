import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { normalizeOrigin, normalizeProductName, originFromName, searchKey } from '@cardiy/shared';
import { Prisma, type OrderItemKind, type StockDocType } from '@prisma/client';
import { AccessService, type Access } from '../auth/access.service';
import { AuditService } from '../audit/audit.service';
import { reserveNumbers } from '../crm/counters';
import { vnDayRange } from '../common/date-range';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { decodeFile, mapHeaders, parseTable } from '../imports/appsheet';
import { readXlsxTables } from '../imports/legacy/reader';
import { isTireProduct, parseLotMfg } from './lot-rules';
import { analyzeStockRows, STOCK_COLUMNS } from './stock-import-rules';
import { applyMovement, applyMovementWithCost, COMMON_MAKES, currentQty, DEFAULT_CATEGORIES, enableLots } from './stock';

export interface ProductInput {
  code?: string | null;
  name: string;
  kind: OrderItemKind;
  categoryId?: string | null;
  brand?: string | null;
  /** Xuất xứ (tên nước); trống khi tạo mới thì lấy từ đuôi tên "... - Thái Lan" */
  origin?: string | null;
  unit?: string | null;
  salePrice: number;
  salePriceBd?: number | null;
  vatPrice?: number | null;
  costPrice?: number;
  vehicleMakes?: string[];
  minStock?: number | null;
  mfgMonth?: number | null;
  mfgYear?: number | null;
  note?: string | null;
  active?: boolean;
  /** Quản lý theo lô: xuất kho lấy giá vốn theo lô nhập trước (FIFO) */
  trackLots?: boolean;
  /** Ảnh sản phẩm theo thứ tự hiển thị (ảnh đầu = ảnh chính); undefined = không đổi */
  imageFileIds?: string[];
}

export interface ProductQuery {
  q?: string;
  categoryId?: string;
  kind?: OrderItemKind;
  make?: string;
  branchId?: string;
  lowStock?: boolean;
  active?: boolean;
  page: number;
  pageSize: number;
}

export interface SupplierInput {
  name: string;
  phone?: string | null;
  address?: string | null;
  taxCode?: string | null;
  note?: string | null;
  openingPayable?: number;
}

export interface DocInput {
  type: StockDocType;
  branchId: string;
  toBranchId?: string | null;
  supplierId?: string | null;
  refNo?: string | null;
  note?: string | null;
  /** NHAP: quantity + unitCost · CHUYEN: quantity · DIEU_CHINH: countedQty (số đếm thực tế) */
  /** lotNo: số lô / DOT · mfg: lô date (lốp: tuần/năm DOT "2625"; hàng khác: "15/06/2025" hoặc "06/2025") */
  lines: { productId: string; quantity?: string | number; unitCost?: number; countedQty?: string | number; lotNo?: string | null; mfg?: string | null }[];
}

const DOC_PREFIX: Record<StockDocType, string> = { NHAP: 'PN', CHUYEN: 'PC', DIEU_CHINH: 'PK' };
const num = (d: Prisma.Decimal | null | undefined) => (d ? Number(d) : 0);
const makesOf = (list?: string[]) => [...new Set((list ?? []).map((m) => m.trim()).filter(Boolean))];

function qtyOf(v: string | number | undefined, allowZero = false) {
  const s = String(v ?? '').trim().replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const d = new Prisma.Decimal(s);
  return allowZero || d.gt(0) ? d : null;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  /** Ảnh phải là file ảnh của chính garage; ghi lại toàn bộ danh sách ảnh theo thứ tự */
  private async setImages(tx: Prisma.TransactionClient, tenantId: string, productId: string, fileIds: string[]) {
    const ids = [...new Set(fileIds)];
    for (const id of ids) await this.files.assertOwnedImage(id, tenantId);
    await tx.productImage.deleteMany({ where: { productId } });
    if (ids.length) await tx.productImage.createMany({ data: ids.map((fileId, i) => ({ tenantId, productId, fileId, sortOrder: i })) });
  }

  /** Link xem ảnh (có hạn) theo sản phẩm, theo thứ tự */
  private async imagesOf(productIds: string[]) {
    const rows = productIds.length ? await this.prisma.productImage.findMany({ where: { productId: { in: productIds } }, orderBy: { sortOrder: 'asc' } }) : [];
    const out = new Map<string, { fileId: string; url: string }[]>();
    for (const r of rows) {
      const url = await this.files.signedUrl(r.fileId).catch(() => null);
      if (url) out.set(r.productId, [...(out.get(r.productId) ?? []), { fileId: r.fileId, url }]);
    }
    return out;
  }

  /** Giá vốn / giá nhập: chỉ người có quyền cost.view (chủ garage, quản lý chi nhánh) xem và sửa */
  private seesCost(a: Access) {
    return a.permissions.includes('cost.view');
  }

  private branchIds(a: Access, branches: { id: string }[]) {
    return a.branchIds === 'ALL' ? branches.map((b) => b.id) : a.branchIds;
  }

  // ---------------- Nhóm sản phẩm ----------------

  async categories(a: Access) {
    let rows = await this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    if (!rows.length && (await this.mayCreateDefaultCategories(a.tenantId))) {
      // Lần đầu: tạo bộ nhóm mẫu theo yêu cầu garage
      await this.prisma.$transaction((tx) => ensureDefaultCategories(tx, a.tenantId));
      rows = await this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    }
    const counts = new Map((await this.prisma.product.groupBy({ by: ['categoryId'], where: { tenantId: a.tenantId, deletedAt: null }, _count: true })).map((c) => [c.categoryId, c._count]));
    const codes = new Map((await this.prisma.productCategoryCode.findMany({ where: { tenantId: a.tenantId } })).map((c) => [c.categoryId, c.code]));
    const top = rows.filter((r) => !r.parentId);
    return top.map((t) => {
      const children = rows.filter((r) => r.parentId === t.id).map((c) => ({ id: c.id, name: c.name, code: codes.get(c.id) ?? null, count: counts.get(c.id) ?? 0 }));
      return { id: t.id, name: t.name, code: codes.get(t.id) ?? null, count: (counts.get(t.id) ?? 0) + children.reduce((s, c) => s + c.count, 0), children };
    });
  }

  async createCategory(a: Access, dto: { name: string; parentId?: string | null }) {
    if (dto.parentId) {
      const p = await this.prisma.productCategory.findFirst({ where: { id: dto.parentId, tenantId: a.tenantId } });
      if (!p) throw new BadRequestException('Nhóm cha không hợp lệ');
      if (p.parentId) throw new BadRequestException('Chỉ chia tối đa 2 cấp nhóm');
    }
    const dup = await this.prisma.productCategory.findFirst({ where: { tenantId: a.tenantId, parentId: dto.parentId ?? null, name: { equals: dto.name.trim(), mode: 'insensitive' } } });
    if (dup) throw new ConflictException('Nhóm này đã có');
    return this.prisma.productCategory.create({ data: { tenantId: a.tenantId, parentId: dto.parentId ?? null, name: dto.name.trim(), sortOrder: 99 } });
  }

  /** Đổi tên nhóm và / hoặc mã viết tắt (VD DVL, PTBD); code rỗng = bỏ mã */
  async renameCategory(a: Access, id: string, dto: { name?: string; code?: string | null }) {
    const c = await this.prisma.productCategory.findFirst({ where: { id, tenantId: a.tenantId } });
    if (!c) throw new NotFoundException('Không tìm thấy nhóm');
    if (dto.name?.trim()) await this.prisma.productCategory.update({ where: { id }, data: { name: dto.name.trim() } });
    if (dto.code !== undefined) {
      const code = dto.code?.trim().toUpperCase() || null;
      if (!code) await this.prisma.productCategoryCode.deleteMany({ where: { categoryId: id } });
      else {
        const dup = await this.prisma.productCategoryCode.findFirst({ where: { tenantId: a.tenantId, code, categoryId: { not: id } } });
        if (dup) throw new ConflictException(`Mã ${code} đã dùng cho nhóm khác`);
        await this.prisma.productCategoryCode.upsert({ where: { categoryId: id }, create: { categoryId: id, tenantId: a.tenantId, code }, update: { code } });
      }
    }
    return { status: 'ok' };
  }

  /**
   * Chỉ tự tạo bộ nhóm mẫu khi garage chưa từng tự xoá nhóm nào (tính từ lần khởi tạo lại dữ liệu gần nhất):
   * chủ garage đã xoá hết nhóm thì giữ trống, không tự sinh lại.
   */
  private async mayCreateDefaultCategories(tenantId: string) {
    const [deleted, reset] = await Promise.all([
      this.prisma.auditLog.findFirst({ where: { tenantId, action: 'product_category.deleted' }, orderBy: { id: 'desc' }, select: { id: true } }),
      this.prisma.auditLog.findFirst({ where: { tenantId, action: 'data.reset' }, orderBy: { id: 'desc' }, select: { id: true } }),
    ]);
    return !deleted || (!!reset && reset.id > deleted.id);
  }

  /**
   * Xoá nhóm sản phẩm. Không xoá được khi còn nhóm con. Còn sản phẩm (đang dùng) thì bắt buộc chọn nhóm nhận
   * để chuyển sang — không để sản phẩm mất nhóm. Sản phẩm đã xoá trước đây chỉ bỏ liên kết nhóm.
   */
  async deleteCategory(a: Access, id: string, moveTo: string | null, ip?: string) {
    const c = await this.prisma.productCategory.findFirst({ where: { id, tenantId: a.tenantId } });
    if (!c) throw new NotFoundException('Không tìm thấy nhóm');
    const children = await this.prisma.productCategory.count({ where: { tenantId: a.tenantId, parentId: id } });
    if (children) throw new ConflictException(`Nhóm còn ${children} nhóm con: xoá các nhóm con trước`);
    const count = await this.prisma.product.count({ where: { tenantId: a.tenantId, categoryId: id, deletedAt: null } });
    let target: { id: string; name: string } | null = null;
    if (count) {
      if (!moveTo) throw new ConflictException(`Nhóm còn ${count} sản phẩm: chọn nhóm để chuyển sản phẩm sang trước khi xoá`);
      if (moveTo === id) throw new BadRequestException('Nhóm nhận phải khác nhóm đang xoá');
      target = await this.prisma.productCategory.findFirst({ where: { id: moveTo, tenantId: a.tenantId }, select: { id: true, name: true } });
      if (!target) throw new BadRequestException('Nhóm nhận không hợp lệ');
    }
    const code = await this.prisma.productCategoryCode.findUnique({ where: { categoryId: id } });
    await this.prisma.$transaction(async (tx) => {
      if (target) await tx.product.updateMany({ where: { tenantId: a.tenantId, categoryId: id, deletedAt: null }, data: { categoryId: target.id } });
      await tx.product.updateMany({ where: { tenantId: a.tenantId, categoryId: id }, data: { categoryId: null } });
      await tx.productCategoryCode.deleteMany({ where: { categoryId: id } });
      await tx.productCategory.delete({ where: { id } });
      await this.audit.log(
        { tenantId: a.tenantId, actorId: a.userId, action: 'product_category.deleted', entity: 'product_category', entityId: id, before: { name: c.name, code: code?.code ?? null, parentId: c.parentId }, after: target ? { movedProducts: count, to: target.name } : undefined, ip },
        tx,
      );
    });
    return { status: 'ok', moved: count };
  }

  // ---------------- Sản phẩm ----------------

  private async assertCategory(tenantId: string, id?: string | null) {
    if (!id) return;
    if (!(await this.prisma.productCategory.findFirst({ where: { id, tenantId } }))) throw new BadRequestException('Nhóm sản phẩm không hợp lệ');
  }

  async list(a: Access, q: ProductQuery) {
    const branches = await this.prisma.branch.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true, name: true } });
    const visible = this.branchIds(a, branches);
    if (q.branchId && !visible.includes(q.branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    let categoryIds: string[] | undefined;
    if (q.categoryId) categoryIds = [q.categoryId, ...(await this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId, parentId: q.categoryId }, select: { id: true } })).map((c) => c.id)];
    const text = q.q?.trim();
    const where: Prisma.ProductWhereInput = {
      tenantId: a.tenantId,
      deletedAt: null,
      ...(q.active === undefined ? {} : { active: q.active }),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      // Theo hãng xe: sản phẩm gắn hãng đó hoặc dùng chung mọi hãng
      ...(q.make ? { OR: [{ vehicleMakes: { has: q.make } }, { vehicleMakes: { isEmpty: true } }] } : {}),
      ...(text ? { AND: [{ OR: [{ searchText: { contains: searchKey(text) } }, { code: { contains: text.toUpperCase() } }] }] } : {}),
    };
    if (q.lowStock) {
      // Tồn ≤ mức tối thiểu tại chi nhánh đang xem (hoặc bất kỳ chi nhánh được phép)
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT p.id FROM products p
        LEFT JOIN stock_levels s ON s.product_id = p.id AND s.branch_id = ANY(${q.branchId ? [q.branchId] : visible}::uuid[])
        WHERE p.tenant_id = ${a.tenantId}::uuid AND p.deleted_at IS NULL AND p.kind = 'PHU_TUNG' AND p.min_stock IS NOT NULL
        GROUP BY p.id, p.min_stock HAVING COALESCE(MIN(s.quantity), 0) <= p.min_stock`;
      where.id = { in: rows.map((r) => r.id) };
    }
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { category: { select: { id: true, name: true, parent: { select: { name: true } } } }, stock: { where: { branchId: { in: visible } } } },
      }),
    ]);
    const cost = this.seesCost(a);
    const images = await this.imagesOf(rows.map((p) => p.id));
    const zone = q.branchId ? (await this.prisma.branch.findFirst({ where: { id: q.branchId, tenantId: a.tenantId }, select: { priceZone: true } }))?.priceZone : null;
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((p) => {
        const at = q.branchId ? p.stock.find((s) => s.branchId === q.branchId) : null;
        const all = p.stock.reduce((s, x) => s + num(x.quantity), 0);
        return {
          id: p.id,
          code: p.code,
          imageUrl: images.get(p.id)?.[0]?.url ?? null,
          name: p.name,
          kind: p.kind,
          brand: p.brand,
          origin: p.origin,
          unit: p.unit,
          category: p.category ? { id: p.category.id, name: p.category.parent ? `${p.category.parent.name} › ${p.category.name}` : p.category.name } : null,
          salePrice: Number(p.salePrice),
          salePriceBd: p.salePriceBd === null ? null : Number(p.salePriceBd),
          vatPrice: p.vatPrice === null ? null : Number(p.vatPrice),
          /** Giá bán áp dụng ở chi nhánh đang chọn (vùng BD dùng giá BD nếu có) */
          price: Number(zone === 'BD' && p.salePriceBd !== null ? p.salePriceBd : p.salePrice),
          costPrice: cost ? Number(p.costPrice) : null,
          vehicleMakes: p.vehicleMakes,
          active: p.active,
          trackLots: p.trackLots,
          /** Lốp: lô date theo tuần/năm (mã DOT); hàng khác theo ngày hoặc tháng/năm */
          tire: p.kind === 'PHU_TUNG' && isTireProduct({ name: p.name, category: p.category?.name, parentCategory: p.category?.parent?.name }),
          minStock: p.minStock === null ? null : num(p.minStock),
          mfgMonth: p.mfgMonth,
          mfgYear: p.mfgYear,
          stock: p.kind === 'DICH_VU' ? null : q.branchId ? num(at?.quantity) : all,
        };
      }),
    };
  }

  async get(a: Access, id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, tenantId: a.tenantId, deletedAt: null }, include: { category: { include: { parent: true } }, stock: true } });
    if (!p) throw new NotFoundException('Không tìm thấy sản phẩm');
    const branches = await this.prisma.branch.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } });
    const visible = this.branchIds(a, branches);
    const moves = await this.prisma.stockMovement.findMany({
      where: { productId: id, branchId: { in: visible } },
      orderBy: { seq: 'desc' },
      take: 50,
      include: { document: { select: { id: true, code: true } } },
    });
    const orderCodes = new Map(
      (await this.prisma.repairOrder.findMany({ where: { id: { in: moves.map((m) => m.orderId).filter((x): x is string => !!x) } }, select: { id: true, code: true } })).map((o) => [o.id, o.code]),
    );
    const cost = this.seesCost(a);
    const lots = p.trackLots
      ? await this.prisma.stockLot.findMany({ where: { productId: id, branchId: { in: visible }, qtyLeft: { gt: 0 } }, orderBy: [{ receivedAt: 'asc' }, { createdAt: 'asc' }], take: 200 })
      : [];
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      kind: p.kind,
      categoryId: p.categoryId,
      category: p.category ? (p.category.parent ? `${p.category.parent.name} › ${p.category.name}` : p.category.name) : null,
      brand: p.brand,
      origin: p.origin,
      unit: p.unit,
      salePrice: Number(p.salePrice),
      salePriceBd: p.salePriceBd === null ? null : Number(p.salePriceBd),
      vatPrice: p.vatPrice === null ? null : Number(p.vatPrice),
      costPrice: cost ? Number(p.costPrice) : null,
      vehicleMakes: p.vehicleMakes,
      minStock: p.minStock === null ? null : num(p.minStock),
      mfgMonth: p.mfgMonth,
      mfgYear: p.mfgYear,
      note: p.note,
      active: p.active,
      trackLots: p.trackLots,
      tire: p.kind === 'PHU_TUNG' && isTireProduct({ name: p.name, category: p.category?.name, parentCategory: p.category?.parent?.name }),
      images: (await this.imagesOf([p.id])).get(p.id) ?? [],
      /** Các lô còn hàng, theo thứ tự sẽ xuất trước (FIFO) */
      lots: lots.map((l) => ({
        id: l.id,
        branchId: l.branchId,
        lotNo: l.lotNo,
        qtyIn: num(l.qtyIn),
        qtyLeft: num(l.qtyLeft),
        unitCost: cost ? Number(l.unitCost) : null,
        receivedAt: l.receivedAt,
        mfgDate: l.mfgDate,
        mfgPrecision: l.mfgPrecision,
        source: l.source,
      })),
      stock: branches.filter((b) => visible.includes(b.id)).map((b) => ({ branch: b, quantity: num(p.stock.find((s) => s.branchId === b.id)?.quantity) })),
      movements: moves.map((m) => ({
        id: m.id,
        kind: m.kind,
        branchId: m.branchId,
        quantity: num(m.quantity),
        balance: num(m.balance),
        unitCost: cost && m.unitCost !== null ? Number(m.unitCost) : null,
        document: m.document,
        order: m.orderId ? { id: m.orderId, code: orderCodes.get(m.orderId) ?? '' } : null,
        note: m.note,
        at: m.createdAt,
      })),
    };
  }

  private productSearch(p: { code: string; name: string; brand?: string | null; vehicleMakes?: string[] }) {
    return searchKey(p.code, p.name, p.brand, ...(p.vehicleMakes ?? []));
  }

  async create(a: Access, dto: ProductInput, ip?: string) {
    await this.assertCategory(a.tenantId, dto.categoryId);
    const p = await this.prisma.$transaction(async (tx) => {
      let code = dto.code?.trim().toUpperCase();
      if (code) {
        if (await tx.product.findFirst({ where: { tenantId: a.tenantId, code } })) throw new ConflictException(`Mã hàng ${code} đã có`);
      } else {
        code = `${dto.kind === 'DICH_VU' ? 'DV' : 'SP'}${String(await reserveNumbers(tx, a.tenantId, dto.kind === 'DICH_VU' ? 'service' : 'product')).padStart(6, '0')}`;
      }
      const vehicleMakes = makesOf(dto.vehicleMakes);
      const created = await tx.product.create({
        data: {
          tenantId: a.tenantId,
          code,
          name: dto.name.trim(),
          kind: dto.kind,
          categoryId: dto.categoryId ?? null,
          brand: dto.brand?.trim() || null,
          origin: normalizeOrigin(dto.origin) ?? originFromName(dto.name),
          unit: dto.unit?.trim() || null,
          salePrice: BigInt(dto.salePrice),
          salePriceBd: dto.salePriceBd == null ? null : BigInt(dto.salePriceBd),
          vatPrice: dto.vatPrice == null ? null : BigInt(dto.vatPrice),
          costPrice: BigInt(this.seesCost(a) ? (dto.costPrice ?? 0) : 0),
          vehicleMakes,
          minStock: dto.minStock == null ? null : new Prisma.Decimal(dto.minStock),
          mfgMonth: dto.mfgMonth ?? null,
          mfgYear: dto.mfgYear ?? null,
          note: dto.note?.trim() || null,
          active: dto.active ?? true,
          trackLots: dto.kind === 'PHU_TUNG' && !!dto.trackLots,
          createdBy: a.userId,
          searchText: this.productSearch({ code, name: dto.name, brand: dto.brand, vehicleMakes }),
        },
      });
      if (dto.imageFileIds?.length) await this.setImages(tx, a.tenantId, created.id, dto.imageFileIds);
      return created;
    });
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'product.created', entity: 'product', entityId: p.id, after: { code: p.code, name: p.name, salePrice: dto.salePrice }, ip });
    return { id: p.id, code: p.code };
  }

  async update(a: Access, id: string, dto: Partial<ProductInput>, ip?: string) {
    const before = await this.prisma.product.findFirst({ where: { id, tenantId: a.tenantId, deletedAt: null } });
    if (!before) throw new NotFoundException('Không tìm thấy sản phẩm');
    await this.assertCategory(a.tenantId, dto.categoryId);
    const code = dto.code?.trim().toUpperCase() || before.code;
    if (code !== before.code && (await this.prisma.product.findFirst({ where: { tenantId: a.tenantId, code, NOT: { id } } }))) throw new ConflictException(`Mã hàng ${code} đã có`);
    if (dto.kind && dto.kind !== before.kind && (await this.prisma.stockMovement.count({ where: { productId: id } }))) {
      throw new ConflictException('Sản phẩm đã có xuất nhập kho, không đổi loại hàng hoá / dịch vụ được');
    }
    const vehicleMakes = dto.vehicleMakes ? makesOf(dto.vehicleMakes) : before.vehicleMakes;
    const month = dto.mfgMonth === undefined ? before.mfgMonth : dto.mfgMonth;
    const year = dto.mfgYear === undefined ? before.mfgYear : dto.mfgYear;
    if (month && !year) throw new BadRequestException('Có tháng sản xuất thì cần nhập năm');
    const name = dto.name?.trim() ?? before.name;
    const brand = dto.brand === undefined ? before.brand : dto.brand?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      if (dto.imageFileIds !== undefined) await this.setImages(tx, a.tenantId, id, dto.imageFileIds);
      await tx.product.update({
        where: { id },
        data: {
          code,
          name,
          brand,
          vehicleMakes,
          ...(dto.kind ? { kind: dto.kind } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.unit !== undefined ? { unit: dto.unit?.trim() || null } : {}),
          ...(dto.origin !== undefined ? { origin: normalizeOrigin(dto.origin) } : {}),
          ...(dto.salePrice !== undefined ? { salePrice: BigInt(dto.salePrice) } : {}),
          ...(dto.salePriceBd !== undefined ? { salePriceBd: dto.salePriceBd === null ? null : BigInt(dto.salePriceBd) } : {}),
          ...(dto.vatPrice !== undefined ? { vatPrice: dto.vatPrice === null ? null : BigInt(dto.vatPrice) } : {}),
          // Không có quyền giá vốn: bỏ qua giá vốn gửi lên (không xem được thì không sửa)
          ...(dto.costPrice !== undefined && this.seesCost(a) ? { costPrice: BigInt(dto.costPrice) } : {}),
          ...(dto.minStock !== undefined ? { minStock: dto.minStock === null ? null : new Prisma.Decimal(dto.minStock) } : {}),
          ...(dto.mfgMonth !== undefined ? { mfgMonth: dto.mfgMonth } : {}),
          ...(dto.mfgYear !== undefined ? { mfgYear: dto.mfgYear } : {}),
          ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.trackLots !== undefined ? { trackLots: (dto.kind ?? before.kind) === 'PHU_TUNG' && dto.trackLots } : {}),
          searchText: this.productSearch({ code, name, brand, vehicleMakes }),
        },
      });
    });
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'product.updated', entity: 'product', entityId: id, before: { name: before.name, salePrice: Number(before.salePrice) }, after: dto as Prisma.InputJsonValue, ip });
    return { status: 'ok' };
  }

  /** Sửa riêng giá vốn (quản lý chi nhánh không có quyền sửa sản phẩm vẫn sửa được giá vốn) */
  async setCost(a: Access, id: string, costPrice: number, ip?: string) {
    if (!this.seesCost(a)) throw new ForbiddenException('Chỉ chủ garage / quản lý xem và sửa được giá vốn');
    const p = await this.prisma.product.findFirst({ where: { id, tenantId: a.tenantId, deletedAt: null } });
    if (!p) throw new NotFoundException('Không tìm thấy sản phẩm');
    if (p.kind === 'DICH_VU' && costPrice) throw new BadRequestException('Dịch vụ không có giá vốn');
    await this.prisma.product.update({ where: { id }, data: { costPrice: BigInt(costPrice) } });
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'product.cost', entity: 'product', entityId: id, before: { costPrice: Number(p.costPrice) }, after: { costPrice }, ip });
    return { costPrice };
  }

  async remove(a: Access, id: string, ip?: string) {
    const p = await this.prisma.product.findFirst({ where: { id, tenantId: a.tenantId, deletedAt: null }, include: { stock: true } });
    if (!p) throw new NotFoundException('Không tìm thấy sản phẩm');
    if (p.stock.some((s) => !s.quantity.isZero())) throw new ConflictException('Sản phẩm còn tồn kho: điều chỉnh tồn về 0 hoặc ngừng bán (bỏ chọn "Đang bán") thay vì xoá');
    await this.prisma.product.update({ where: { id }, data: { deletedAt: new Date(), code: `${p.code}#xoa-${Date.now()}` } });
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'product.deleted', entity: 'product', entityId: id, before: { code: p.code, name: p.name }, ip });
    return { status: 'ok' };
  }

  // ---------------- Chuẩn hoá tên / xoá hàng loạt ----------------

  /** Sản phẩm có tên chưa chuẩn (viết hoa lẫn lộn) kèm tên gợi ý: viết hoa chữ đầu, giữ size / mã / hãng */
  async nameSuggestions(a: Access, q: { categoryId?: string }) {
    let categoryIds: string[] | undefined;
    if (q.categoryId) categoryIds = [q.categoryId, ...(await this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId, parentId: q.categoryId }, select: { id: true } })).map((c) => c.id)];
    const rows = await this.prisma.product.findMany({
      where: { tenantId: a.tenantId, deletedAt: null, ...(categoryIds ? { categoryId: { in: categoryIds } } : {}) },
      select: { id: true, code: true, name: true, brand: true },
      orderBy: { name: 'asc' },
    });
    const items = rows.map((p) => ({ id: p.id, code: p.code, name: p.name, suggested: normalizeProductName(p.name, p.brand) })).filter((p) => p.suggested && p.suggested !== p.name);
    return { total: rows.length, changes: items.length, items: items.slice(0, 3000) };
  }

  /** Đổi tên nhiều sản phẩm một lần (sau khi xem gợi ý chuẩn hoá) */
  async renameMany(a: Access, items: { id: string; name: string }[], ip?: string) {
    const byId = new Map(items.map((i) => [i.id, i.name.replace(/\s+/g, ' ').trim()]));
    const rows = await this.prisma.product.findMany({ where: { id: { in: [...byId.keys()] }, tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true, name: true, brand: true, vehicleMakes: true } });
    const changed = rows.filter((p) => byId.get(p.id) && byId.get(p.id) !== p.name);
    for (let i = 0; i < changed.length; i += 200) {
      await this.prisma.$transaction(
        changed.slice(i, i + 200).map((p) => {
          const name = byId.get(p.id)!;
          return this.prisma.product.update({ where: { id: p.id }, data: { name, searchText: this.productSearch({ code: p.code, name, brand: p.brand, vehicleMakes: p.vehicleMakes }) } });
        }),
      );
    }
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'product.renamed_bulk', entity: 'product', after: { count: changed.length, sample: changed.slice(0, 20).map((p) => ({ code: p.code, from: p.name, to: byId.get(p.id) })) }, ip });
    return { renamed: changed.length };
  }

  /** Xoá nhiều sản phẩm: cùng điều kiện như xoá từng cái (còn tồn thì không xoá, báo lý do) */
  async removeMany(a: Access, ids: string[], ip?: string) {
    const rows = await this.prisma.product.findMany({ where: { id: { in: ids }, tenantId: a.tenantId, deletedAt: null }, include: { stock: true } });
    const skipped: { id: string; code: string; name: string; reason: string }[] = [];
    const ok = rows.filter((p) => {
      if (p.stock.some((x) => !x.quantity.isZero())) {
        skipped.push({ id: p.id, code: p.code, name: p.name, reason: 'Còn tồn kho: điều chỉnh tồn về 0 hoặc ngừng bán' });
        return false;
      }
      return true;
    });
    const now = Date.now();
    await this.prisma.$transaction(ok.map((p) => this.prisma.product.update({ where: { id: p.id }, data: { deletedAt: new Date(now), code: `${p.code}#xoa-${now}` } })));
    if (ok.length) await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'product.deleted_bulk', entity: 'product', before: { count: ok.length, codes: ok.slice(0, 50).map((p) => p.code) }, ip });
    return { deleted: ok.length, skipped };
  }

  async makes(a: Access) {
    const rows = await this.prisma.vehicle.groupBy({ by: ['make'], where: { tenantId: a.tenantId, deletedAt: null, make: { not: null } }, _count: true, orderBy: { _count: { make: 'desc' } }, take: 30 });
    const fromVehicles = rows.map((r) => r.make!.trim()).filter(Boolean);
    const seen = new Set<string>();
    return [...COMMON_MAKES, ...fromVehicles].filter((m) => (seen.has(m.toLowerCase()) ? false : (seen.add(m.toLowerCase()), true)));
  }

  // ---------------- Nhà cung cấp ----------------

  /** Chọn NCC trên phiếu nhập: người nhập kho, đặt hàng NCC hoặc có quyền giá nhập (quản lý chi nhánh) */
  async supplierOptions(a: Access) {
    if (!AccessService.has(a, 'inventory.manage') && !AccessService.has(a, 'purchase.manage') && !this.seesCost(a)) throw new ForbiddenException('Bạn không có quyền lập phiếu nhập');
    return this.prisma.supplier.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' }, take: 1000 });
  }

  async suppliers(a: Access, q?: string) {
    const text = q?.trim();
    const rows = await this.prisma.supplier.findMany({
      where: { tenantId: a.tenantId, deletedAt: null, ...(text ? { OR: [{ searchText: { contains: searchKey(text) } }, { phone: { contains: text.replace(/\D/g, '').length >= 3 ? text.replace(/\D/g, '') : '§' } }] } : {}) },
      orderBy: { name: 'asc' },
      take: 500,
    });
    const totals = new Map(
      (await this.prisma.stockDocument.groupBy({ by: ['supplierId'], where: { tenantId: a.tenantId, type: 'NHAP', supplierId: { in: rows.map((r) => r.id) } }, _sum: { total: true }, _count: true })).map((t) => [
        t.supplierId,
        { total: Number(t._sum.total ?? 0n), count: t._count },
      ]),
    );
    const paid = new Map(
      (await this.prisma.cashEntry.groupBy({ by: ['supplierId'], where: { tenantId: a.tenantId, category: 'CHI_NHA_CUNG_CAP', voidedAt: null, supplierId: { in: rows.map((r) => r.id) } }, _sum: { amount: true } })).map((p) => [p.supplierId, Number(p._sum.amount ?? 0n)]),
    );
    return rows.map(({ searchText: _s, deletedAt: _d, openingPayable, ...r }) => {
      const purchased = totals.get(r.id)?.total ?? 0;
      const opening = Number(openingPayable);
      return { ...r, openingPayable: opening, purchased, receipts: totals.get(r.id)?.count ?? 0, paid: paid.get(r.id) ?? 0, balance: opening + purchased - (paid.get(r.id) ?? 0) };
    });
  }

  async saveSupplier(a: Access, id: string | null, dto: SupplierInput, ip?: string) {
    const data = {
      name: dto.name.trim(),
      phone: dto.phone?.replace(/[^\d+]/g, '') || null,
      address: dto.address?.trim() || null,
      taxCode: dto.taxCode?.trim() || null,
      note: dto.note?.trim() || null,
      ...(dto.openingPayable !== undefined ? { openingPayable: BigInt(dto.openingPayable) } : {}),
    };
    const searchText = searchKey(data.name, data.phone, data.taxCode);
    if (id) {
      const s = await this.prisma.supplier.findFirst({ where: { id, tenantId: a.tenantId, deletedAt: null } });
      if (!s) throw new NotFoundException('Không tìm thấy nhà cung cấp');
      await this.prisma.supplier.update({ where: { id }, data: { ...data, searchText: searchKey(s.code, data.name, data.phone, data.taxCode) } });
      await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'supplier.updated', entity: 'supplier', entityId: id, after: { ...data, openingPayable: dto.openingPayable ?? null }, ip });
      return { id };
    }
    const s = await this.prisma.$transaction(async (tx) => {
      const code = `NCC${String(await reserveNumbers(tx, a.tenantId, 'supplier')).padStart(4, '0')}`;
      return tx.supplier.create({ data: { ...data, tenantId: a.tenantId, code, searchText: `${searchKey(code)} ${searchText}` } });
    });
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'supplier.created', entity: 'supplier', entityId: s.id, after: { ...data, openingPayable: dto.openingPayable ?? null }, ip });
    return { id: s.id, code: s.code };
  }

  /**
   * Xoá nhà cung cấp (xoá mềm): chỉ khi số dư công nợ = 0. Còn nợ hoặc trả dư thì giữ lại, báo lý do.
   * Phiếu nhập / phiếu chi cũ giữ nguyên; huỷ phiếu chi của NCC đã xoá thì NCC tự hiện lại (FinanceService.voidEntry).
   */
  async removeSuppliers(a: Access, ids: string[], ip?: string) {
    const unique = [...new Set(ids)];
    return this.prisma.$transaction(async (tx) => {
      // Khoá NCC để không lập phiếu nhập / phiếu chi cùng lúc với xoá
      await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ANY(${unique}::uuid[]) AND tenant_id = ${a.tenantId}::uuid ORDER BY id FOR UPDATE`;
      const rows = await tx.supplier.findMany({ where: { id: { in: unique }, tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true, name: true, openingPayable: true }, orderBy: { name: 'asc' } });
      const found = rows.map((r) => r.id);
      const bought = new Map((await tx.stockDocument.groupBy({ by: ['supplierId'], where: { tenantId: a.tenantId, type: 'NHAP', supplierId: { in: found } }, _sum: { total: true } })).map((x) => [x.supplierId, x._sum.total ?? 0n]));
      const paid = new Map((await tx.cashEntry.groupBy({ by: ['supplierId'], where: { tenantId: a.tenantId, category: 'CHI_NHA_CUNG_CAP', voidedAt: null, supplierId: { in: found } }, _sum: { amount: true } })).map((x) => [x.supplierId, x._sum.amount ?? 0n]));
      const skipped: { id: string; code: string; name: string; reason: string }[] = [];
      const ok = rows.filter((r) => {
        const balance = Number(r.openingPayable + (bought.get(r.id) ?? 0n) - (paid.get(r.id) ?? 0n));
        if (!balance) return true;
        skipped.push({ id: r.id, code: r.code, name: r.name, reason: `${balance > 0 ? 'Còn nợ' : 'Đã trả dư'} ${Math.abs(balance).toLocaleString('vi-VN')} đ` });
        return false;
      });
      if (ok.length) {
        await tx.supplier.updateMany({ where: { id: { in: ok.map((r) => r.id) } }, data: { deletedAt: new Date() } });
        await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: 'supplier.deleted', entity: 'supplier', entityId: ok.length === 1 ? ok[0]!.id : undefined, before: { count: ok.length, items: ok.map((r) => ({ code: r.code, name: r.name })) }, ip }, tx);
      }
      return { deleted: ok.length, skipped };
    });
  }

  // ---------------- Bảng giá (tra cứu cho bán hàng) ----------------

  /**
   * Bảng giá tra cứu: giá BD / BP / VAT, tồn từng chi nhánh (tất cả chi nhánh của garage, chỉ để xem / báo giá),
   * xuất xứ, các lô đang còn (DOT lốp / lô date). Giá vốn chỉ trả cho người được xem giá vốn.
   */
  async priceList(a: Access, q: { q?: string; categoryId?: string; make?: string; origin?: string; inStock?: boolean; page: number; pageSize: number }) {
    const branches = await this.prisma.branch.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
    let categoryIds: string[] | undefined;
    if (q.categoryId) categoryIds = [q.categoryId, ...(await this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId, parentId: q.categoryId }, select: { id: true } })).map((c) => c.id)];
    const text = q.q?.trim();
    const where: Prisma.ProductWhereInput = {
      tenantId: a.tenantId,
      deletedAt: null,
      active: true,
      kind: 'PHU_TUNG',
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(q.origin ? { origin: q.origin } : {}),
      ...(q.inStock ? { stock: { some: { quantity: { gt: 0 }, branchId: { in: branches.map((b) => b.id) } } } } : {}),
      AND: [
        ...(q.make ? [{ OR: [{ vehicleMakes: { has: q.make } }, { vehicleMakes: { isEmpty: true } }] }] : []),
        // Size lốp gõ "185/60R15" hay "1856015" đều tìm được (mã / tên)
        ...(text ? [{ OR: [{ searchText: { contains: searchKey(text) } }, { code: { contains: text.toUpperCase() } }, { name: { contains: text, mode: 'insensitive' as const } }] }] : []),
      ],
    };
    const [total, rows, origins] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { category: { select: { name: true, parent: { select: { name: true } } } }, stock: true },
      }),
      this.prisma.product.groupBy({ by: ['origin'], where: { tenantId: a.tenantId, deletedAt: null, kind: 'PHU_TUNG', origin: { not: null } }, orderBy: { origin: 'asc' } }),
    ]);
    const lots = await this.prisma.stockLot.findMany({
      where: { productId: { in: rows.filter((p) => p.trackLots).map((p) => p.id) }, qtyLeft: { gt: 0 }, branchId: { in: branches.map((b) => b.id) } },
      orderBy: [{ mfgDate: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }],
      select: { productId: true, branchId: true, lotNo: true, mfgDate: true, mfgPrecision: true, qtyLeft: true },
    });
    const cost = this.seesCost(a);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      branches,
      origins: origins.map((o) => o.origin!).filter(Boolean),
      items: rows.map((p) => {
        const byBranch = Object.fromEntries(branches.map((b) => [b.id, num(p.stock.find((s) => s.branchId === b.id)?.quantity)]));
        // Gộp các lô cùng số lô / lô date (nhiều chi nhánh) để biết đang còn DOT nào, bao nhiêu
        const groups = new Map<string, { lotNo: string | null; mfgDate: Date | null; mfgPrecision: string | null; qty: number; branches: Record<string, number> }>();
        for (const l of lots.filter((x) => x.productId === p.id)) {
          const k = `${l.lotNo ?? ''}|${l.mfgDate?.toISOString() ?? ''}`;
          const g = groups.get(k) ?? { lotNo: l.lotNo, mfgDate: l.mfgDate, mfgPrecision: l.mfgPrecision, qty: 0, branches: {} };
          g.qty += num(l.qtyLeft);
          g.branches[l.branchId] = (g.branches[l.branchId] ?? 0) + num(l.qtyLeft);
          groups.set(k, g);
        }
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          brand: p.brand,
          origin: p.origin,
          unit: p.unit,
          category: p.category ? (p.category.parent ? `${p.category.parent.name} › ${p.category.name}` : p.category.name) : null,
          tire: isTireProduct({ name: p.name, category: p.category?.name, parentCategory: p.category?.parent?.name }),
          /** Giá Bình Dương (trống thì dùng giá chính), giá Bình Phước (giá chính), giá xuất VAT */
          priceBd: Number(p.salePriceBd ?? p.salePrice),
          priceBp: Number(p.salePrice),
          vatPrice: p.vatPrice === null ? null : Number(p.vatPrice),
          costPrice: cost ? Number(p.costPrice) : null,
          stock: byBranch,
          total: Object.values(byBranch).reduce((s, x) => s + x, 0),
          lots: [...groups.values()],
        };
      }),
    };
  }

  // ---------------- Tồn theo lô (lô date) ----------------

  /**
   * Các lô còn hàng ở chi nhánh: số lô / DOT, lô date, tồn lô, ngày nhập. Sắp lô date cũ trước
   * (lô chưa ghi lô date xếp cuối) để biết hàng nào cần bán trước.
   */
  async lots(a: Access, q: { branchId: string; q?: string; categoryId?: string; olderThanMonths?: number; page: number; pageSize: number }) {
    if (!AccessService.canAccessBranch(a, q.branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    const text = q.q?.trim();
    let categoryIds: string[] | undefined;
    if (q.categoryId) categoryIds = [q.categoryId, ...(await this.prisma.productCategory.findMany({ where: { tenantId: a.tenantId, parentId: q.categoryId }, select: { id: true } })).map((c) => c.id)];
    const cutoff = q.olderThanMonths ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - q.olderThanMonths, new Date().getUTCDate())) : null;
    // Lọc theo sản phẩm (tên / mã / nhóm) trước, rồi lấy lô (bảng lô không nối khoá ngoài với sản phẩm)
    const productFilter = text || categoryIds;
    const productIds = productFilter
      ? (
          await this.prisma.product.findMany({
            where: {
              tenantId: a.tenantId,
              deletedAt: null,
              ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
              ...(text ? { OR: [{ searchText: { contains: searchKey(text) } }, { code: { contains: text.toUpperCase() } }] } : {}),
            },
            select: { id: true },
          })
        ).map((p) => p.id)
      : null;
    const where: Prisma.StockLotWhereInput = {
      tenantId: a.tenantId,
      branchId: q.branchId,
      qtyLeft: { gt: 0 },
      ...(cutoff ? { mfgDate: { lte: cutoff } } : {}),
      ...(productIds ? { productId: { in: productIds } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockLot.count({ where }),
      this.prisma.stockLot.findMany({
        where,
        orderBy: [{ mfgDate: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }, { createdAt: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const products = new Map(
      (
        await this.prisma.product.findMany({
          where: { id: { in: [...new Set(rows.map((l) => l.productId))] }, deletedAt: null },
          select: { id: true, code: true, name: true, unit: true, category: { select: { name: true, parent: { select: { name: true } } } } },
        })
      ).map((p) => [p.id, p]),
    );
    const cost = this.seesCost(a);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((l) => {
        const p = products.get(l.productId);
        return {
          id: l.id,
          product: {
            id: l.productId,
            code: p?.code ?? '',
            name: p?.name ?? '(đã xoá)',
            unit: p?.unit ?? null,
            category: p?.category ? (p.category.parent ? `${p.category.parent.name} › ${p.category.name}` : p.category.name) : null,
          },
          lotNo: l.lotNo,
          mfgDate: l.mfgDate,
          mfgPrecision: l.mfgPrecision,
          qtyIn: num(l.qtyIn),
          qtyLeft: num(l.qtyLeft),
          unitCost: cost ? Number(l.unitCost) : null,
          receivedAt: l.receivedAt,
          source: l.source,
        };
      }),
    };
  }

  // ---------------- Nhập tồn kho từ file ----------------

  /**
   * Xem trước file tồn kho (CSV / Excel): đối chiếu sản phẩm, kiểm lô date, chia theo chi nhánh.
   * Chưa ghi gì; bấm xác nhận thì trang web tạo phiếu nhập kho (mỗi chi nhánh một phiếu).
   */
  async importPreview(a: Access, file: { buffer: Buffer; originalname: string } | undefined, branchId: string | null) {
    if (!AccessService.has(a, 'inventory.manage')) throw new ForbiddenException('Bạn không có quyền nhập kho');
    if (!file?.buffer?.length) throw new BadRequestException('Chưa chọn file');
    if (branchId && !AccessService.canAccessBranch(a, branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    let table: { headers: string[]; rows: string[][] };
    if (file.buffer.subarray(0, 2).toString('latin1') === 'PK') {
      let sheets: Awaited<ReturnType<typeof readXlsxTables>>;
      try {
        sheets = await readXlsxTables(file.buffer);
      } catch {
        throw new BadRequestException('Không đọc được file Excel. Hãy lưu lại dạng .xlsx hoặc xuất CSV.');
      }
      const ok = (h: string[]) => {
        const c = mapHeaders(h, STOCK_COLUMNS);
        return c.qty !== undefined && (c.code !== undefined || c.name !== undefined);
      };
      table = sheets.find((t) => ok(t.headers)) ?? sheets[0] ?? { headers: [], rows: [] };
    } else {
      const d = decodeFile(file.buffer);
      if (d.lossy) throw new BadRequestException('File mất dấu tiếng Việt (bảng mã cũ). Hãy lưu lại dạng "CSV UTF-8" hoặc .xlsx.');
      table = parseTable(d.text);
    }
    if (!table.rows.length) throw new BadRequestException('File không có dòng dữ liệu nào');
    const [products, branches] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId: a.tenantId, deletedAt: null },
        select: { id: true, code: true, name: true, kind: true, trackLots: true, category: { select: { name: true, parent: { select: { name: true } } } } },
      }),
      this.prisma.branch.findMany({ where: { tenantId: a.tenantId, deletedAt: null }, select: { id: true, code: true, name: true } }),
    ]);
    const visible = new Set(this.branchIds(a, branches));
    let result: ReturnType<typeof analyzeStockRows>;
    try {
      result = analyzeStockRows(table.headers, table.rows, {
        products: products.map((p) => ({ id: p.id, code: p.code, name: p.name, kind: p.kind, trackLots: p.trackLots, category: p.category?.name ?? null, parentCategory: p.category?.parent?.name ?? null })),
        branches: branches.filter((b) => visible.has(b.id)),
        defaultBranchId: branchId,
      });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    if (!result.lines.length) throw new BadRequestException(result.issues[0]?.message ?? 'Không có dòng nào nhập được');
    return {
      fileName: Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200),
      summary: result.summary,
      branches: branches.filter((b) => result.lines.some((l) => l.branchId === b.id)),
      // Giá nhập trong file chỉ hiện / dùng cho người có quyền giá vốn
      lines: this.seesCost(a) ? result.lines : result.lines.map((l) => ({ ...l, unitCost: null })),
      issues: result.issues.slice(0, 300),
      totalIssues: result.issues.length,
    };
  }

  // ---------------- Phiếu kho ----------------

  async createDocument(a: Access, dto: DocInput, ip?: string) {
    const need = dto.type === 'DIEU_CHINH' ? 'inventory.adjust.approve' : 'inventory.manage';
    // Phiếu nhập có giá nhập: người có quyền giá vốn (quản lý chi nhánh) cũng lập được, trong chi nhánh của mình
    const allowed = AccessService.has(a, need) || (dto.type === 'NHAP' && this.seesCost(a));
    if (!allowed) throw new ForbiddenException(dto.type === 'DIEU_CHINH' ? 'Điều chỉnh tồn cần Quản lý / Chủ garage duyệt' : 'Bạn không có quyền nhập / chuyển kho');
    if (!AccessService.canAccessBranch(a, dto.branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    if (!dto.lines.length) throw new BadRequestException('Phiếu chưa có dòng hàng nào');
    // Phiếu nhập: một sản phẩm được nhiều dòng (mỗi dòng một lô, VD lốp nhiều mã DOT)
    if (dto.type !== 'NHAP' && new Set(dto.lines.map((l) => l.productId)).size !== dto.lines.length) throw new BadRequestException('Một sản phẩm chỉ ghi một dòng trên phiếu');

    const doc = await this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({ where: { id: dto.branchId, tenantId: a.tenantId, deletedAt: null } });
      if (!branch) throw new BadRequestException('Chi nhánh không hợp lệ');
      if (dto.type === 'CHUYEN') {
        if (!dto.toBranchId || dto.toBranchId === dto.branchId) throw new BadRequestException('Chọn chi nhánh nhận khác chi nhánh chuyển');
        if (!(await tx.branch.findFirst({ where: { id: dto.toBranchId, tenantId: a.tenantId, deletedAt: null } }))) throw new BadRequestException('Chi nhánh nhận không hợp lệ');
      }
      if (dto.supplierId) await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${dto.supplierId}::uuid FOR SHARE`;
      if (dto.supplierId && !(await tx.supplier.findFirst({ where: { id: dto.supplierId, tenantId: a.tenantId, deletedAt: null } }))) throw new BadRequestException('Nhà cung cấp không hợp lệ');
      const products = await tx.product.findMany({
        where: { id: { in: dto.lines.map((l) => l.productId) }, tenantId: a.tenantId, deletedAt: null },
        include: { category: { select: { name: true, parent: { select: { name: true } } } } },
      });
      const byId = new Map(products.map((p) => [p.id, p]));

      const lines = dto.lines.map((l, i) => {
        const p = byId.get(l.productId);
        if (!p) throw new BadRequestException(`Dòng ${i + 1}: sản phẩm không hợp lệ`);
        if (p.kind === 'DICH_VU') throw new BadRequestException(`Dòng ${i + 1} (${p.name}): dịch vụ không có tồn kho`);
        const qty = dto.type === 'DIEU_CHINH' ? qtyOf(l.countedQty, true) : qtyOf(l.quantity);
        if (!qty) throw new BadRequestException(`Dòng ${i + 1} (${p.name}): số lượng không hợp lệ`);
        // Giá nhập chỉ người có quyền giá vốn ghi; người khác nhập hàng theo giá vốn hiện tại
        const unitCost = dto.type === 'NHAP' ? (this.seesCost(a) ? (l.unitCost ?? Number(p.costPrice)) : Number(p.costPrice)) : null;
        if (dto.type !== 'NHAP') return { p, qty, unitCost, lotNo: null, mfg: null };
        // Lô date: lốp theo tuần/năm (DOT), hàng khác theo ngày hoặc tháng/năm
        const tire = isTireProduct({ name: p.name, category: p.category?.name, parentCategory: p.category?.parent?.name });
        let lotNo = l.lotNo?.trim() || null;
        let mfg: ReturnType<typeof parseLotMfg> = null;
        try {
          mfg = parseLotMfg(l.mfg || (tire && lotNo && /^(dot\s*)?\d{4}$/i.test(lotNo) ? lotNo : null), tire);
        } catch (e) {
          throw new BadRequestException(`Dòng ${i + 1} (${p.name}): ${(e as Error).message}`);
        }
        if (tire && mfg?.dot && !lotNo) lotNo = mfg.dot;
        return { p, qty, unitCost, lotNo, mfg };
      });

      const code = `${DOC_PREFIX[dto.type]}${String(await reserveNumbers(tx, a.tenantId, `stockdoc.${dto.type}`)).padStart(6, '0')}`;
      const total = dto.type === 'NHAP' ? lines.reduce((s, l) => s + Math.round(Number(l.qty) * (l.unitCost ?? 0)), 0) : 0;
      const d = await tx.stockDocument.create({
        data: { tenantId: a.tenantId, code, type: dto.type, branchId: dto.branchId, toBranchId: dto.toBranchId ?? null, supplierId: dto.supplierId ?? null, refNo: dto.refNo?.trim() || null, note: dto.note?.trim() || null, total: BigInt(total), createdBy: a.userId },
      });
      const base = { tenantId: a.tenantId, documentId: d.id, actorId: a.userId };
      let changed = 0;
      for (const l of lines) {
        if (dto.type === 'NHAP') {
          // Có lô date mà sản phẩm chưa quản lý theo lô → bật (tồn cũ thành lô đầu kỳ, xuất trước).
          // Chỉ ghi số lô (không lô date) cho hàng không quản lý lô: bỏ qua số lô như trước.
          if (l.mfg && l.p.kind === 'PHU_TUNG') await enableLots(tx, a.tenantId, l.p.id);
          await applyMovement(tx, {
            ...base,
            branchId: dto.branchId,
            productId: l.p.id,
            kind: 'NHAP_HANG',
            quantity: l.qty,
            unitCost: l.unitCost,
            lotNo: l.lotNo,
            mfgDate: l.mfg?.date ?? null,
            mfgPrecision: l.mfg?.precision ?? null,
          });
          await tx.product.update({ where: { id: l.p.id }, data: { costPrice: BigInt(l.unitCost ?? 0) } });
          changed++;
        } else if (dto.type === 'CHUYEN') {
          // Hàng quản lý lô: chi nhánh nhận nhận đúng các lô đã xuất (giữ số lô, giá vốn, ngày vào kho)
          const out = await applyMovementWithCost(tx, { ...base, branchId: dto.branchId, productId: l.p.id, kind: 'CHUYEN_DI', quantity: l.qty.neg() });
          await applyMovement(tx, { ...base, branchId: dto.toBranchId!, productId: l.p.id, kind: 'CHUYEN_DEN', quantity: l.qty, unitCost: out.unitCost, inLots: out.lots });
          changed++;
        } else {
          // Kiểm kê: ghi chênh lệch giữa số đếm và tồn trên sổ
          const delta = l.qty.minus(await currentQty(tx, l.p.id, dto.branchId));
          if (delta.isZero()) continue;
          await applyMovement(tx, { ...base, branchId: dto.branchId, productId: l.p.id, kind: 'DIEU_CHINH', quantity: delta, note: `Kiểm kê: đếm được ${l.qty.toString()}` });
          changed++;
        }
      }
      if (!changed) throw new BadRequestException('Số đếm khớp tồn trên sổ, không có gì để điều chỉnh');
      return d;
    });
    await this.audit.log({ tenantId: a.tenantId, actorId: a.userId, action: `stock.${dto.type.toLowerCase()}`, entity: 'stock_document', entityId: doc.id, after: { code: doc.code, lines: dto.lines.length, total: Number(doc.total) }, ip });
    return { id: doc.id, code: doc.code };
  }

  async documents(a: Access, q: { type?: StockDocType; branchId?: string; from?: string; to?: string; page: number; pageSize: number }) {
    const branches = await this.prisma.branch.findMany({ where: { tenantId: a.tenantId }, select: { id: true, code: true, name: true } });
    const visible = this.branchIds(a, branches);
    const where: Prisma.StockDocumentWhereInput = {
      tenantId: a.tenantId,
      ...(q.type ? { type: q.type } : {}),
      ...(vnDayRange(q.from, q.to) ? { createdAt: vnDayRange(q.from, q.to) } : {}),
      ...(q.branchId ? { OR: [{ branchId: q.branchId }, { toBranchId: q.branchId }] } : { OR: [{ branchId: { in: visible } }, { toBranchId: { in: visible } }] }),
    };
    if (q.branchId && !visible.includes(q.branchId)) throw new ForbiddenException('Bạn không làm việc ở chi nhánh này');
    const [total, rows] = await Promise.all([
      this.prisma.stockDocument.count({ where }),
      this.prisma.stockDocument.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { supplier: { select: { name: true } }, _count: { select: { movements: true } } } }),
    ]);
    const bmap = new Map(branches.map((b) => [b.id, b]));
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.createdBy).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const cost = this.seesCost(a);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((d) => ({
        id: d.id,
        code: d.code,
        type: d.type,
        branch: bmap.get(d.branchId) ?? null,
        toBranch: d.toBranchId ? (bmap.get(d.toBranchId) ?? null) : null,
        supplier: d.supplier?.name ?? null,
        refNo: d.refNo,
        note: d.note,
        lines: d.type === 'CHUYEN' ? d._count.movements / 2 : d._count.movements,
        total: cost ? Number(d.total) : null,
        createdBy: d.createdBy ? (users.get(d.createdBy) ?? null) : null,
        createdAt: d.createdAt,
      })),
    };
  }

  async document(a: Access, id: string) {
    const d = await this.prisma.stockDocument.findFirst({
      where: { id, tenantId: a.tenantId },
      include: {
        supplier: true,
        movements: { include: { product: { select: { id: true, code: true, name: true, unit: true, mfgMonth: true, mfgYear: true, category: { select: { name: true, parent: { select: { name: true } } } } } } }, orderBy: { seq: 'asc' } },
      },
    });
    if (!d) throw new NotFoundException('Không tìm thấy phiếu');
    if (![d.branchId, d.toBranchId].some((b) => b && AccessService.canAccessBranch(a, b))) throw new NotFoundException('Không tìm thấy phiếu');
    const branches = new Map((await this.prisma.branch.findMany({ where: { tenantId: a.tenantId }, select: { id: true, code: true, name: true } })).map((b) => [b.id, b]));
    const user = d.createdBy ? await this.prisma.user.findUnique({ where: { id: d.createdBy }, select: { fullName: true } }) : null;
    const cost = this.seesCost(a);
    const lines = d.movements.filter((m) => m.kind !== 'CHUYEN_DEN');
    return {
      id: d.id,
      code: d.code,
      type: d.type,
      branch: branches.get(d.branchId) ?? null,
      toBranch: d.toBranchId ? (branches.get(d.toBranchId) ?? null) : null,
      supplier: d.supplier ? { id: d.supplier.id, name: d.supplier.name, phone: d.supplier.phone } : null,
      refNo: d.refNo,
      note: d.note,
      total: cost ? Number(d.total) : null,
      createdBy: user?.fullName ?? null,
      createdAt: d.createdAt,
      lines: lines.map((m) => ({
        product: {
          id: m.product.id,
          code: m.product.code,
          name: m.product.name,
          unit: m.product.unit,
          mfgMonth: m.product.mfgMonth,
          mfgYear: m.product.mfgYear,
          category: m.product.category ? (m.product.category.parent ? `${m.product.category.parent.name} › ${m.product.category.name}` : m.product.category.name) : null,
        },
        quantity: Math.abs(num(m.quantity)),
        delta: num(m.quantity),
        balance: num(m.balance),
        unitCost: cost && m.unitCost !== null ? Number(m.unitCost) : null,
        note: m.note,
      })),
    };
  }
}

/** Lần đầu (garage chưa có nhóm nào): tạo bộ nhóm sản phẩm mẫu. Gọi cả trước khi nhập dữ liệu cũ để nhóm mẫu không bị bỏ qua. */
export async function ensureDefaultCategories(tx: Prisma.TransactionClient, tenantId: string) {
  if (await tx.productCategory.count({ where: { tenantId } })) return;
  for (const [i, [name, children]] of DEFAULT_CATEGORIES.entries()) {
    const p = await tx.productCategory.create({ data: { tenantId, name, sortOrder: i } });
    await tx.productCategory.createMany({ data: children.map((c, j) => ({ tenantId, parentId: p.id, name: c, sortOrder: j })) });
  }
}
