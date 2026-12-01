-- Lô date (ngày sản xuất) cho lô hàng. Chỉ thêm cột mới (cho phép trống) vào bảng stock_lots,
-- không đổi / xoá cột cũ. Lốp: tuần/năm theo mã DOT; hàng khác: ngày hoặc tháng/năm.
ALTER TABLE "stock_lots" ADD COLUMN "mfg_date" DATE;
ALTER TABLE "stock_lots" ADD COLUMN "mfg_precision" TEXT;
CREATE INDEX "stock_lots_branch_id_mfg_date_idx" ON "stock_lots" ("branch_id", "mfg_date");
