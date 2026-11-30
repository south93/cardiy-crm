# 09 · Triển khai lên VPS (Docker Compose + Caddy)

Mô hình: **một tên miền**, hoặc tách **tên miền chính** (sàn cho khách) + **crm.\<tên miền\>** (quản trị) — xem mục "Tên miền riêng: sàn + crm" cuối trang. Caddy trên VPS tự cấp HTTPS và chia đường dẫn: `/api/*` vào API (cổng 4000), còn lại vào web (cổng 3000). PostgreSQL, Redis chạy trong Docker, **không mở ra Internet**.

```
Internet ──HTTPS──▶ Caddy (VPS) ──┬── /api/* ──▶ 127.0.0.1:4000  API (Docker)
                                   └── còn lại ─▶ 127.0.0.1:3000  Web (Docker)
                                                   PostgreSQL, Redis: mạng nội bộ Docker
```

Yêu cầu: Ubuntu 22.04/24.04, đã cài Docker (kèm `docker compose`) và Caddy. Mọi lệnh chạy bằng `root` (hoặc thêm `sudo`).

---

## Bước 0 · Tên miền

- **Có tên miền:** tạo bản ghi **A** `demo` → IP VPS (VD `demo.tencongty.vn`). Chờ vài phút, kiểm tra: `ping demo.tencongty.vn` ra đúng IP.
- **Chưa có tên miền:** dùng tạm `<IP-nối-bằng-gạch>.sslip.io`, VD IP `203.0.113.10` → `203-0-113-10.sslip.io`. Không cần cấu hình gì thêm.

## Bước 1 · Tường lửa

```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable && ufw status
```

## Bước 2 · Lấy mã nguồn

Repo đang **public**:

```bash
git clone https://github.com/south93/cardiy-crm.git /opt/cardiy && cd /opt/cardiy && git checkout develop
```

Nếu đã chuyển repo sang **private**, tạo khoá chỉ-đọc cho VPS:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/cardiy_deploy -N "" && cat ~/.ssh/cardiy_deploy.pub
```

Dán nội dung vừa in vào GitHub → repo → Settings → Deploy keys → Add deploy key (không tick "Allow write access"), rồi:

```bash
GIT_SSH_COMMAND="ssh -i ~/.ssh/cardiy_deploy" git clone git@github.com:south93/cardiy-crm.git /opt/cardiy && cd /opt/cardiy && git config core.sshCommand "ssh -i ~/.ssh/cardiy_deploy" && git checkout develop
```

## Bước 3 · Cấu hình

Thay `demo.tencongty.vn` bằng tên miền của bạn ở lệnh dưới (một lệnh, tự sinh mật khẩu ngẫu nhiên):

```bash
cd /opt/cardiy && cp deploy/.env.example deploy/.env && sed -i "s|^DOMAIN=.*|DOMAIN=demo.tencongty.vn|; s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|; s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 48)|" deploy/.env && chmod 600 deploy/.env && cat deploy/.env
```

## Bước 4 · Build và chạy

Lần đầu mất khoảng 5–10 phút:

```bash
cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build
```

Kiểm tra (chờ API khởi động khoảng 20 giây):

```bash
curl -s http://127.0.0.1:4000/api/health
```

Kết quả đúng: `{"status":"ok", ... "database":"up","redis":"up"}`.

## Bước 5 · Tạo tài khoản demo

Chỉ cho **bản demo**. Mật khẩu chung `Cardiy2026`:

```bash
cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env run --rm api node dist-seed/seed.js
```

## Bước 6 · Caddy (HTTPS)

Tự lấy tên miền từ `deploy/.env`:

```bash
D=$(grep ^DOMAIN= /opt/cardiy/deploy/.env | cut -d= -f2) && sed "s|demo.tencongty.vn|$D|" /opt/cardiy/deploy/Caddyfile > /etc/caddy/Caddyfile && mkdir -p /var/log/caddy && chown caddy:caddy /var/log/caddy && caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

Nếu VPS đã có website khác trong Caddy, **không chép đè**: dán khối `demo.tencongty.vn { … }` trong `deploy/Caddyfile` vào cuối file `/etc/caddy/Caddyfile` hiện có.

Mở `https://<tên-miền>` → đăng nhập `0900000001` / `Cardiy2026`.

## Bước 7 · Sao lưu tự động mỗi đêm

Lưu database và file tải lên vào `/opt/cardiy-backups`, giữ 14 ngày:

```bash
(crontab -l 2>/dev/null; echo "30 2 * * * cd /opt/cardiy && bash deploy/backup.sh >> /var/log/cardiy-backup.log 2>&1") | crontab - && bash /opt/cardiy/deploy/backup.sh
```

Nên chép thêm thư mục sao lưu ra ngoài VPS (Google Drive, máy tính) định kỳ. VPS hỏng thì bản sao lưu trên chính nó cũng mất.

## Cập nhật phiên bản mới

Mỗi khi một vòng được gộp vào `develop` (tự sao lưu trước khi cập nhật):

```bash
cd /opt/cardiy && bash deploy/update.sh
```

## Bật gửi tin Zalo (ZNS)

Dùng cho: mã OTP đăng ký / quên mật khẩu app chủ xe, báo lịch hẹn đã xác nhận, báo giá chờ duyệt, xe sửa xong, nhắc bảo dưỡng / đăng kiểm.

1. **OA đã xác thực** và **bật dịch vụ ZNS**, nạp tiền vào tài khoản ZNS (mỗi tin có phí).
2. Vào <https://developers.zalo.me> → tạo / mở **ứng dụng** liên kết với OA → lấy **App ID** và **Khoá bí mật (Secret key)**. Đăng nhập CRM bằng tài khoản Chủ garage → **Cài đặt → Zalo → Ứng dụng Zalo** → nhập App ID + Secret key → **Lưu ứng dụng** (secret được mã hoá, không hiển thị lại).
   *Cách khác:* điền `ZALO_APP_ID`, `ZALO_APP_SECRET` vào `deploy/.env` rồi chạy `bash deploy/update.sh` (giá trị nhập trên CRM được ưu tiên).
3. Lấy **Refresh token** của OA (developers.zalo.me → *Công cụ → API Explorer*, loại **OA Access Token**, chọn OA, cấp quyền gửi tin). Ở **Cài đặt → Zalo → Kết nối Zalo OA** → dán Refresh token → **Kết nối**. Hệ thống tự làm mới token (token mới được lưu mã hoá); nếu báo lỗi token, lấy refresh token mới và kết nối lại.
4. Tạo **mẫu ZNS** trong trang quản trị ZNS và chờ Zalo duyệt. Với mỗi mẫu đã duyệt: ở **Cài đặt → Zalo**, bật sự kiện, nhập **mã mẫu (template ID)** và ghép **tên tham số** của mẫu với dữ liệu CRM (tên khách, biển số, mã đơn, giờ hẹn, mã OTP…).
5. Để chế độ **Thử nghiệm** (chỉ gửi tới SĐT quản trị OA, không mất phí) → bấm **Gửi thử** từng mẫu. Ổn thì chuyển **Chính thức** và bật **Bật gửi tin Zalo**.

Mọi tin gửi / lỗi xem ở **Cài đặt → Zalo → Tin đã gửi gần đây**.

## Lệnh hay dùng

| Việc | Lệnh |
|---|---|
| Xem trạng thái | `cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml ps` |
| Xem log API | `cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml logs api --tail 100 -f` |
| Xem log web | `cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml logs garage --tail 100 -f` |
| Khởi động lại | `cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml restart` |
| Khôi phục database từ bản sao lưu | `cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml exec -T postgres pg_restore -U cardiy -d cardiy --clean --if-exists < /opt/cardiy-backups/db-<ngày>.dump` |

## Bảo mật VPS (nên làm)

- **Không** chạy `do-release-upgrade` lúc này. Ubuntu đang dùng vẫn được hỗ trợ; nâng cấp lên bản mới để sau, khi đã có sao lưu.
- Cập nhật bảo mật hệ điều hành: `apt update && apt upgrade -y`
- Đăng nhập SSH bằng khoá thay cho mật khẩu, rồi tắt đăng nhập bằng mật khẩu (`PasswordAuthentication no` trong `/etc/ssh/sshd_config`). **Chỉ tắt sau khi đã thử đăng nhập bằng khoá thành công**, nếu không sẽ tự khoá mình ngoài VPS.
- Bản chính thức: trong `deploy/.env` đặt `AUTH_ENFORCE_2FA=true`, **không** chạy lệnh tạo tài khoản demo, và đổi `SEED_DEMO=false`.

## Web sàn công khai (vòng 3.3)

- Địa chỉ: `https://<DOMAIN>/cho` (chung tên miền, không cần sửa Caddyfile). Trang quản trị, app chủ xe không bị lập chỉ mục (`robots.txt` chỉ mở `/cho` và `/dang-ky-doi-tac`); `sitemap.xml` liệt kê gian hàng và sản phẩm đang bán.
- Web dựng trang sàn phía máy chủ, gọi API qua mạng nội bộ docker (`API_INTERNAL_URL=http://api:4000`, đã có trong `docker-compose.prod.yml`).
- Gian hàng hiện trên sàn khi: đối tác đang hoạt động (đã nộp phí kỳ đầu) hoặc garage PLG, đã lưu hồ sơ gian hàng, có ít nhất 1 tin đang bán.
- Muốn đưa lên Google: vào Google Search Console, thêm tên miền, gửi `https://<DOMAIN>/sitemap.xml`.

## Trợ lý AI & chatbot (vòng 5.2, 5.3)

- Mặc định `AI_PROVIDER=heuristic`: chạy bằng quy tắc nội bộ, không tốn phí.
- Bật mô hình AI ngoài: trong `deploy/.env` đặt `AI_PROVIDER=http`, `AI_API_KEY=<khoá>`, tuỳ chọn `AI_MODEL`, `AI_API_URL` (API tương thích OpenAI Chat Completions), rồi chạy `bash deploy/update.sh`.
- Giới hạn chi phí: `AI_MAX_TOKENS` (độ dài tối đa mỗi câu trả lời, mặc định 600) và `AI_DAILY_LIMIT` (tổng số lần gọi AI mỗi ngày cho cả chatbot và trợ lý, mặc định 2000). Vượt trần, hệ thống tự dùng quy tắc nội bộ tới hết ngày (giờ VN), khách không thấy lỗi. Chatbot công khai còn giới hạn 40 tin / giờ / IP.

## Lưu file trên Cloudflare R2

- `FILE_STORAGE=s3` + `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`.
- Lấy khoá: Cloudflare → R2 → **Manage R2 API Tokens** → Create API token, quyền **Object Read & Write** cho bucket. Trang kết quả hiện 3 giá trị: dùng **Access Key ID** (32 ký tự) cho `S3_ACCESS_KEY`, **Secret Access Key** (64 ký tự) cho `S3_SECRET_KEY`; **không** dùng "Token value". Secret chỉ hiện một lần: mất thì tạo token mới. Sửa `.env` xong chạy `bash deploy/update.sh` (hoặc `docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d api`).
- Tải ảnh báo "S3_SECRET_KEY không khớp với S3_ACCESS_KEY": thông báo ghi độ dài khoá máy chủ đang dùng; khác 32 / 64 là dán nhầm giá trị.
- `S3_PUBLIC_URL` (Custom Domain của bucket) chỉ dùng cho **ảnh hiển thị công khai**: ảnh gian hàng, tin đăng, danh mục, bài cộng đồng, ảnh xe cho thuê / xe cũ và ảnh báo cáo kiểm định. **Giấy tờ cá nhân** (CCCD, GPLX, hồ sơ đối tác, giấy tờ xe cũ, ảnh bàn giao xe thuê, ảnh cứu hộ, ảnh đơn hàng, avatar) luôn dùng link có chữ ký, hết hạn sau 1 giờ.
- Link có chữ ký trỏ về **API của CRM** (`PUBLIC_API_URL/api/files/raw/…`), API đọc file từ R2 rồi trả về: trình duyệt không gọi thẳng `*.r2.cloudflarestorage.com` (không cần cấu hình CORS cho bucket). Vì vậy `PUBLIC_API_URL` trong `.env` phải đúng tên miền đang dùng (VD `https://crm.tencongty.vn`).
- Ảnh không hiện (ô ảnh hỏng): mở ảnh trong tab mới xem thông báo, và xem log: `docker compose -f deploy/docker-compose.prod.yml logs api | grep "Không đọc được file"` (thường do sai `S3_BUCKET`, khoá R2 không có quyền đọc, hoặc ảnh tải lên khi còn cấu hình cũ).
- Lưu ý: khi bucket có Custom Domain công khai, ai biết đúng đường dẫn vẫn mở được file qua domain đó. Đường dẫn chứa mã ngẫu nhiên (UUID) nên không đoán được và R2 không cho liệt kê file; hệ thống không bao giờ đưa link CDN của giấy tờ cá nhân ra ngoài. Muốn chặn tuyệt đối, dùng bucket riêng không gắn Custom Domain (để trống `S3_PUBLIC_URL`).

## Nhắc lịch tự động (App / Zalo / SMS)

- Chạy mỗi 15 phút sau giờ gửi đã cài. Mỗi lượt gửi tối đa 200 khách mới, ưu tiên mốc đến hạn sớm nhất; các lượt sau gửi tiếp cho khách còn lại.
- Chỉ tự động nhắc mốc đến hạn trong **30 ngày gần nhất**; mốc quá hạn lâu hơn vẫn nằm trong Lịch gọi để nhân viên gọi tay.
- Tin gửi lỗi (Zalo / SMS) được gửi lại tối đa 3 lần, mỗi lần cách nhau ít nhất 4 giờ.

## Chuyển toàn bộ dữ liệu AppSheet sang CRM

Làm **một lần**, sau khi cập nhật bản mới (`bash deploy/update.sh`) và đã có đủ chi nhánh CN1, CN2, CN3 trên CRM.

1. Trên Google Sheets của AppSheet: **Tệp → Tải xuống → Microsoft Excel (.xlsx)** (cả file).
2. Đăng nhập CRM bằng tài khoản chủ garage → **Khách hàng → Nhập dữ liệu → Nhập toàn bộ file .xlsx**.
3. Chọn file → xem trước số liệu và danh sách vấn đề (tải được file Excel) → **Xác nhận nhập toàn bộ**.
4. Màn hình hiện tiến độ 9 bước (khoảng 1–2 phút với ~11.000 đơn). Đóng trình duyệt vẫn chạy tiếp; mở lại trang để xem.

Nhập gì / không nhập gì:

- Nhập: nhà cung cấp (công nợ = `con_phai_tra`), khách hàng (công nợ = `phai_thu_kh`, âm = trả trước; trùng SĐT thì gộp và cộng dồn công nợ), xe, sản phẩm & nhóm hàng, tồn kho đầu kỳ (phiếu kiểm kê `PK` mỗi chi nhánh) và **lô** còn hàng (`LO_DATE`), toàn bộ **đơn hàng** (đã giao, đã thu đủ, giữ KTV và giá vốn từng dòng), **phiếu thu chi** (khoản mục "… (dữ liệu cũ)" cho thu bán hàng, thu công nợ, trả NCC), lịch hẹn từ hôm nay trở đi, cuộc gọi chăm sóc còn mở (việc "Khác", **không** tự nhắn tin cho khách).
- Không nhập: sheet `USER` (tài khoản, mật khẩu: tạo nhân viên mới trên CRM), các sheet báo cáo / lọc / tạo đơn.
- Chi nhánh CN5 gộp vào CN1; CN6–CN11 bỏ qua. Đơn không xác định được khách (khách lẻ) gom vào "Khách lẻ CNx (dữ liệu cũ)".
- Đơn cũ **không** trừ kho, không tích điểm, không tạo nhắc bảo dưỡng.

Nếu lỗi giữa chừng (VD máy chủ khởi động lại): mở lại trang, bấm **Nhập tiếp các bước còn lại**. Mỗi bước ghi trọn hoặc không ghi gì; nhập lại cùng file không tạo trùng. Khi đọc file, API dùng thêm khoảng 1 GB RAM trong 1–2 phút: VPS nên có từ 2 GB RAM trở lên.

## Tên miền riêng: sàn + crm (VD philonggroup.com)

| Địa chỉ | Dành cho |
|---|---|
| `https://philonggroup.com` | Trang chủ = **web sàn** (tìm garage, sản phẩm, dịch vụ, đặt lịch, xe cũ, thuê xe, cứu hộ, cộng đồng). Các trang sàn giữ đường dẫn `/cho/...` |
| `https://philonggroup.com/app` | **App chủ xe**: `/app/dang-nhap`, `/app/dat-lich`, link mời / QR kích hoạt |
| `https://philonggroup.com/dang-ky-doi-tac` | Garage đối tác đăng ký lên sàn |
| `https://crm.philonggroup.com` | **CRM** garage, **cổng đối tác**, **quản trị sàn**: đăng nhập tại `crm.philonggroup.com/dang-nhap` |
| `https://www.philonggroup.com` | Tự chuyển về `philonggroup.com` |

Mở nhầm chỗ cũng không sao: `philonggroup.com/dang-nhap` tự chuyển sang `crm.philonggroup.com/dang-nhap`; `crm.philonggroup.com/cho/...` hay `/app/...` tự chuyển về tên miền chính. Hai tên miền giữ phiên đăng nhập riêng (đăng nhập CRM không lẫn với tài khoản chủ xe).

Các bước (làm một lần):

1. **DNS** (nơi mua tên miền): 3 bản ghi **A** trỏ về IP VPS: `@` (philonggroup.com), `www`, `crm`. Nếu dùng Cloudflare: để **DNS only** (mây xám) để Caddy tự xin chứng chỉ HTTPS. Kiểm tra: `dig +short crm.philonggroup.com` ra đúng IP VPS.
2. **deploy/.env**:
   ```bash
   cd /opt/cardiy && sed -i 's|^DOMAIN=.*|DOMAIN=philonggroup.com|' deploy/.env && (grep -q '^CRM_DOMAIN=' deploy/.env && sed -i 's|^CRM_DOMAIN=.*|CRM_DOMAIN=crm.philonggroup.com|' deploy/.env || echo 'CRM_DOMAIN=crm.philonggroup.com' >> deploy/.env) && grep DOMAIN deploy/.env
   ```
3. **Caddy** (file mẫu đã ghi sẵn philonggroup.com):
   ```bash
   sudo cp /opt/cardiy/deploy/Caddyfile /etc/caddy/Caddyfile && sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
   ```
4. **Build lại** (bắt buộc: tên miền được gắn vào web lúc build): `bash deploy/update.sh`
5. Kiểm tra: mở `https://philonggroup.com` (thấy trang sàn), `https://crm.philonggroup.com` (thấy đăng nhập CRM), `https://philonggroup.com/app/dang-nhap`.
6. Trang chủ vẫn ra đăng nhập CRM? Chạy `bash deploy/kiem-tra-ten-mien.sh`: script kiểm tra từng bước (code, `.env`, biến trong container web, Caddy, DNS) và chỉ cách sửa mục chưa đạt.

Sau khi đổi:

- Mọi người **đăng nhập lại** (phiên cũ gắn với tên miền cũ). Nhân viên lưu dấu trang `https://crm.philonggroup.com`.
- Link ảnh, link mời khách dùng app (QR) tự dùng tên miền mới. Link / QR mời đã gửi trước đó theo tên miền cũ không còn dùng được: tạo link mời mới.
- Đã cài app chủ xe / CRM lên màn hình điện thoại (PWA) theo tên miền cũ: xoá và cài lại theo tên miền mới.
- Zalo OA / ZNS: nếu mẫu tin có link, cập nhật tên miền mới trong trang quản lý Zalo; thêm tên miền mới vào danh sách tên miền được phép của ứng dụng Zalo nếu có dùng.
- Tên miền cũ (nếu muốn giữ để chuyển hướng): thêm vào Caddyfile khối `tenmiencu.vn { redir https://philonggroup.com{uri} permanent }`.

## File xác minh tên miền (Zalo, Google, Facebook…)

Cách nhanh nhất là chọn xác minh bằng **bản ghi DNS TXT** (thêm ở nơi quản lý DNS, không đụng máy chủ). Nếu bắt buộc tải file HTML:

1. Tạo thư mục một lần: `sudo mkdir -p /var/www/xac-minh && sudo chmod 755 /var/www/xac-minh`
2. Tải file (VD `zalo_verifierXXXX.html`) vào `/var/www/xac-minh/` (FileZilla / `scp`). Đổi quyền đọc: `sudo chmod 644 /var/www/xac-minh/*`
3. Caddyfile đã có khối phục vụ thư mục này (từ bản này trở đi): `sudo cp /opt/cardiy/deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy`
4. Kiểm tra: `curl -I https://philonggroup.com/zalo_verifierXXXX.html` ra `200`, rồi bấm Xác thực.

