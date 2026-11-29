import { Prisma, type StockMoveKind } from '@prisma/client';
import { allocateFifo } from './lot-rules';

type Tx = Prisma.TransactionClient;

export interface MovementInput {
  tenantId: string;
  branchId: string;
  productId: string;
  kind: StockMoveKind;
  quantity: Prisma.Decimal | string | number;
  unitCost?: bigint | number | null;
  documentId?: string | null;
  orderId?: string | null;
  note?: string | null;
  actorId?: string | null;
  /** Sản phẩm quản lý lô, hàng vào kho: số lô / DOT của lô mới */
  lotNo?: string | null;
  /** Ngày vào kho của lô mới (mặc định bây giờ) */
  receivedAt?: Date | null;
  /** Nguồn lô mới; mặc định theo loại phiếu */
  lotSource?: string | null;
  /** Chuyển kho đến: tạo lại đúng các lô đã xuất ở chi nhánh đi (giữ số lô, giá vốn, ngày vào kho) */
  inLots?: MovedLot[] | null;
}

export interface MovedLot {
  lotId: string;
  lotNo: string | null;
  qty: number;
  unitCost: number;
  receivedAt: Date;
}

/**
 * Ghi một dòng sổ kho và cập nhật tồn (nguyên tử: cộng trực tiếp trong SQL, khoá dòng tồn).
 * Cho phép tồn âm (bán trước, nhập sau) như cách garage đang làm trên AppSheet.
 * Sản phẩm quản lý lô: hàng vào tạo lô mới, hàng ra lấy lô vào kho sớm nhất trước (FIFO).
 * Trả về tồn sau khi ghi, giá vốn 1 đơn vị (hàng ra: theo lô thực xuất) và các lô đã dùng.
 */
export async function applyMovementWithCost(tx: Tx, m: MovementInput): Promise<{ balance: Prisma.Decimal; unitCost: number; lots: MovedLot[] }> {
  const q = new Prisma.Decimal(m.quantity);
  const rows = await tx.$queryRaw<{ quantity: Prisma.Decimal }[]>`
    INSERT INTO stock_levels (product_id, branch_id, quantity, updated_at)
    VALUES (${m.productId}::uuid, ${m.branchId}::uuid, ${q}::numeric, now())
    ON CONFLICT (product_id, branch_id) DO UPDATE SET quantity = stock_levels.quantity + EXCLUDED.quantity, updated_at = now()
    RETURNING quantity`;
  const balance = rows[0]!.quantity;
  const product = await tx.product.findUniqueOrThrow({ where: { id: m.productId }, select: { trackLots: true, costPrice: true } });
  const productCost = Number(product.costPrice);
  const qty = Number(q);

  // Hàng ra: tính giá vốn (theo lô nếu có) trước khi ghi sổ để lưu kèm dòng sổ
  let outCost: number | null = null;
  let takes: { lotId: string; qty: number; unitCost: number }[] = [];
  let lotRows: { id: string; lot_no: string | null; received_at: Date }[] = [];
  if (qty < 0) {
    if (product.trackLots) {
      lotRows = await tx.$queryRaw<{ id: string; lot_no: string | null; qty_left: Prisma.Decimal; unit_cost: bigint; received_at: Date }[]>`
        SELECT id, lot_no, qty_left, unit_cost, received_at FROM stock_lots
        WHERE product_id = ${m.productId}::uuid AND branch_id = ${m.branchId}::uuid AND qty_left > 0
        ORDER BY received_at, created_at
        FOR UPDATE`;
      const alloc = allocateFifo(
        (lotRows as unknown as { id: string; qty_left: Prisma.Decimal; unit_cost: bigint }[]).map((l) => ({ id: l.id, qtyLeft: Number(l.qty_left), unitCost: Number(l.unit_cost) })),
        -qty,
        productCost,
      );
      takes = alloc.takes;
      outCost = alloc.unitCost;
    } else outCost = productCost;
  }

  const unitCost = m.unitCost != null ? BigInt(m.unitCost) : outCost != null ? BigInt(outCost) : null;
  const mv = await tx.stockMovement.create({
    data: {
      tenantId: m.tenantId,
      branchId: m.branchId,
      productId: m.productId,
      kind: m.kind,
      quantity: q,
      balance,
      unitCost,
      documentId: m.documentId ?? null,
      orderId: m.orderId ?? null,
      note: m.note ?? null,
      createdBy: m.actorId ?? null,
    },
  });

  if (!product.trackLots) return { balance, unitCost: unitCost != null ? Number(unitCost) : productCost, lots: [] };

  if (qty < 0) {
    const used: MovedLot[] = [];
    for (const t of takes) {
      await tx.stockLot.update({ where: { id: t.lotId }, data: { qtyLeft: { decrement: t.qty } } });
      await tx.stockLotMove.create({ data: { lotId: t.lotId, movementId: mv.id, quantity: -t.qty, unitCost: BigInt(t.unitCost) } });
      const l = lotRows.find((x) => x.id === t.lotId)!;
      used.push({ lotId: t.lotId, lotNo: l.lot_no, qty: t.qty, unitCost: t.unitCost, receivedAt: l.received_at });
    }
    return { balance, unitCost: outCost ?? productCost, lots: used };
  }

  // Hàng vào: chuyển kho đến thì tạo lại đúng các lô đã xuất; còn lại tạo 1 lô mới
  const source = m.lotSource ?? (m.kind === 'NHAP_HANG' ? 'NHAP_HANG' : m.kind === 'CHUYEN_DEN' ? 'CHUYEN_DEN' : 'DIEU_CHINH');
  const incoming: { lotNo: string | null; qty: number; unitCost: number; receivedAt: Date }[] = m.inLots?.length
    ? m.inLots.map((l) => ({ lotNo: l.lotNo, qty: l.qty, unitCost: l.unitCost, receivedAt: l.receivedAt }))
    : [{ lotNo: m.lotNo?.trim() || null, qty, unitCost: unitCost != null ? Number(unitCost) : productCost, receivedAt: m.receivedAt ?? new Date() }];
  // Phần chuyển đến không có lô gốc (chi nhánh đi đang tồn âm) thành 1 lô theo giá vốn sản phẩm
  const covered = incoming.reduce((s, l) => s + l.qty, 0);
  if (m.inLots?.length && covered < qty) incoming.push({ lotNo: null, qty: Math.round((qty - covered) * 100) / 100, unitCost: productCost, receivedAt: new Date() });
  const created: MovedLot[] = [];
  for (const l of incoming) {
    if (l.qty <= 0) continue;
    const lot = await tx.stockLot.create({
      data: { tenantId: m.tenantId, branchId: m.branchId, productId: m.productId, lotNo: l.lotNo, unitCost: BigInt(l.unitCost), qtyIn: l.qty, qtyLeft: l.qty, receivedAt: l.receivedAt, source },
    });
    await tx.stockLotMove.create({ data: { lotId: lot.id, movementId: mv.id, quantity: l.qty, unitCost: BigInt(l.unitCost) } });
    created.push({ lotId: lot.id, lotNo: l.lotNo, qty: l.qty, unitCost: l.unitCost, receivedAt: l.receivedAt });
  }
  return { balance, unitCost: unitCost != null ? Number(unitCost) : productCost, lots: created };
}

/** Ghi một dòng sổ kho (giữ cách gọi cũ): trả về tồn sau khi ghi */
export async function applyMovement(tx: Tx, m: MovementInput) {
  return (await applyMovementWithCost(tx, m)).balance;
}

/** Tồn hiện tại (0 nếu chưa có dòng) */
export async function currentQty(tx: Tx, productId: string, branchId: string) {
  const s = await tx.stockLevel.findUnique({ where: { productId_branchId: { productId, branchId } } });
  return s?.quantity ?? new Prisma.Decimal(0);
}

/** Nhóm sản phẩm mẫu: tạo khi garage chưa có nhóm nào (sửa / thêm được trong Danh mục) */
export const DEFAULT_CATEGORIES: [string, string[]][] = [
  ['Lốp xe', ['Lốp du lịch', 'Lốp SUV / bán tải', 'Lốp tải nhẹ']],
  ['Mâm xe', ['Mâm đúc', 'Mâm nguyên bản']],
  ['Ắc quy', ['Ắc quy khô (MF)', 'Ắc quy nước']],
  ['Phuộc & giảm xóc', ['Giảm xóc', 'Lò xo', 'Rotuyn & phụ kiện gầm']],
  ['Nội thất', ['Bọc ghế', 'Thảm sàn', 'Màn hình & camera', 'Phụ kiện nội thất']],
  ['Ngoại thất', ['Đèn', 'Phim cách nhiệt', 'Ốp & body kit', 'Gạt mưa']],
  ['Phụ kiện & chăm sóc', ['Hoá chất chăm sóc', 'Phủ ceramic / PPF', 'Phụ kiện khác']],
  ['Dầu nhớt & lọc', ['Dầu động cơ', 'Dầu hộp số', 'Lọc dầu', 'Lọc gió', 'Lọc gió điều hoà']],
  ['Phanh', ['Má phanh', 'Đĩa phanh', 'Dầu phanh']],
  ['Điện & điều hoà', ['Bugi', 'Điều hoà', 'Điện thân xe']],
  ['Dịch vụ', ['Bảo dưỡng', 'Sửa chữa máy gầm', 'Đồng sơn', 'Chăm sóc xe', 'Lắp đặt']],
];

/** Hãng xe hay gặp (gợi ý khi gắn sản phẩm theo hãng; vẫn gõ được hãng khác) */
export const COMMON_MAKES = ['Toyota', 'Hyundai', 'Kia', 'Mazda', 'Ford', 'Honda', 'Mitsubishi', 'VinFast', 'Nissan', 'Suzuki', 'Chevrolet', 'Isuzu', 'Peugeot', 'Mercedes-Benz', 'BMW', 'Lexus', 'Audi', 'Volkswagen', 'Subaru', 'MG'];
