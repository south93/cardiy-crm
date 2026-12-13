#!/usr/bin/env bash
# Xoá toàn bộ dữ liệu, chỉ giữ tài khoản chủ garage → nhập lại từ đầu như garage mới thành lập.
#
#   cd /opt/cardiy && bash deploy/xoa-du-lieu.sh <SĐT chủ garage>
#
# Các bước: (1) chạy thử, in ra những gì sẽ bị xoá, không đổi gì;
#           (2) hỏi xác nhận (gõ đúng XOA HET);
#           (3) sao lưu database + file (deploy/backup.sh);
#           (4) xoá thật, xoá cache Redis, khởi động lại API.
# Khôi phục nếu cần: xem docs/10-khoi-tao-lai-du-lieu.md, mục "Lỡ tay — khôi phục".
set -euo pipefail
cd "$(dirname "$0")/.."

PHONE="${1:-}"
if [[ ! "$PHONE" =~ ^0[0-9]{9,10}$ ]]; then
  echo "Cách dùng: bash deploy/xoa-du-lieu.sh <SĐT tài khoản chủ garage>   (VD: 0912345678)" >&2
  exit 1
fi

COMPOSE=(docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env)
run_sql() {
  "${COMPOSE[@]}" exec -T postgres psql -U cardiy -d cardiy -X -q -v ON_ERROR_STOP=1 -v phone="$PHONE" -v commit="$1" < deploy/xoa-du-lieu.sql
}

echo "== Bước 1/4: CHẠY THỬ (chưa xoá gì) =="
run_sql 0

echo
echo "!!! Toàn bộ dữ liệu ở trên sẽ bị XOÁ VĨNH VIỄN (có bản sao lưu ở bước 3)."
read -r -p "Gõ đúng XOA HET để tiếp tục, phím khác để huỷ: " ok
if [[ "$ok" != "XOA HET" ]]; then
  echo "Đã huỷ, không xoá gì."
  exit 1
fi

echo "== Bước 2/4: sao lưu =="
bash deploy/backup.sh

echo "== Bước 3/4: XOÁ =="
run_sql 1

echo "== Bước 4/4: xoá cache, khởi động lại API =="
"${COMPOSE[@]}" exec -T redis redis-cli FLUSHALL >/dev/null
"${COMPOSE[@]}" restart api

echo
echo "Xong. Đăng nhập lại bằng tài khoản $PHONE và làm theo docs/10-khoi-tao-lai-du-lieu.md"
