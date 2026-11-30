#!/usr/bin/env bash
# Cập nhật bản demo lên code mới nhất của một nhánh (mặc định develop).
#   bash deploy/update.sh            # nhánh develop
#   bash deploy/update.sh main       # nhánh main
set -euo pipefail
cd "$(dirname "$0")/.."
BRANCH="${1:-develop}"

echo "==> Lấy code mới nhất nhánh $BRANCH"
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"

echo "==> Sao lưu database trước khi cập nhật"
bash deploy/backup.sh || echo "(Bỏ qua sao lưu: database chưa chạy)"

echo "==> Build và khởi động lại"
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build

echo "==> Dọn image cũ + bộ nhớ đệm build quá 24 giờ (không đụng database / ảnh)"
docker image prune -f >/dev/null
# Mỗi lần --build để lại cache; không dọn sẽ phình hàng chục GB sau vài chục lần cập nhật.
# Giữ cache 24 giờ gần nhất để lần build sau vẫn nhanh.
docker builder prune -af --filter "until=24h" >/dev/null || true

echo "==> Kiểm tra sức khoẻ"
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:4000/api/health >/dev/null; then
    curl -s http://127.0.0.1:4000/api/health; echo
    echo "==> Đồng bộ danh mục quyền + vai trò hệ thống (không đụng tài khoản demo)"
    docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env run --rm -e SEED_DEMO=false api node dist-seed/seed.js
    echo "==> Xong. Phiên bản: $(git log -1 --format='%h %s')"
    exit 0
  fi
  sleep 2
done
echo "!! API chưa sẵn sàng sau 2 phút. Xem log: docker compose -f deploy/docker-compose.prod.yml logs api --tail 100"
exit 1
