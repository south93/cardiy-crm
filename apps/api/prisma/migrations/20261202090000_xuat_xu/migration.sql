-- Xuất xứ sản phẩm (tên nước). Chỉ thêm cột mới, cho phép trống; không đổi / xoá cột cũ.
-- Điền sẵn từ đuôi tên kiểu AppSheet ("... - Thái Lan") do bước đồng bộ sau cập nhật (seed) làm, không ghi đè.
ALTER TABLE "products" ADD COLUMN "origin" TEXT;
