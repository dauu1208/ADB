# FITLIFE HUB — UI-only | BR/RDM v4 · Review 2

Nhóm ADB.24C03.16. Review 2: xử lý phản hồi về service, types, PT, báo cáo, xác nhận thao tác và mock. Cập nhật prototype theo `FitLife_UI_Implementation_Guide.docx`, `FITLIFE_Full_Business_Rules_v4.docx` và `FITLIFE_Full_RDM_v4_Final.pdf` do nhóm cung cấp. Đây là bản frontend demo, không phải hệ thống đã nghiệm thu toàn bộ 223 BR. Không có database, xác thực thật hoặc cổng thanh toán thật; không dùng dữ liệu cá nhân thật.

## 1. Xem ngay

Giải nén ZIP → `fitlife-web/preview/fitlife-preview.html` → mở bằng Chrome/Edge. Không cần Node.js hoặc mạng. Đăng nhập demo bằng tài khoản điền sẵn và mật khẩu `demo123`. Đổi vai trò và chi nhánh ở topbar. `Reset mock` khôi phục dữ liệu mẫu; bản mới dùng key localStorage riêng để không lẫn dữ liệu bản cũ. Preview được sinh từ cùng TSX nhưng dùng React UMD 16.0 đã có trong môi trường, chỉ phục vụ demo offline; source chính dùng React 18.

## 2. Chạy source trong VS Code / Windows PowerShell

Web có hai chế độ: `npm run dev` đọc/ghi SQL Server qua API trong `server` (xem `README_KET_NOI_SQL.md`); `npm run dev:mock` chạy trên dữ liệu giả lập, không cần database, và hiện dải cảnh báo **DỮ LIỆU GIẢ LẬP** trên mọi trang.

Cài Node.js 20 hoặc 22. Mở folder chứa `package.json`:

```powershell
npm install
npm run dev
```

Mở địa chỉ Vite in ra (thường `http://127.0.0.1:5173`). Sau khi cài dependency, kiểm tra:

```powershell
npm run build
npm run preview
```

Chưa có package-lock.json và chưa xác nhận Vite build thật: lần cài dependency ở môi trường dựng bản bàn giao bị EAI_AGAIN (không phân giải registry.npmjs.org). `npm install` trên máy bạn sẽ tạo lockfile. Bản HTML offline đã được kiểm thử Chromium; xem `docs/TEST_RESULTS.md`.

## 3. Tài khoản demo (cùng mật khẩu demo123)

| Vai trò | Email |
|---|---|
| Member | member@fitlife.demo |
| Trainer | trainer@fitlife.demo |
| Receptionist | receptionist@fitlife.demo |
| Cashier | cashier@fitlife.demo |
| Cashier Manager | cashier-manager@fitlife.demo |
| Branch Manager | manager@fitlife.demo |
| HR | hr@fitlife.demo |
| Executive | executive@fitlife.demo |

Vai trò Quản lý thu ngân bổ sung theo BR015/183. Đổi chi nhánh ở topbar là chuyển tài khoản đại diện mô phỏng của chi nhánh đối với Receptionist/Cashier/Cashier Manager/Branch Manager, không phải xác thực/ủy quyền thực. Backend phải kiểm tra từng request.

## 4. Kịch bản demo nhanh

| Luồng | Cách thử |
|---|---|
| Hội viên | Cashier hoặc Receptionist → Hội viên, tìm M0001; Member chỉ xem hồ sơ mình. |
| Check-in | Receptionist, B01, giờ 05:00 đến đúng 21:00, mã M0001; lần thứ hai bị ANTI_PASSBACK. INVALID bị từ chối. Check-out ở phiên đang mở. |
| PT | Receptionist, B01, ngày mai, Hải PT, M0001, Membership. Thử tranh slot còn trống: một yêu cầu thắng; mở xác nhận trong 5 phút. Đặt trước 2h–21 ngày. Chọn M0025 và Trial để thử nguồn quyền miễn phí độc lập, giữ/confirm/hủy; tab Lịch ca HLV hiển thị ca. |
| Hóa đơn | Cashier B01 → Tạo hóa đơn nháp → chọn PRODUCT, Whey Protein, thêm dòng → nhập 2 điểm → lưu → phát hành. Tổng 90.000−10.000=80.000đ với Silver. Thu CASH 20.000đ, khách đưa 25.000đ; sau đó thu CARD 60.000đ. Chỉ PAID mới xuất hàng và cộng điểm. |
| Loyalty | Xem Silver/Gold/Platinum (M0013 có 36 triệu chi tiêu), điểm, Spend12m, NextReview, lịch sử hạng, các giao dịch mock; 1 điểm=5.000đ, tối đa 10, bước 0,01. |
| Nhân sự | HR xem hồ sơ/lịch sử assignment; thực hiện điều chuyển demo. Assignment cũ kết thúc tại mốc T, mới bắt đầu T. |
| Hoa hồng | Xem lịch sử minh họa SALES/PT_TEACHING và assignment. Không sinh SALES tùy ý khi thiếu policy hợp lệ. |
| Kho nhập | Cashier B01 → Kho → Nhập kho → Lưu chứng từ SUBMITTED. Branch Manager B01 → Chứng từ → Duyệt, mới tăng tồn và ledger. |
| Kho điều chuyển | Branch Manager B02 yêu cầu chuyển từ B01 → Branch Manager B01 duyệt rồi Xuất hàng → Cashier B02 kiểm nhận → Branch Manager B02 duyệt phiếu nhận. Kiểm thử hàng tốt nhận đủ; chênh lệch cần biên bản chưa triển khai. |
| Báo cáo | Executive hoặc Branch Manager, lọc thời gian/chi nhánh. Trang Báo cáo riêng có 4 tab: doanh thu, hội viên (M0026 lâu chưa quay lại và sắp hết hạn), HLV, kho. Donut hạng; kết quả PT lịch sử và review từ fixture. Không phải báo cáo kế toán chính thức. |

## 5. Tổ chức source

`src/app` router/context/navigation; `src/layouts`; `src/components/{layout,common,data,charts,feedback}`; `src/pages` page loader; `src/features` domain views; `src/services` async Promise services; `src/mocks/{data,handlers}`; `src/types` domain interfaces; `src/hooks/Resource.tsx` shared async data loader; `src/styles`; `preview`; `docs`; `tests`. Frontend DTO có tên thuận tiện cho UI; mapping RDM ở `docs/RDM_MAPPING.md`. Không thêm bảng SQL.

Không còn `u.db` hoặc `snapshot()` trong UI. `App` chỉ lấy session (actor, tên, branch catalog). Các page gọi service theo domain, filters gửi cùng scope; Members gọi `memberService.list` (tìm/lọc/sắp xếp/phân trang ở service) và `getById`; Loyalty gọi `loyaltyService.account` thông qua `list`; Dashboard/Reports nhận số liệu tổng hợp. Các view còn tính các presentation totals và phân trang cục bộ bảng DTO nhỏ; không import fixture hoặc đọc toàn bộ DB. Backend thay implementation của service sau khi chốt contract; tên payload hiện vẫn là DTO mock.

Tại trang Thanh toán → Manual Review Payment: B01 có 2 hồ sơ mock. Branch Manager xác minh/từ chối với bằng chứng và kết luận. VERIFIED **không** tạo Payment SUCCESS và không làm tăng doanh thu. Bản demo chưa kết nối provider để xử lý RESOLVED.

Xem `docs/REVIEW_2.md` cho bảng phản hồi 9 mục, `docs/TEST_RESULTS.md` cho kết quả kiểm thử. Bản preview dùng modal trong DOM, không dùng `window.confirm`.

## 6. Còn cần bổ sung

- Full DDL SQL Server đã nghiệm thu (`_database.sql` hoặc script đầy đủ), bao gồm constraint, trigger, procedure; RDM Spec chi tiết kiểu dữ liệu, NULL/UQ/check nếu có (PDF hiện tại là sơ đồ quan hệ).
- SQL seed (`_data.sql`) và các dữ liệu cấu hình chính thức: danh mục gói/giá, policy SALES/PT, quyền nhân sự, thẻ/thiết bị nếu nhóm muốn demo trên dữ liệu thật.
- API Contract của Duy: endpoint, method, JSON request/response, auth, pagination, error, transaction/idempotency. Không đưa mật khẩu SQL vào frontend.
- Xem `docs/MOCK_RULES.md`, `docs/RDM_MAPPING.md`, `docs/API_PENDING.md` và `docs/TEST_RESULTS.md` để biết giới hạn. Không đánh dấu đủ 223 BR hoặc database-ready chỉ dựa vào prototype này.
