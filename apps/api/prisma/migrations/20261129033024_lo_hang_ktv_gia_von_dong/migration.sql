-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "cost_price" BIGINT,
ADD COLUMN     "technician_id" UUID,
ADD COLUMN     "technician_name" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "track_lots" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "stock_lots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_no" TEXT,
    "unit_cost" BIGINT NOT NULL,
    "qty_in" DECIMAL(12,2) NOT NULL,
    "qty_left" DECIMAL(12,2) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_lot_moves" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "quantity" DECIMAL(12,2) NOT NULL,
    "unit_cost" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_lot_moves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_lots_product_id_branch_id_received_at_idx" ON "stock_lots"("product_id", "branch_id", "received_at");

-- CreateIndex
CREATE INDEX "stock_lots_tenant_id_idx" ON "stock_lots"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_lot_moves_lot_id_idx" ON "stock_lot_moves"("lot_id");

-- CreateIndex
CREATE INDEX "stock_lot_moves_movement_id_idx" ON "stock_lot_moves"("movement_id");

-- AddForeignKey
ALTER TABLE "stock_lot_moves" ADD CONSTRAINT "stock_lot_moves_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "stock_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
