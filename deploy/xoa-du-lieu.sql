-- Xoá toàn bộ dữ liệu nghiệp vụ, đưa garage về trạng thái "mới thành lập".
-- KHÔNG chạy file này trực tiếp: dùng deploy/xoa-du-lieu.sh (chạy thử trước, sao lưu rồi mới xoá).
--
-- Biến psql:
--   phone  — số điện thoại tài khoản chủ garage (vai trò CG) được giữ lại
--   commit — 0: chạy thử (ROLLBACK, không đổi gì), 1: xoá thật (COMMIT)
--
-- GIỮ LẠI
--   * Tài khoản chủ garage (đăng nhập, mật khẩu, 2FA như cũ) + vai trò CG (và SA của sàn nếu có)
--   * Tenant garage của chủ (tên, mẫu in, mốc chăm sóc, cài đặt Zalo) + tenant sàn
--   * Quyền, vai trò hệ thống, vai trò tự tạo của garage, gói phí
--   * Cấu hình: Trợ lý AI, SMS, Zalo, tích điểm, luật nhắc bảo dưỡng, mẫu tin
--   * Danh mục chuẩn của sàn + banner sàn
--   * Nhật ký thao tác (audit_logs): CSDL chặn sửa/xoá bảng này theo thiết kế; thêm một dòng
--     "data.reset" ghi lại lần xoá này (ai xoá, lúc nào, bao nhiêu dòng)
-- XOÁ
--   * Mọi chi nhánh, nhân viên (tài khoản khác), khách hàng, xe, đơn, sản phẩm, nhóm hàng,
--     nhà cung cấp, tồn kho, phiếu nhập/xuất, thu chi, lịch hẹn, chăm sóc, file tải lên,
--     dữ liệu nhập AppSheet, gian hàng/voucher/yêu cầu sàn, cứu hộ, thuê xe, xe cũ, cộng đồng,
--     marketing, lịch sử Hỏi AI, phiên đăng nhập (mọi người phải đăng nhập lại)
--   * Các tenant khác (đối tác demo…) và tài khoản của họ
--   * Bộ đếm mã chứng từ → mã đơn, mã khách… đánh lại từ đầu

\set ON_ERROR_STOP on
SET client_min_messages = warning;
BEGIN;

CREATE TEMP TABLE k_user ON COMMIT DROP AS SELECT id FROM users WHERE phone = :'phone';

DO $$
BEGIN
  IF (SELECT count(*) FROM k_user) <> 1 THEN
    RAISE EXCEPTION 'Không tìm thấy tài khoản có số điện thoại này';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM memberships m
    JOIN membership_roles mr ON mr.membership_id = m.id AND mr.branch_id IS NULL
    JOIN roles r ON r.id = mr.role_id AND r.code = 'CG'
    JOIN tenants t ON t.id = m.tenant_id AND t.type = 'GARAGE'
    WHERE m.user_id IN (SELECT id FROM k_user)
  ) THEN
    RAISE EXCEPTION 'Tài khoản này không phải chủ garage (vai trò CG toàn hệ thống) — dừng, không xoá gì';
  END IF;
END $$;

-- Tenant giữ lại: tenant sàn + các garage mà người này là chủ (CG)
CREATE TEMP TABLE k_tenant ON COMMIT DROP AS
  SELECT id FROM tenants WHERE type = 'PLATFORM'
  UNION
  SELECT m.tenant_id FROM memberships m
  JOIN membership_roles mr ON mr.membership_id = m.id
  JOIN roles r ON r.id = mr.role_id AND r.code IN ('CG', 'SA')
  WHERE m.user_id IN (SELECT id FROM k_user);

-- Bảng giữ lại (không TRUNCATE); các bảng còn lại trong schema public bị xoá sạch
CREATE TEMP TABLE k_table (name text) ON COMMIT DROP;
INSERT INTO k_table VALUES
  ('_prisma_migrations'), ('tenants'), ('users'), ('memberships'), ('membership_roles'), ('roles'),
  ('permissions'), ('role_permissions'), ('audit_logs'), ('branches'), ('files'), ('plans'),
  ('ai_provider_configs'), ('sms_configs'), ('zalo_tokens'), ('loyalty_configs'), ('maintenance_rules'),
  ('notification_templates'), ('catalog_categories'), ('catalog_items'), ('platform_banners');

-- Đếm số dòng mọi bảng (trước khi xoá)
CREATE TEMP TABLE k_before (name text, n bigint) ON COMMIT DROP;
DO $$
DECLARE t text; c bigint;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO c;
    INSERT INTO k_before VALUES (t, c);
  END LOOP;
END $$;

\echo
\echo '=== Tài khoản giữ lại ==='
SELECT u.full_name AS "Họ tên", u.phone AS "SĐT" FROM users u WHERE u.id IN (SELECT id FROM k_user);
\echo '=== Garage / sàn giữ lại ==='
SELECT t.name AS "Tên", t.type AS "Loại" FROM tenants t WHERE t.id IN (SELECT id FROM k_tenant) ORDER BY t.type;
\echo '=== Tenant bị XOÁ (đối tác, garage khác) ==='
SELECT t.name AS "Tên", t.type AS "Loại" FROM tenants t WHERE t.id NOT IN (SELECT id FROM k_tenant) ORDER BY t.type, t.name;

-- 1. Phân quyền: chỉ giữ vai trò không gắn chi nhánh của chủ garage
DELETE FROM membership_roles
 WHERE branch_id IS NOT NULL
    OR membership_id NOT IN (SELECT id FROM memberships WHERE user_id IN (SELECT id FROM k_user) AND tenant_id IN (SELECT id FROM k_tenant));
DELETE FROM memberships WHERE user_id NOT IN (SELECT id FROM k_user) OR tenant_id NOT IN (SELECT id FROM k_tenant);

-- 2. File: chỉ giữ ảnh của danh mục chuẩn sàn / banner sàn
UPDATE catalog_items SET image_file_id = NULL
 WHERE image_file_id IS NOT NULL AND image_file_id NOT IN (SELECT id FROM files WHERE tenant_id IN (SELECT id FROM k_tenant));
UPDATE platform_banners SET image_file_id = NULL
 WHERE image_file_id IS NOT NULL AND image_file_id NOT IN (SELECT id FROM files WHERE tenant_id IN (SELECT id FROM k_tenant));
UPDATE platform_banners SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM k_user);
DELETE FROM files
 WHERE id NOT IN (SELECT image_file_id FROM catalog_items WHERE image_file_id IS NOT NULL
                  UNION SELECT image_file_id FROM platform_banners WHERE image_file_id IS NOT NULL);

-- 3. Xoá sạch mọi bảng nghiệp vụ còn lại
DO $$
DECLARE list text;
BEGIN
  SELECT string_agg(format('public.%I', tablename), ', ') INTO list
    FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN (SELECT name FROM k_table);
  IF list IS NOT NULL THEN
    EXECUTE 'TRUNCATE TABLE ' || list || ' RESTART IDENTITY';
  END IF;
END $$;

-- 4. Chi nhánh, tài khoản khác, vai trò & cấu hình của tenant bị xoá, tenant bị xoá
DELETE FROM branches;
UPDATE users SET avatar_file_id = NULL WHERE id IN (SELECT id FROM k_user);
DELETE FROM users WHERE id NOT IN (SELECT id FROM k_user);
DELETE FROM roles WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (SELECT id FROM k_tenant);
DELETE FROM ai_provider_configs WHERE tenant_id NOT IN (SELECT id FROM k_tenant);
DELETE FROM sms_configs WHERE tenant_id NOT IN (SELECT id FROM k_tenant);
DELETE FROM zalo_tokens WHERE tenant_id NOT IN (SELECT id FROM k_tenant);
DELETE FROM loyalty_configs WHERE tenant_id NOT IN (SELECT id FROM k_tenant);
DELETE FROM maintenance_rules WHERE tenant_id NOT IN (SELECT id FROM k_tenant);
UPDATE ai_provider_configs SET updated_by = NULL;
UPDATE notification_templates SET updated_by = NULL;
DELETE FROM tenants WHERE id NOT IN (SELECT id FROM k_tenant);

-- Tóm tắt
CREATE TEMP TABLE k_after (name text, n bigint) ON COMMIT DROP;
DO $$
DECLARE t text; c bigint;
BEGIN
  FOR t IN SELECT name FROM k_before LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO c;
    INSERT INTO k_after VALUES (t, c);
  END LOOP;
END $$;
\echo '=== Số dòng mỗi bảng: trước → sau (chỉ liệt kê bảng có thay đổi) ==='
SELECT b.name AS "Bảng", b.n AS "Trước", a.n AS "Sau"
  FROM k_before b JOIN k_after a USING (name)
 WHERE b.n <> a.n ORDER BY b.n - a.n DESC, b.name;
SELECT sum(b.n - a.n) AS "Tổng số dòng bị xoá" FROM k_before b JOIN k_after a USING (name);

INSERT INTO audit_logs (tenant_id, actor_id, action, entity, entity_id, after)
SELECT t.id, (SELECT id FROM k_user), 'data.reset', 'tenant', t.id::text,
       jsonb_build_object('note', 'Xoá toàn bộ dữ liệu bằng deploy/xoa-du-lieu.sh',
                          'deletedRows', (SELECT sum(b.n - a.n) FROM k_before b JOIN k_after a USING (name)))
  FROM tenants t WHERE t.type = 'GARAGE';

\if :commit
COMMIT;
\echo '>>> ĐÃ XOÁ XONG.'
\else
ROLLBACK;
\echo '>>> CHẠY THỬ: chưa xoá gì (đã ROLLBACK).'
\endif
