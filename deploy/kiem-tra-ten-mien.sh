#!/usr/bin/env bash
# Kiểm tra cấu hình tên miền (sàn + crm) trên VPS. Chạy: bash deploy/kiem-tra-ten-mien.sh
# In ra từng bước ĐẠT / CHƯA ĐẠT kèm cách sửa. Không thay đổi gì trên máy.
set -uo pipefail
cd "$(dirname "$0")/.."
ok() { echo "  [ĐẠT] $*"; }
bad() { echo "  [CHƯA ĐẠT] $*"; FAIL=1; }
FAIL=0
COMPOSE=(docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env)

echo "1. Phiên bản code"
echo "  $(git log -1 --format='%h %s')"
if grep -q "routeHost" apps/garage/src/middleware.ts 2>/dev/null; then ok "code đã có phần chia tên miền"; else bad "code cũ: chạy  bash deploy/update.sh"; fi

echo "2. deploy/.env"
DOMAIN=$(grep -E '^DOMAIN=' deploy/.env | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
CRM_DOMAIN=$(grep -E '^CRM_DOMAIN=' deploy/.env | tail -1 | cut -d= -f2- | tr -d '"'"'"' \r')
echo "  DOMAIN=$DOMAIN"
echo "  CRM_DOMAIN=$CRM_DOMAIN"
[[ -n "$DOMAIN" && "$DOMAIN" != *"://"* && "$DOMAIN" != */ ]] && ok "DOMAIN đúng dạng (không có https://, không có / cuối)" || bad "DOMAIN phải là tên miền trơn, VD: DOMAIN=philonggroup.com"
[[ -n "$CRM_DOMAIN" ]] && ok "đã có CRM_DOMAIN" || bad "thiếu CRM_DOMAIN: thêm dòng  CRM_DOMAIN=crm.$DOMAIN  vào deploy/.env rồi chạy  bash deploy/update.sh"

echo "3. Container web (garage) đang chạy với biến"
ENVS=$("${COMPOSE[@]}" exec -T garage env 2>/dev/null | grep -E '^(MARKET_HOST|CRM_HOST)=' || true)
echo "${ENVS:-  (không đọc được: container garage chưa chạy?)}" | sed 's/^/  /'
echo "$ENVS" | grep -q "^CRM_HOST=.\+" && ok "web đã nhận CRM_HOST" || bad "web chưa nhận CRM_HOST: chạy  bash deploy/update.sh  (build lại sau khi sửa .env)"

echo "4. Gọi thẳng web (bỏ qua Caddy)"
R1=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "Host: $DOMAIN" http://127.0.0.1:3000/dang-nhap)
echo "  $DOMAIN/dang-nhap → $R1"
[[ "$R1" == 308* ]] && ok "tên miền chính chuyển phần đăng nhập sang CRM" || bad "web chưa chia tên miền (xem bước 2, 3)"

echo "5. Qua Caddy (HTTPS thật)"
grep -q "$DOMAIN" /etc/caddy/Caddyfile 2>/dev/null && ok "/etc/caddy/Caddyfile có $DOMAIN" || bad "/etc/caddy/Caddyfile chưa có $DOMAIN: sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy"
[[ -n "$CRM_DOMAIN" ]] && (grep -q "$CRM_DOMAIN" /etc/caddy/Caddyfile 2>/dev/null && ok "/etc/caddy/Caddyfile có $CRM_DOMAIN" || bad "/etc/caddy/Caddyfile chưa có $CRM_DOMAIN")
for u in "https://$DOMAIN/" "https://$DOMAIN/dang-nhap" ${CRM_DOMAIN:+"https://$CRM_DOMAIN/dang-nhap"}; do
  echo "  $u → $(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 "$u")"
done

echo "6. DNS"
for h in "$DOMAIN" "www.$DOMAIN" ${CRM_DOMAIN:+"$CRM_DOMAIN"}; do
  echo "  $h → $(getent hosts "$h" | awk '{print $1}' | head -1)"
done

echo
[[ $FAIL == 0 ]] && echo "==> Cấu hình đúng. Trình duyệt vẫn thấy trang cũ: mở tab ẩn danh hoặc xoá bộ nhớ đệm." || echo "==> Còn mục CHƯA ĐẠT: sửa theo hướng dẫn ở trên rồi chạy lại script này."
