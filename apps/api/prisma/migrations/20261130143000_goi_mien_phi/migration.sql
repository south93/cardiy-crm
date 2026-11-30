-- Vòng 3.5: gói đối tác miễn phí (0đ) để duyệt hồ sơ khi sàn chưa thu phí.
-- Chỉ thêm dữ liệu; không đổi bảng / cột. Đã có mã MIEN_PHI thì bỏ qua.
INSERT INTO "plans" ("id", "code", "name", "monthly_fee", "billing_months", "description", "features", "active", "sort_order", "updated_at")
VALUES (
  gen_random_uuid(), 'MIEN_PHI', 'Miễn phí', 0, 1,
  'Dùng thử / hợp tác không thu phí. Đối tác hoạt động ngay khi được duyệt.',
  ARRAY['Gian hàng trên sàn', 'Nhận yêu cầu đặt lịch', 'Không thu phí hằng tháng']::TEXT[],
  true, 0, CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;
