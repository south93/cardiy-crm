# Khởi tạo lại dữ liệu: xoá sạch rồi nhập lại như garage mới thành lập

Dùng khi dữ liệu đã nhập bị chắp vá, sai logic và cần làm lại từ đầu.

## 1. Xoá dữ liệu

Trên VPS:

```bash
cd /opt/cardiy && bash deploy/update.sh
```

```bash
cd /opt/cardiy && bash deploy/xoa-du-lieu.sh <SĐT tài khoản chủ garage>
```

Script chạy theo thứ tự:

1. **Chạy thử.** In ra tài khoản và garage được giữ, các tenant bị xoá, số dòng từng bảng trước → sau. Bước này chưa xoá gì.
2. **Hỏi xác nhận.** Phải gõ đúng `XOA HET`, gõ khác là huỷ.
3. **Sao lưu** database và file tải lên vào `/opt/cardiy-backups` (bằng `deploy/backup.sh`).
4. **Xoá thật**, xoá cache Redis, khởi động lại API.

Nếu SĐT không phải tài khoản chủ garage (vai trò CG toàn hệ thống), script dừng ngay, không xoá gì.

| Giữ lại | Bị xoá |
|---|---|
| Tài khoản chủ garage: mật khẩu và 2FA như cũ; vai trò Super Admin của sàn nếu có | Toàn bộ tài khoản nhân viên khác, mọi phiên đăng nhập |
| Garage: tên, mẫu in & thanh toán, mốc chăm sóc, cài đặt Zalo | **Chi nhánh** |
| Cấu hình Trợ lý AI, SMS Brandname, Zalo, tích điểm, luật nhắc bảo dưỡng | Khách hàng, xe, hồ sơ xuất hoá đơn, nhắc hạn, nhắc bảo dưỡng |
| Vai trò hệ thống và vai trò tự tạo | Đơn hàng, thanh toán, báo giá, phiếu kiểm tra, ảnh |
| Danh mục chuẩn và banner của sàn, gói phí | Sản phẩm, nhóm hàng, bảng giá, tồn kho, lô, sê-ri, phiếu nhập/xuất |
| Nhật ký thao tác (CSDL không cho xoá); có thêm dòng `data.reset` ghi lại lần xoá này | Nhà cung cấp, thu chi, công nợ |
| | Lịch hẹn, chăm sóc, marketing, lịch sử Hỏi AI, dữ liệu nhập từ AppSheet |
| | Gian hàng, voucher, yêu cầu từ sàn, cứu hộ, thuê xe, xe cũ, cộng đồng |
| | Các đối tác khác trên sàn (kể cả đối tác demo) |

Sau khi xoá, mã chứng từ (mã đơn, mã khách, mã NCC…) đánh lại từ đầu. Mọi người phải đăng nhập lại.

### Lỡ tay: khôi phục

```bash
cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env exec -T postgres pg_restore -U cardiy -d cardiy --clean --if-exists < /opt/cardiy-backups/db-<ngày-giờ>.dump
```

Lấy file `db-…` mới nhất, tạo ngay trước lúc xoá. Chạy xong thì khởi động lại API:

```bash
cd /opt/cardiy && docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env restart api
```

## 2. Nhập lại theo đúng thứ tự

Thứ tự đi theo phụ thuộc giữa các dữ liệu: dữ liệu ở sau cần dữ liệu ở trước.

```
Chốt ngày bắt đầu
  → Cài đặt garage → Chi nhánh → Nhân viên → Quỹ đầu kỳ
  → Nhóm hàng → Nhà cung cấp (+ nợ đầu kỳ) → Sản phẩm & dịch vụ (+ giá) → Tồn kho đầu kỳ
  → Khách hàng (+ công nợ đầu kỳ) → Xe
  → (tuỳ chọn) Gian hàng trên sàn, cứu hộ, thuê xe
  → Bắt đầu vận hành
```

### Bước 0. Chốt ngày bắt đầu

Chọn một ngày, ví dụ 01/01. Mọi số "đầu kỳ" (quỹ, tồn kho, nợ NCC, nợ khách) là số **cuối ngày hôm trước**. Kiểm kê kho, đếm quỹ và đối chiếu công nợ theo đúng ngày này. Từ ngày bắt đầu, mọi giao dịch đều nhập trên CARDIY.

### Bước 1. Cài đặt garage

Vào **Cài đặt**. Kiểm tra lại các tab đã được giữ:
- **Mẫu in & thanh toán**: tên in, hotline, tài khoản nhận tiền, ghi chú bảo hành.
- **Chăm sóc khách**.
- **Zalo**, **SMS**, **Trợ lý AI**.

### Bước 2. Chi nhánh

Vào **Cài đặt → Chi nhánh**, tạo từng chi nhánh với các thông tin:
- **Mã**: ngắn, cố định, ví dụ `CN1`, `CN2`, `CN3`. File nhập tồn kho và file khách hàng dùng mã này.
- **Tên, địa chỉ, SĐT, số cầu nâng.**
- **Vùng giá**: BP hoặc BD. Quyết định chi nhánh bán theo bảng giá nào.

Chi nhánh phải có trước, vì nhân viên, tồn kho, quỹ và đơn đều gắn với chi nhánh.

### Bước 3. Nhân viên

Vào **Nhân viên → Thêm**. Mỗi người cần SĐT, họ tên và **vai trò kèm chi nhánh**:

| Vai trò | Gắn chi nhánh? | Ghi chú |
|---|---|---|
| Quản lý (QL) | Có, chi nhánh mình quản lý | Xem giá nhập, lập phiếu nhập có NCC |
| Bán hàng / CVDV (BH) | Có | Tiếp nhận xe, tạo đơn |
| Kỹ thuật viên (KTV) | Có | Việc của tôi, phiếu kiểm tra |
| Thủ kho (TK) | Toàn hệ thống hoặc một chi nhánh | Phiếu nhập/xuất, nhập file tồn kho |
| Kế toán (KT) | Toàn hệ thống | Thu chi, công nợ |
| Chăm sóc (CS) | Toàn hệ thống | Lịch gọi, nhắc hạn |

Hệ thống cấp mật khẩu tạm; nhân viên đổi mật khẩu ở lần đăng nhập đầu.

### Bước 4. Quỹ đầu kỳ

Vào **Thu chi & công nợ → Sổ quỹ → Quỹ đầu kỳ**. Mỗi chi nhánh nhập một lần số tiền mặt đang có, ghi theo ngày bắt đầu.

### Bước 5. Nhóm hàng

Vào **Danh mục sản phẩm**. Hệ thống tự tạo bộ nhóm mặc định (Lốp xe, Dầu nhớt…) khi mở lần đầu. Sửa, thêm hoặc xoá cho đúng cách garage phân loại, và điền **mã viết tắt** cho từng nhóm (dùng trong Sổ nhập liệu).

### Bước 6. Nhà cung cấp

Vào **Nhà cung cấp → Thêm**. Nhập tên, SĐT, MST, địa chỉ và **Nợ đầu kỳ**: số đang nợ NCC tính đến ngày bắt đầu. Công nợ NCC tính từ số này cộng các phiếu nhập về sau.

### Bước 7. Sản phẩm & dịch vụ

Vào **Danh mục sản phẩm → Nhập file** (có hướng dẫn cột trên trang). Hoặc thêm từng món bằng tay. Mỗi món cần:
- Tên, nhóm hàng, loại (phụ tùng / dịch vụ), đơn vị.
- **Giá bán**: giá Bình Phước, kèm giá Bình Dương và giá VAT nếu có.
- **Giá vốn**.
- Xuất xứ, nếu có.

Kiểm tra lại ở **Bảng giá**. Dịch vụ (công thay dầu, cân chỉnh…) cũng nhập ở đây, không có tồn kho.

### Bước 8. Tồn kho đầu kỳ

Vào **Tồn kho → Nhập file**, bấm **Tải file mẫu**. Cột: Mã hàng, Tên hàng, Số lượng, Giá vốn, Số lô, Lô date, Chi nhánh.
- **Không chọn nhà cung cấp.** Đây là tồn đầu kỳ: hàng đã trả tiền hoặc nợ cũ đã tính ở Nợ đầu kỳ của NCC (bước 6). Chọn NCC ở đây sẽ bị tính nợ hai lần.
- Lốp và ắc quy điền **Lô date** (tuần/năm sản xuất).
- Mỗi file tối đa 300 dòng; nhiều hơn thì chia nhiều file.
- Nhập xong, đối chiếu số tồn từng chi nhánh với biên bản kiểm kê.

### Bước 9. Khách hàng & xe

Vào **Khách hàng → Nhập file**: nhập **file khách hàng trước, file xe sau** (xe cần chủ xe đã có).
- Cột **Công nợ ban đầu** là số khách còn nợ tính đến ngày bắt đầu. Khi khách trả, thu ở **Thu chi → Công nợ khách**; hệ thống trừ vào nợ đầu kỳ.
- Khách ít hoặc dữ liệu cũ không sạch: có thể bỏ bước này. Khách tới đâu, nhập tới đó ở **Tiếp nhận xe**; hồ sơ khách và xe được tạo luôn, lần sau dùng lại.
- Khách công ty: điền **Thông tin xuất hoá đơn** trong hồ sơ khách.

### Bước 10. Tuỳ chọn: sàn và dịch vụ khác

Các mục này đã bị xoá, cần cài lại nếu dùng:
- **Gian hàng trên sàn**: ảnh, giờ mở cửa, chính sách.
- **Đội cứu hộ / Ca cứu hộ**: bật cứu hộ, hotline, bán kính.
- **Thuê xe**, **Xe cũ & kiểm định**.
- **Voucher**.

### Bước 11. Bắt đầu vận hành

- Hàng về: **Tồn kho → Phiếu nhập**, **chọn nhà cung cấp và số hoá đơn**. Phiếu cộng tồn kho và cộng công nợ NCC.
- Trả tiền NCC: **Thu chi → Phiếu chi**, loại "Trả nhà cung cấp".
- Khách tới: **Tiếp nhận xe** → **Bán hàng & Tạo đơn** → **Đơn đang xử lý** → **Đơn hoàn thành**.
- Cuối ngày: kiểm tra **Sổ quỹ** từng chi nhánh.

## Lưu ý

- File ảnh cũ (ảnh xe, ảnh đơn) vẫn nằm trong bản sao lưu `files-….tar.gz`. Trên VPS chúng không còn được dùng tới.
- Không nhập lại dữ liệu bằng **Nhập toàn bộ từ AppSheet** nếu file AppSheet chính là nguồn gây chắp vá. Nên nhập từng phần theo thứ tự trên, kiểm tra xong phần này rồi mới sang phần sau.
