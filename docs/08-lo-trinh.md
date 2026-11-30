# 08 · Lộ trình xây dựng

> Đã được chủ đầu tư đồng ý ngày 19/11/2026. Mô hình: **sàn là trung gian hiển thị và kết nối**; tiền của khách trả trực tiếp cho garage; cứu hộ là dịch vụ của garage (xem 07 · mục 7.3).

## 1. Cách làm việc mỗi vòng

```mermaid
flowchart LR
  A["Chốt phạm vi vòng"] --> B["Code trên nhánh feature/*"]
  B --> C["Test tự động<br/>+ bấm thử bằng trình duyệt"]
  C --> D["Pull Request<br/>kèm ảnh chụp màn hình"]
  D --> E{"Chủ đầu tư duyệt"}
  E -->|"Góp ý"| B
  E -->|"Đạt"| F["Gộp vào develop"]
  F --> G["demo tự cập nhật"]
  G -->|"Khi ổn định"| H["Gộp vào main → bản chính thức"]
```

- **Mỗi vòng giao đủ 5 thứ:** migration, API có tài liệu OpenAPI, màn hình, test, dữ liệu mẫu.
- **Nhánh git:** `feature/*` cho việc đang làm · `develop` cho bản demo · `main` cho bản chính thức.
- Đổi nghiệp vụ thì **sửa sơ đồ trong `docs/` trước, code sau**.

## 2. Các giai đoạn

### P0 · Nền móng (4 vòng) ✅
| Vòng | Nội dung | Kết quả |
|---|---|---|
| 0.1 | Monorepo (Next.js, NestJS, PostgreSQL, Redis), Docker Compose, CI trên GitHub, design system theo bản thiết kế pastel | `pnpm dev` chạy được, khung giao diện giống bản thiết kế |
| 0.2 | Đăng nhập SĐT + mật khẩu/OTP, multi-tenant, chi nhánh, vai trò & phân quyền, nhật ký thao tác, upload ảnh | Đăng nhập theo từng vai trò thấy menu khác nhau |
| 0.3 | Triển khai VPS: Docker Compose + Caddy, sao lưu, cập nhật một lệnh | Bản demo chạy trên tên miền thật |
| 0.4 | Tách **Đối tác**: loại tài khoản riêng, 1 tài khoản / đối tác, khung **Cổng đối tác** (A7) | Đối tác đăng nhập chỉ thấy gian hàng, sản phẩm, dịch vụ, yêu cầu của khách |

### P1 · Vận hành garage (5 vòng)
| Vòng | Nội dung |
|---|---|
| 1.1 | Khách hàng, Xe, hồ sơ khách, nhập dữ liệu cũ từ Excel/Google Sheets |
| 1.2 | Lệnh sửa chữa: tiếp nhận, Kanban, chi tiết lệnh, giao việc, máy trạng thái S1 |
| 1.3 | Báo giá, in phiếu, thu tiền tại garage (tiền mặt, VietQR của garage), bảo hành |
| 1.4 | Kho: danh mục, tồn chi nhánh, nhập/xuất/chuyển kho, kiểm kê, nhà cung cấp |
| 1.4c | Nhập danh mục sản phẩm + tồn đầu kỳ từ file Excel kho AppSheet (sheet SẢN PHẨM, BANG_GIA_3CN, LO DATE); **bảng giá theo chi nhánh**: giá Bình Phước (BP, giá chính), giá Bình Dương (BD), giá VAT — chi nhánh chọn bảng giá trong Cài đặt (CN3 Mỹ Phước dùng BD) |
| 1.5 | Lịch hẹn, Lịch gọi, Thu chi & công nợ, Dashboard, App kỹ thuật viên |
| 1.5+ | **Phiếu kiểm tra xe điện tử** (theo mẫu PLG): KTV tick Tốt / Chú ý / Thay thế trên điện thoại, đánh dấu vết xước trên sơ đồ xe, chụp ảnh 4 góc + cà vẹt, độ sâu gai / áp suất lốp; hạng mục "Thay thế" tự thành hạng mục phát sinh để khách duyệt. Gợi ý bảo dưỡng theo cấp & giờ công định mức (R / I / A). |

🎯 **Mốc demo 1:** chạy thử song song với AppSheet tại một chi nhánh.

### P2 · Kết nối chủ xe (3 vòng)
| Vòng | Nội dung |
|---|---|
| 2.1 | App chủ xe (PWA, đường dẫn `/app`): kích hoạt bằng link / QR garage gửi (chưa có OTP SMS), xe của tôi, nhắc hạn đăng kiểm / bảo hiểm, cập nhật km, lịch sử sửa chữa, chi tiết đơn & tiến độ |
| 2.2 | Đặt lịch online (khách chọn xe, chi nhánh, ngày giờ 7:30–17:00; vào lịch garage ở trạng thái Chờ xác nhận, kênh App), theo dõi tiến độ (app tự cập nhật ~15 giây; WebSocket để sau khi cần), duyệt báo giá trên điện thoại (khách tick từng hạng mục; dòng bị từ chối tự bỏ khỏi đơn) |
| 2.3 | Thông tin thanh toán của garage (VietQR phần còn nợ), đánh giá sau khi nhận xe + garage trả lời, nhắc bảo dưỡng trên app, lịch sử thanh toán, **Zalo ZNS** (OTP, xác nhận lịch, báo giá, xe sửa xong, nhắc chăm sóc), **tự đăng ký / quên mật khẩu bằng OTP qua Zalo**. Hoá đơn: garage xử lý nội bộ, không kết nối nhà cung cấp hoá đơn điện tử |

🎯 **Mốc demo 2:** khách thật đặt lịch và duyệt báo giá qua app.

### P3 · Sàn trung gian & đối tác garage (5 vòng)
| Vòng | Nội dung |
|---|---|
| 3.1 ✅ | Đăng ký đối tác công khai (`/dang-ky-doi-tac`, link theo dõi + tải giấy tờ, không cần tài khoản), Sàn duyệt / yêu cầu bổ sung / từ chối, duyệt tạo tenant đối tác + tài khoản (mật khẩu tạm) + hoá đơn phí kỳ đầu; gói đối tác sửa giá được; hoá đơn phí theo kỳ, ghi nhận đã thu, quá hạn; khoá / mở / chấm dứt đối tác; đối tác xem phí & QR chuyển khoản. eKYC, ký số hợp đồng, OTP khi đăng ký: để sau |
| 3.2 ✅ | **Danh mục chuẩn** của sàn (nhóm 2 cấp, SKU sản phẩm có thông số, dịch vụ chuẩn, garage đề xuất thêm mục); **hồ sơ gian hàng** (logo, ảnh bìa, đường dẫn, vị trí bản đồ, giờ mở cửa, chính sách bảo hành / đổi trả / huỷ); **tin đăng** sản phẩm & dịch vụ chọn từ danh mục chuẩn — đối tác nhập tồn tay và chờ sàn duyệt, PLG liên kết hàng trong kho (tồn = tổng tồn các chi nhánh bán, tự báo hết hàng) và lên bán ngay; **Sàn kiểm duyệt tin** (duyệt / từ chối / gỡ). Đổi sản phẩm, mô tả, ảnh thì duyệt lại; đổi giá, tồn thì không |
| 3.3 ✅ | **Web sàn công khai** ở đường dẫn `/cho` (chung tên miền với CRM): trang chủ, tìm garage (lọc tỉnh / nhóm, gần tôi, đánh giá), trang garage (giờ mở cửa, bảng giá dịch vụ, sản phẩm, chính sách, đánh giá), sản phẩm & dịch vụ so giá giữa các garage (còn hàng xếp trước, giá tốt / gần nhất). Liên hệ: gọi, Zalo, chỉ đường; gian hàng PLG có **Đặt lịch** qua app chủ xe (điền sẵn dịch vụ). Trang dựng phía máy chủ, có `sitemap.xml`, `robots.txt` chỉ mở `/cho` |
| 3.4 ✅ | **Yêu cầu đặt hàng / đặt lịch** từ web sàn: khách không cần tài khoản (tên + SĐT, link theo dõi, tự huỷ), chọn số lượng, ngày giờ trong giờ mở cửa, nhập voucher; **giữ tồn** 24 giờ chờ xác nhận (quá hạn tự nhả), còn bán trên sàn = tồn − đang giữ. Đối tác (Cổng đối tác → Đặt hàng & đặt lịch) và PLG (CRM → Yêu cầu từ sàn) gọi khách, **xác nhận + chốt giá**, từ chối (có lý do), **hoàn tất** khi đã thu tiền (tồn nhập tay tự trừ), khách không đến. **Voucher của garage** (% có trần / số tiền, đơn tối thiểu, áp dụng sản phẩm / dịch vụ, số lượt, thời hạn) hiện trên gian hàng và trang so giá. Chống spam: 3 yêu cầu đang chờ / SĐT / garage, 20 yêu cầu / giờ / IP |
| 3.5 ✅ | **Đánh giá sau khi mua qua sàn** (từ link theo dõi yêu cầu đã hoàn tất, gộp sao hiển thị trên `/cho`, garage trả lời hoặc báo cáo đánh giá xấu để sàn ẩn); **phản ánh của khách & xử lý vi phạm** (`PA…`: yêu cầu garage giải trình, kết luận xử lý, chế tài nhắc nhở / gỡ tin / tạm khoá / chấm dứt đối tác `VP…`); **thống kê gian hàng** cho đối tác & PLG (lượt xem trang garage & tin đăng có chống trùng, số yêu cầu, tỉ lệ chốt, doanh thu chốt) |

🎯 **Mốc demo 3:** một garage đối tác thật đăng ký và nhận yêu cầu đầu tiên từ sàn.

### P4 · Dịch vụ mở rộng của garage (4 vòng) ✅
| Vòng | Nội dung |
|---|---|
| 4.1 ✅ | **Cứu hộ SOS** (`M33`, `F5`, `S6`): khách gửi SOS từ web sàn (`/cho/cuu-ho`, link theo dõi, không cần tài khoản) hoặc App chủ xe (`/app/cuu-ho`, nút SOS nổi) kèm GPS, loại sự cố, biển số, ảnh. Tìm garage đang bật cứu hộ & đang trực trong bán kính; quá **3 phút** không garage nào nhận tự chuyển `KHONG_CO_GARAGE` và hiện danh sách hotline cứu hộ gần nhất. Garage nhận ca (báo giá dự kiến + ETA) → điều đội (`DANG_DEN`, cập nhật GPS) → tới hiện trường (`TAI_HIEN_TRUONG`, ảnh hiện trường, chốt giá) → xử lý tại chỗ hoặc kéo về garage (PLG tự tạo lệnh sửa chữa `DH…` tại chi nhánh nhận ca) → hoàn thành khi đã thu tiền trực tiếp; khách đánh giá sau ca cứu hộ. Đối tác xử lý ở *Cổng đối tác → Cứu hộ* (`A7.21`), PLG ở *CRM → Ca cứu hộ* (`A3.43`) + *Đội cứu hộ* (`A5`), Sàn theo dõi ở *Giám sát cứu hộ* (`A6.61`) |
| 4.2 ✅ | **Thuê xe** (`M31`, `F9`, `S8`): đối tác (`A7.22`) và PLG (`A3.60`) đăng đội xe cho thuê (`TX…`: giá ngày, tiền cọc, giới hạn km/ngày & phụ phí vượt km, điều kiện), đối tác gửi sàn kiểm duyệt (`/san/thue-xe`), PLG lên sàn ngay; hiển thị & lọc trống lịch theo ngày trên `/cho/thue-xe` (`A1.08`) và App chủ xe (`/app/thue-xe`, `A2.08`). Khách đặt thuê (khoá chống trùng lịch) → garage xác minh GPLX + CCCD (`DA_XAC_MINH`) → ký hợp đồng + nhận cọc (`DA_KY_COC`) → bàn giao xe (`DANG_THUE`: km, % nhiên liệu, ảnh) → quá giờ trả tự chuyển `QUA_HAN` → nhận trả xe (`DA_TRA_XE`: đối chiếu km, tự gợi ý phí vượt km, ảnh) → quyết toán (`DA_QUYET_TOAN`: hoàn cọc / thu thêm; PLG tự ghi phiếu thu sổ quỹ `PT…`) |
| 4.3 ✅ | **Xe cũ & Kiểm định xe cũ** (`M32`, `F8`, `D5`): chủ xe (`A2.09` `/app/xe-cu`) và garage đối tác / PLG (`A7.23` `/doi-tac/kiem-dinh`, `A3.61` `/xe-cu`) đăng tin bán xe cũ (`XC…`: ảnh xe, ảnh cà vẹt/đăng kiểm riêng tư, giá bán, ODO, thông số); đặt lịch dịch vụ kiểm định tại garage đang bật kiểm định (`KD…`) → garage xác nhận & phân công KTV chấm checklist 6 nhóm kỹ thuật (tính điểm 0–100, xếp loại `DAT_CHUAN | LUU_Y | KHONG_DAT`, cam kết không đâm đụng khung gầm / không thuỷ kích / giấy tờ hợp lệ, ảnh kiểm định; PLG tự ghi phiếu thu sổ quỹ `PT…` `THU_KIEM_DINH` khi thu phí) → tự động gắn báo cáo & huy hiệu Đã kiểm định lên tin. Sàn kiểm duyệt tin (`A6.31` `/san/xe-cu`), tin đăng có hiệu lực 60 ngày (quá hạn tự chuyển `HET_HAN`, gia hạn / đánh dấu `DA_BAN`). Khách tìm & lọc xe trên `/cho/xe-cu` (`A1.07`), lưu tin yêu thích trên App chủ xe, chat hỏi mua & đặt lịch hẹn xem xe với người bán |
| 4.4 ✅ | **Cộng đồng & Quản lý chuỗi KPI** (`M34`, `M30`, `D5`): cộng đồng chủ xe trên web sàn (`/cho/cong-dong` `A1.10`: Blog kinh nghiệm, Sách nói, Playlist hành trình, Hỏi đáp chủ xe & Banner nổi bật) và App chủ xe (`/app/cong-dong` `A2.11`: đăng câu hỏi / bài chia sẻ, bình luận, thả tim hữu ích, chọn câu trả lời giải đáp), Chủ garage PLG chia sẻ bài chuyên gia (`/cong-dong`), Quản trị sàn kiểm duyệt bài & bình luận (`A6.32`) và xuất bản Blog / Sách nói / Playlist / Banner (`A6.62` `/san/cong-dong`). Đồng thời hoàn thiện **Báo cáo & KPI SLA chuỗi chi nhánh PLG** (`M30`, `A3.80` `/bao-cao`: so sánh doanh thu – lợi nhuận gộp – thực thu – tỉ lệ giao đúng hẹn SLA % giữa `CN1`, `CN2`, `CN3`, năng suất KTV, tồn kho, khách quay lại, kênh sàn) và **Dashboard & Báo cáo toàn sàn** (`A6.01`, `A6.80` `/san/bao-cao`) |

### P5 · Marketing & AI (3 vòng) ✅
| Vòng | Nội dung |
|---|---|
| 5.1 ✅ | **Marketing, Phân khúc, Chiến dịch & Điểm thưởng** (`M35`, `D1`, `D5`, `A3.62`, `A6.63`, `A2.07`, `A2.12`, `A2.13`): phân khúc khách hàng động (`PK…`: theo hạng thẻ, nguồn khách, chi nhánh, số ngày chưa quay lại, tổng chi tiêu, xe sắp hết đăng kiểm/bảo hiểm; xem trước tách rõ tổng khách khớp và khách đã đồng ý nhận tin `marketing_consent`); chiến dịch chăm sóc & khuyến mại (`CD…` trên CRM `/marketing` và mẫu tin / chiến dịch toàn sàn `/san/thong-bao` `A6.63`: cá nhân hoá biến mẫu, gắn voucher, **chỉ gửi cho khách đã đồng ý nhận tin** theo Nghị định 13/2023 và ghi nhận lý do bỏ qua khách chưa đồng ý); chương trình **tích điểm & hạng thành viên** (`loyalty_configs`, `loyalty_transactions`: tự động tích điểm & nâng hạng `BAC / VANG / KIM_CUONG` khi giao xe `DA_GIAO`, đổi/điều chỉnh điểm tại quầy); trên App chủ xe: hộp thư thông báo (`/app/thong-bao` `A2.12`), xem điểm thưởng & voucher (`A2.07`), bật/tắt đồng ý nhận tin (`consents` đồng bộ với `customers.marketing_consent`) và xuất dữ liệu cá nhân JSON (`A2.13`) |
| 5.2 ✅ | **Trợ lý AI nội bộ Garage** (`M36`, `D5`, `A3.63` `/tro-ly-ai` & nhúng tại `A3.12` `/don-hang/[id]`, `A3.32` `/xe/[id]`): lớp lọc **che thông tin cá nhân bắt buộc** (`redactPiiForAi`: ẩn SĐT, email, CCCD/MST, họ tên & địa chỉ khách trước khi tổng hợp ngữ cảnh gửi AI, lưu đối chứng `sanitized_context`); **tóm tắt lịch sử & sức khoẻ xe** (từ các lệnh sửa chữa, lịch sử km, cảnh báo phiếu kiểm tra điện tử, hạn đăng kiểm/bảo hiểm); **chẩn đoán triệu chứng & gợi ý báo giá** đối chiếu trực tiếp danh mục phụ tùng, bảng giá chi nhánh (`BP`/`BD`), tồn kho khả dụng & kho tri thức kỹ thuật (`ai_documents`); **hỏi đáp kỹ thuật xưởng** có trích dẫn tài liệu; tuân thủ nghiêm ngặt nguyên tắc **AI chỉ đề xuất (`DE_XUAT`), nhân viên có quyền `ro.manage` tick duyệt mới ghi vào lệnh sửa chữa (`DA_AP_DUNG`)** |
| 5.3 ✅ | **Chatbot AI đặt lịch & Tư vấn chủ xe** (`M36`, `D5`, `A1` `/cho/tro-ly-ai` + nút nổi trên `/cho/*`, `A2` `/app/tro-ly-ai` + lối tắt từ `/app` & `/app/dat-lich`): hỏi đáp lịch bảo dưỡng định kỳ theo dòng xe & số km (`5.000 / 10.000 / 20.000 / 40.000 / 80.000 km`) đối chiếu cẩm nang công khai của sàn (`ai_documents` với `tenant_id = null`, cô lập hoàn toàn tài liệu nội bộ garage), tự động che sạch PII trước khi gửi AI (`redactPiiForAi`); tra cứu & so sánh giá dịch vụ / sản phẩm đang bán (`DANG_BAN`) kèm tồn khả dụng từ các gian hàng hợp lệ trên sàn; tự động đề xuất các khung giờ hẹn hợp lệ (`chatbot_booking_proposals` trạng thái `DE_XUAT`, tránh giờ nghỉ & trùng lịch xe ±3h) — **tuyệt đối chỉ khi chủ xe / khách bấm Xác nhận mới tạo lịch hẹn thật** (`LH…` qua `OwnerBookingService` trên App chủ xe hoặc `YC…` giữ tồn 24h qua `RequestsService` trên Web sàn) |

| Chuyển dữ liệu ✅ | **Chuẩn bị nhập AppSheet** (`D3`, `M` kho, đơn hàng, báo cáo): quản lý hàng theo **lô** (bật trên sản phẩm; nhập hàng ghi số lô; xuất bán / chuyển kho lấy lô nhập trước – FIFO; chi tiết sản phẩm hiện các lô còn hàng); **giá vốn theo dòng** chốt khi giao xe → báo cáo lãi gộp đúng giá lô; **KTV theo từng hạng mục** (chọn trên bảng hạng mục, báo cáo năng suất có doanh thu theo dòng); **công nợ đầu kỳ âm** = khách trả trước |
| Nhập AppSheet ✅ | **Nhập toàn bộ file AppSheet (.xlsx)** (`/khach-hang/nhap/toan-bo`): xem trước số liệu & vấn đề → nhập chạy nền 9 bước (NCC, khách, xe, sản phẩm, tồn & lô, đơn hàng, thu chi, lịch hẹn, cuộc gọi) có tiến độ, chạy tiếp được khi bị ngắt, nhập lại không tạo trùng (`legacy_refs`); công nợ khách / NCC theo số còn lại trên AppSheet, thu chi cũ dùng khoản mục riêng không trừ nợ lần nữa |
| Chăm sóc xe ✅ | **Tách riêng 3 mảng nhắc** (nhóm menu *Chăm sóc xe*): **Hồ sơ xe & Nhắc hạn** (`/han-giay-to`: mọi xe kèm hạn đăng kiểm / bảo hiểm / phù hiệu, còn / quá bao nhiêu ngày, lọc theo loại & tình trạng, sửa hạn và số ngày nhắc trước riêng từng xe, số ngày mặc định của garage); **Nhắc bảo dưỡng** (`/nhac-bao-duong`: hạng mục lốp / dầu / ắc quy… trên mọi xe, ngày & km lúc thay, km đã chạy, hạn kế tiếp theo km hoặc thời gian); **Sê-ri lốp, ắc quy, pin** (`/seri-bao-hanh`); **Lịch gọi** tách tab Hạn giấy tờ / Bảo dưỡng / Hỏi thăm & khác |
**Tổng cộng khoảng 22 vòng.** Sau P1 (khoảng 7 vòng), garage đã dùng được hằng ngày.

## 3. Hạ tầng theo thời gian

| Thời điểm | Việc |
|---|---|
| Trong P0 | Code và test trên môi trường cloud. Repo GitHub private |
| Cuối P0 | Mua VPS (4 vCPU / 8 GB, Ubuntu 24.04) + tên miền; cài Coolify → `demo.` tự cập nhật từ `develop` |
| Trước mốc demo 1 | Sao lưu tự động, giám sát lỗi, tên miền chính `crm.` |
| Trước P2 | Đăng ký Zalo OA, nhà cung cấp hoá đơn điện tử |
| Trước P3 | Đăng ký website TMĐT với Bộ Công Thương, chốt bảng giá gói đối tác |

## 4. Chủ đầu tư chuẩn bị

1. **Ngay:** file dữ liệu mẫu xuất từ AppSheet (khách, xe, sản phẩm, vài lệnh sửa chữa).
2. **Trước vòng 1.3:** mẫu phiếu tiếp nhận, báo giá, hoá đơn đang dùng.
3. **Suốt quá trình:** một người duyệt từng vòng, phản hồi trong 2–3 ngày.
