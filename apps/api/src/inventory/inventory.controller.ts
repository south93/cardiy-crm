import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions } from '../common/auth.decorators';
import { clientIp, type RequestAuth } from '../common/request-auth';
import { dateRangeQuery } from '../common/date-range';
import { ZodPipe } from '../common/zod.pipe';
import { InventoryService } from './inventory.service';

const money = z.coerce.number().int('Tiền là số nguyên (đồng)').min(0).max(1_000_000_000_000);
const text = (max: number) => z.string().trim().max(max).optional().nullable();
const qty = z.union([z.string().max(20), z.number()]);
const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

const productSchema = z.object({
  code: z
    .string()
    .trim()
    .max(40)
    .regex(/^[A-Za-z0-9._\-/]*$/, 'Mã hàng chỉ gồm chữ, số và . _ - /')
    .optional()
    .nullable(),
  name: z.string().trim().min(1, 'Cần nhập tên sản phẩm').max(200),
  kind: z.enum(['PHU_TUNG', 'DICH_VU']),
  categoryId: z.string().uuid().optional().nullable(),
  brand: text(80),
  origin: text(60),
  unit: text(20),
  salePrice: money,
  // Trống = không có giá riêng (không ép thành 0)
  salePriceBd: z.preprocess((v) => (v === '' || v === null ? null : v), money.nullable()).optional(),
  vatPrice: z.preprocess((v) => (v === '' || v === null ? null : v), money.nullable()).optional(),
  costPrice: money.optional(),
  vehicleMakes: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
  minStock: z.coerce.number().min(0).max(1_000_000).optional().nullable(),
  mfgMonth: z.coerce.number().int().min(1, 'Tháng 1–12').max(12, 'Tháng 1–12').optional().nullable(),
  mfgYear: z.coerce.number().int().min(1990, 'Năm sản xuất không hợp lệ').max(new Date().getFullYear() + 1, 'Năm sản xuất không hợp lệ').optional().nullable(),
  note: text(2000),
  active: z.boolean().optional(),
  trackLots: z.boolean().optional(),
  /** Ảnh sản phẩm (id file đã tải lên), ảnh đầu tiên là ảnh chính */
  imageFileIds: z.array(z.string().uuid()).max(8, 'Tối đa 8 ảnh').optional(),
});
const productCreate = productSchema.refine((v) => !v.mfgMonth || v.mfgYear, { message: 'Có tháng sản xuất thì cần nhập năm', path: ['mfgYear'] });
const listSchema = z.object({
  q: z.string().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  kind: z.enum(['PHU_TUNG', 'DICH_VU']).optional(),
  make: z.string().max(40).optional(),
  branchId: z.string().uuid().optional(),
  lowStock: bool.optional(),
  active: bool.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const supplierSchema = z.object({ name: z.string().trim().min(1, 'Cần nhập tên nhà cung cấp').max(150), phone: text(20), address: text(300), taxCode: text(20), note: text(1000), openingPayable: z.coerce.number().int().min(0).max(1_000_000_000_000).optional() });
const docSchema = z.object({
  type: z.enum(['NHAP', 'CHUYEN', 'DIEU_CHINH']),
  branchId: z.string().uuid(),
  toBranchId: z.string().uuid().optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  refNo: text(50),
  note: text(1000),
  lines: z.array(z.object({ productId: z.string().uuid(), quantity: qty.optional(), unitCost: money.optional(), countedQty: qty.optional(), lotNo: z.string().trim().max(40).nullable().optional(), mfg: z.string().trim().max(20).nullable().optional() })).min(1, 'Phiếu chưa có dòng hàng nào').max(300),
});
const priceListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  make: z.string().trim().max(50).optional(),
  origin: z.string().trim().max(60).optional(),
  inStock: bool.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
const lotList = z.object({
  branchId: z.string().uuid(),
  q: z.string().trim().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  /** Chỉ lô có lô date cũ hơn N tháng */
  olderThanMonths: z.coerce.number().int().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const docList = z.object({
  type: z.enum(['NHAP', 'CHUYEN', 'DIEU_CHINH']).optional(),
  branchId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  ...dateRangeQuery,
});

@Controller()
export class InventoryController {
  constructor(private readonly inv: InventoryService) {}

  // Nhóm sản phẩm
  @RequirePermissions('inventory.view')
  @Get('product-categories')
  categories(@CurrentAuth() auth: RequestAuth) {
    return this.inv.categories(auth.access);
  }

  @RequirePermissions('inventory.manage')
  @Post('product-categories')
  createCategory(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(z.object({ name: z.string().trim().min(1).max(80), parentId: z.string().uuid().optional().nullable() }))) dto: { name: string; parentId?: string | null }) {
    return this.inv.createCategory(auth.access, dto);
  }

  @RequirePermissions('inventory.manage')
  @Patch('product-categories/:id')
  renameCategory(
    @CurrentAuth() auth: RequestAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ name: z.string().trim().min(1).max(80).optional(), code: z.string().trim().max(20).regex(/^[A-Za-z0-9_-]*$/, 'Mã viết tắt chỉ gồm chữ, số, - và _').nullable().optional() }))) dto: { name?: string; code?: string | null },
  ) {
    return this.inv.renameCategory(auth.access, id, dto);
  }

  /** Xoá nhóm: nhóm còn nhóm con thì không cho; còn sản phẩm thì phải chọn nhóm nhận (moveTo) */
  @RequirePermissions('inventory.manage')
  @Post('product-categories/:id/delete')
  @HttpCode(200)
  deleteCategory(
    @CurrentAuth() auth: RequestAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ moveTo: z.string().uuid().nullable().optional() }))) dto: { moveTo?: string | null },
    @Req() req: Request,
  ) {
    return this.inv.deleteCategory(auth.access, id, dto.moveTo ?? null, clientIp(req));
  }

  // Chuẩn hoá tên / xoá hàng loạt (khai báo trước products/:id)
  @RequirePermissions('inventory.manage')
  @Get('products/name-suggestions')
  nameSuggestions(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(z.object({ categoryId: z.string().uuid().optional() }))) q: { categoryId?: string }) {
    return this.inv.nameSuggestions(auth.access, q);
  }

  @RequirePermissions('inventory.manage')
  @Post('products/rename')
  @HttpCode(200)
  renameMany(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodPipe(z.object({ items: z.array(z.object({ id: z.string().uuid(), name: z.string().trim().min(1, 'Tên sản phẩm trống').max(200) })).min(1).max(3000) }))) dto: { items: { id: string; name: string }[] },
    @Req() req: Request,
  ) {
    return this.inv.renameMany(auth.access, dto.items, clientIp(req));
  }

  @RequirePermissions('inventory.manage')
  @Post('products/bulk-delete')
  @HttpCode(200)
  removeMany(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }))) dto: { ids: string[] }, @Req() req: Request) {
    return this.inv.removeMany(auth.access, dto.ids, clientIp(req));
  }

  // Sản phẩm
  @RequirePermissions('inventory.view')
  @Get('products')
  list(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.inv.list(auth.access, q);
  }

  @RequirePermissions('inventory.view')
  @Get('products/vehicle-makes')
  makes(@CurrentAuth() auth: RequestAuth) {
    return this.inv.makes(auth.access);
  }

  @RequirePermissions('inventory.view')
  @Get('products/:id')
  get(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.get(auth.access, id);
  }

  @RequirePermissions('inventory.manage')
  @Post('products')
  create(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(productCreate)) dto: z.infer<typeof productSchema>, @Req() req: Request) {
    return this.inv.create(auth.access, dto, clientIp(req));
  }

  @RequirePermissions('inventory.manage')
  @Patch('products/:id')
  update(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(productSchema.partial())) dto: Partial<z.infer<typeof productSchema>>, @Req() req: Request) {
    return this.inv.update(auth.access, id, dto, clientIp(req));
  }

  // Giá vốn: quyền riêng (chủ garage, quản lý chi nhánh)
  @RequirePermissions('cost.view')
  @Patch('products/:id/cost')
  setCost(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ costPrice: money }))) dto: { costPrice: number }, @Req() req: Request) {
    return this.inv.setCost(auth.access, id, dto.costPrice, clientIp(req));
  }

  @RequirePermissions('inventory.manage')
  @Delete('products/:id')
  remove(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.inv.remove(auth.access, id, clientIp(req));
  }

  // Nhà cung cấp
  /** Danh sách gọn (mã, tên) để chọn trên phiếu nhập / nhập file: ai lập được phiếu nhập đều dùng được */
  @RequirePermissions('inventory.view')
  @Get('suppliers/options')
  supplierOptions(@CurrentAuth() auth: RequestAuth) {
    return this.inv.supplierOptions(auth.access);
  }

  @RequirePermissions('purchase.manage')
  @Get('suppliers')
  suppliers(@CurrentAuth() auth: RequestAuth, @Query('q') q?: string) {
    return this.inv.suppliers(auth.access, q);
  }

  @RequirePermissions('purchase.manage')
  @Post('suppliers')
  createSupplier(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(supplierSchema)) dto: z.infer<typeof supplierSchema>, @Req() req: Request) {
    return this.inv.saveSupplier(auth.access, null, dto, clientIp(req));
  }

  @RequirePermissions('purchase.manage')
  @Patch('suppliers/:id')
  updateSupplier(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(supplierSchema)) dto: z.infer<typeof supplierSchema>, @Req() req: Request) {
    return this.inv.saveSupplier(auth.access, id, dto, clientIp(req));
  }

  /** Xoá một / nhiều NCC: chỉ xoá NCC hết nợ, NCC còn số dư được giữ lại kèm lý do */
  @RequirePermissions('purchase.manage')
  @Post('suppliers/bulk-delete')
  @HttpCode(200)
  removeSuppliers(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }))) dto: { ids: string[] }, @Req() req: Request) {
    return this.inv.removeSuppliers(auth.access, dto.ids, clientIp(req));
  }

  // Nhập tồn kho từ file: xem trước (CSV / Excel); xác nhận = tạo phiếu nhập kho
  @RequirePermissions('inventory.manage')
  @Post('stock-documents/import-preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  importPreview(@CurrentAuth() auth: RequestAuth, @UploadedFile() file: Express.Multer.File, @Query('branchId') branchId?: string) {
    return this.inv.importPreview(auth.access, file, branchId && /^[0-9a-f-]{36}$/i.test(branchId) ? branchId : null);
  }

  // Bảng giá: mọi người xem kho (kể cả bán hàng) tra giá + tồn tất cả chi nhánh để báo giá; giá vốn ẩn theo quyền
  @RequirePermissions('inventory.view')
  @Get('price-list')
  priceList(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(priceListQuery)) q: z.infer<typeof priceListQuery>) {
    return this.inv.priceList(auth.access, q);
  }

  // Tồn theo lô: số lô / DOT, lô date (lô cũ trước)
  @RequirePermissions('inventory.view')
  @Get('stock-lots')
  lots(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(lotList)) q: z.infer<typeof lotList>) {
    return this.inv.lots(auth.access, q);
  }

  // Phiếu kho (quyền chi tiết theo loại phiếu kiểm tra trong service)
  @RequirePermissions('inventory.view')
  @Get('stock-documents')
  documents(@CurrentAuth() auth: RequestAuth, @Query(new ZodPipe(docList)) q: z.infer<typeof docList>) {
    return this.inv.documents(auth.access, q);
  }

  @RequirePermissions('inventory.view')
  @Get('stock-documents/:id')
  document(@CurrentAuth() auth: RequestAuth, @Param('id', ParseUUIDPipe) id: string) {
    return this.inv.document(auth.access, id);
  }

  @RequirePermissions('inventory.view')
  @Post('stock-documents')
  createDocument(@CurrentAuth() auth: RequestAuth, @Body(new ZodPipe(docSchema)) dto: z.infer<typeof docSchema>, @Req() req: Request) {
    return this.inv.createDocument(auth.access, dto, clientIp(req));
  }
}
