# Kết nối web FitLife Hub với SQL Server

Web (React, thư mục `src`) không kết nối thẳng SQL Server. Nó gọi **API Node.js** trong thư mục `server`, và API này đọc/ghi database **FitLife**.

```
Trình duyệt (http://127.0.0.1:5173)  →  /api/*  →  server (Node, cổng 3001)  →  SQL Server (database FitLife)
```

## Hai chế độ dữ liệu

| Lệnh | Nguồn dữ liệu | Giao diện hiển thị |
|---|---|---|
| `npm run dev` | SQL Server qua API (`server`) | Nhãn **SQL SERVER**, không có chữ demo/mock/giả lập |
| `npm run dev:mock` | Dữ liệu mẫu trong `src/mocks`, lưu ở trình duyệt | Dải cảnh báo màu cam **DỮ LIỆU GIẢ LẬP** ở đầu mọi trang, nhãn cam ở thanh bên và tiêu đề trang |

Chế độ mock không cần SQL Server hay API. Nút "Khôi phục dữ liệu mẫu" ở chân trang đưa dữ liệu về ban đầu. Bản `preview/fitlife-preview.html` (dựng bằng `scripts/build-offline.cjs`) luôn chạy dữ liệu mẫu.

Có thể chọn chế độ bằng biến `VITE_DATA_SOURCE=sql|mock` trong file `.env` ở thư mục gốc (xem `.env.example`).

## Chức năng được nối với SQL Server

| Màn hình | Đọc từ SQL | Ghi xuống SQL |
|---|---|---|
| Tổng quan, Báo cáo | Doanh thu từ bảng tổng hợp `rpt.DailySalesSnapshot` (hôm nay cộng trực tiếp từ `vInvoiceMoney`), lấp đầy theo giờ từ `rpt.HourlyOccupancySnapshot` (ngày chưa có thì gọi `dbo.usp_OccupancyDay`), hạng hội viên, gói bán chạy (Q4B/Q4C), hiệu suất HLV (Q8B), tồn kho (`vAvailableStock`), hội viên sắp hết hạn (Q7A) và lâu chưa quay lại (Q7B). Mỗi biểu đồ ghi "Dữ liệu tổng hợp lúc …" | Ban giám đốc: nút **Làm mới số liệu** (`rpt.usp_RefreshDemoReports`) |
| Hội viên | Tìm trên **toàn bộ 36.000 hội viên**: mã (M20000), số điện thoại, CCCD, mã thẻ hoặc tên; 20 dòng/trang; chờ 300 ms sau khi gõ; hiện "Tìm trong … hội viên · … ms" | Thêm hội viên (MEMBER, MEMBER_CARD, TRIAL_SESSION, LOYALTY_ACCOUNT, TIER_HISTORY), sửa hồ sơ |
| Check-in | Phiên đang mở, lịch sử, lượt bị từ chối | Quét vào (CHECK_IN + SCAN_LOG), check-out |
| Lịch PT | Ca HLV, slot, lịch sử | Giữ chỗ (`dbo.usp_DemoHoldPT`), xác nhận, hủy; **Hoàn thành buổi PT** (HLV / Quản lý chi nhánh): COMPLETED, trừ 1 buổi, ghi COMMISSION_RECORD theo AssignmentID của slot |
| Hóa đơn, Thanh toán | Hóa đơn, dòng hàng, thanh toán | Tạo nháp → phát hành → thanh toán CASH/CARD/VNPAY. Thanh toán đủ thì ghi MEMBERSHIP, POINT_TRANSACTION, MONTHLY_SPENDING, nâng hạng, xuất kho |
| Kho | Tồn kho, chứng từ, sổ kho | Nhập kho (STOCK_RECEIPT) → quản lý chi nhánh duyệt (STOCK + STOCK_LEDGER) |
| Nhân sự (HR, Ban giám đốc) | Lịch sử phân công kèm quyết định HR, lịch sử lương | **Điều chuyển**: khóa phân công hiện tại, kiểm tra chi nhánh đích, chặn nếu còn lịch PT HELD/BOOKED ở chi nhánh cũ, ghi HR_DECISION → đóng phân công cũ → tạo phân công mới → AUDIT_LOG. Có tùy chọn "Demo lỗi" ghi sai thứ tự để thấy lỗi 53002. **Điều chỉnh lương** (SALARY_RECORD) |
| Hoa hồng | Theo kỳ × nhân viên × **chi nhánh phát sinh** (lấy từ AssignmentID của bản ghi), lọc HLV và khoảng tháng | — |
| Demo tối ưu (Ban giám đốc) | Chạy Q1A, Q2, Q3A, Q4A, Q5A, Q6A ở dạng Baseline / Tối ưu; đo thời gian, SQL CPU/elapsed, logical reads từng bảng (`SET STATISTICS IO, TIME ON`), số dòng, checksum; "Chạy cả hai × 5 lần" lấy trung vị | — |
| Loyalty | Đọc từ SQL | — |

**Chưa nối SQL** (web báo "chưa nối SQL Server" khi bấm): điều chuyển kho, duyệt Manual Review, đổi lịch PT, đặt PT bằng lượt Trial, dùng điểm khi thanh toán.

`/api/snapshot` chỉ còn nạp danh mục (chi nhánh, dịch vụ, gói, sản phẩm, nhân viên) cùng **25 hội viên đầu mỗi chi nhánh** và các hội viên mới tạo, có hóa đơn hoặc lịch mới, hoặc đang có phiên check-in mở (sửa `MEMBERS_PER_BRANCH` trong `server/.env` để đổi số này). 5 truy vấn tổng hợp toàn database đã bỏ: số liệu tổng đều lấy qua các API có phân trang và lọc bên dưới.

### API đọc mới (`server/reads.js`, `server/bench.js`)

Tất cả dùng tham số (không ghép chuỗi), khoảng ngày nửa mở (`>= từ` và `< đến + 1 ngày`), trang 20 dòng (`OFFSET/FETCH`), lọc chi nhánh trong `WHERE`.

| API | Nội dung |
|---|---|
| `GET /api/members/search?q&branch&status&tier&page` | Tìm hội viên (mã / SĐT / CCCD / mã thẻ / tên) |
| `GET /api/members/:id` | Hồ sơ đầy đủ một hội viên |
| `GET /api/members/expiring?branch&days` · `/inactive?branch&days` | Q7A · Q7B |
| `GET /api/checkins?branch&from&to&result&member&reason&page` | Lượt vào (CHECK_IN) và lượt bị từ chối (SCAN_LOG), 20 dòng/trang. Không chọn ngày: 7 ngày đến lần quét gần nhất; lọc 1 hội viên: mọi ngày. Dùng cho tab "Lịch sử quét" |
| `GET /api/invoices?q&branch&status&from&to&member&page` | Hóa đơn kèm tiền thu / hoàn từ `vInvoiceMoney`, 20 dòng/trang. `q` = INV56000, mã hóa đơn hoặc M20000 (tìm mọi ngày); không có `q`: 30 ngày gần nhất. Dùng cho "Danh sách hóa đơn" |
| `GET /api/snapshot?members=M20000,M31000` | Snapshot + nạp thêm các hội viên được chọn trong ô tìm kiếm (tối đa 100) |
| `GET /api/reports/revenue?group=day\|month\|quarter\|year` · `/occupancy?day` · `/top-packages` · `/tiers` · `/trainers` · `/stock` · `/summary` | Báo cáo |
| `POST /api/reports/refresh` | `EXEC rpt.usp_RefreshDemoReports` (chỉ Ban giám đốc). Làm mới lấp đầy cho **một ngày** (~3 giây) và doanh thu cho khoảng ngày đang xem |
| `GET /api/staff/:id/assignments` · `GET /api/commissions?staff&from&to` | Lịch sử phân công / lương · hoa hồng theo chi nhánh phát sinh |
| `GET /api/bench` · `POST /api/bench/:code {mode, runs}` | Demo tối ưu |

API ghi mới: `POST /api/staff/:id/transfer`, `POST /api/staff/:id/salary`, `POST /api/pt/slots/:id/complete` (`server/hr.js`).

**Cần chạy 04A, 04B, 04C trước** (bảng `rpt.*`, chỉ mục `IX_Member_Phone`). Sau khi chạy 04C, nên làm mới số liệu tổng hợp cho cả năm một lần trong SSMS (mỗi ngày khoảng 3 giây, cả năm khoảng 20 phút):

```sql
DECLARE @d date = '2026-01-01';
WHILE @d < '2027-01-01'
BEGIN
    EXEC rpt.usp_RefreshDemoReports @Day = @d, @From = @d, @To = DATEADD(day, 1, @d);
    SET @d = DATEADD(day, 1, @d);
END
```

---

## Bước 1. Chuẩn bị database

1. Đã chạy xong bộ `FITLIFE_SQL` theo README, tối thiểu là các file 00, 01, 02, 02B, 03A, 07.
2. Mở `09_Demo_Web_Setup.sql` trong SSMS, bấm `F5`.
   - Kết quả phải ra `WebPackages = 11`, `FutureShifts` > 0, `FutureSlots` > 0.
   - File này thêm 11 gói tập đúng tên với màn hình Hóa đơn, và tạo slot PT cho 14 ngày tới (tính từ hôm chạy).
   - Nếu quay clip vào ngày khác, chạy lại file này để có slot mới.

## Bước 2. Cho phép kết nối SQL Server qua TCP/IP (làm 1 lần)

1. Mở **SQL Server Configuration Manager** (gõ tên vào ô Start).
2. Vào **SQL Server Network Configuration → Protocols for MSSQL2022**. Thay `MSSQL2022` bằng tên instance của bạn, chính là phần sau dấu `\` trong tên server ở SSMS, ví dụ `ASUSVIVOBOOK14\MSSQL2022`.
3. Chuột phải **TCP/IP** → **Enable**.
4. Vào **SQL Server Services**:
   - Chuột phải **SQL Server (MSSQL2022)** → **Restart**.
   - Chuột phải **SQL Server Browser** → **Properties** → tab **Service** → **Start Mode = Automatic** → OK. Sau đó chuột phải **SQL Server Browser** → **Start**.
5. Server phải bật chế độ đăng nhập bằng tài khoản SQL (ví dụ `sa`): trong SSMS, chuột phải tên server → **Properties** → **Security** → chọn **SQL Server and Windows Authentication mode** → OK → Restart SQL Server. Nếu bạn đang đăng nhập SSMS bằng `sa` thì chế độ này đã bật sẵn.

## Bước 3. Cấu hình và chạy API

1. Cài **Node.js 20 hoặc 22** (nodejs.org), nếu máy chưa có.
2. Trong thư mục `server`, copy file `.env.example` thành `.env`, mở `.env` và sửa:
   - `DB_INSTANCE=MSSQL2022`: tên instance của bạn. Nếu dùng instance mặc định (tên server chỉ là tên máy) thì để trống dòng này.
   - `DB_USER=sa` và `DB_PASSWORD=mật khẩu sa của bạn`.
3. Mở PowerShell tại thư mục `server`, chạy:
   ```powershell
   npm install
   npm run check
   ```
   Kết quả phải ra: `Kết nối SQL Server OK: { db: 'FitLife', members: 36000 }`.
4. Chạy API, và **để nguyên cửa sổ này mở** trong suốt lúc demo:
   ```powershell
   npm start
   ```

## Bước 4. Chạy web

1. Mở một cửa sổ PowerShell **thứ hai** tại thư mục gốc `ADB-main` (thư mục có `package.json` và `vite.config.ts`).
2. Chạy:
   ```powershell
   npm install
   npm run dev
   ```
3. Mở trình duyệt, vào **http://127.0.0.1:5173**.
4. Đăng nhập bằng tài khoản demo như cũ, mật khẩu `demo123`.
   - Góc trên phải phải hiện **SQL SERVER · FitLife Quận 1**.
   - Mỗi vai trò ứng với một nhân viên trong dữ liệu seed: Lễ tân B01 = S111, Thu ngân B01 = S110, Quản lý chi nhánh B01 = S103, HLV = S209, Hội viên = M0001.

---

## Gợi ý kịch bản quay clip (khoảng 6–8 phút)

Mở SSMS song song với web. Sau mỗi thao tác ghi trên web, chạy câu SELECT tương ứng trong SSMS để chứng minh dữ liệu đã nằm trong database.

1. **Báo cáo, đăng nhập Ban giám đốc**
   - Vào Tổng quan, chọn Từ ngày `2026-01-01`, Đến ngày `2026-12-31`.
   - Màn hình hiện doanh thu, lượt vào theo giờ, phân bố hạng, đều lấy từ SQL.
   - Vào trang Báo cáo, xem các tab.

2. **Thêm hội viên, đăng nhập Lễ tân**
   - Vào Hội viên → Thêm hội viên. Nhập họ tên, số điện thoại 10 số, CCCD 12 số, ngày sinh → Lưu.
   - Kiểm tra trong SSMS:
     ```sql
     SELECT TOP 3 * FROM dbo.[MEMBER] ORDER BY MemberID DESC;
     SELECT * FROM dbo.TRIAL_SESSION WHERE MemberID = (SELECT MAX(MemberID) FROM dbo.[MEMBER]);
     ```
   - Thử thêm lại với **CCCD trùng** → web báo lỗi "CCCD đã tồn tại (BR057)".

3. **Check-in, đăng nhập Lễ tân, chi nhánh FitLife Quận 1**
   - Nhập mã `M0013` → kết quả **ALLOWED** (gói Gym còn hạn).
   - Quét `M0013` lần nữa → **ANTI_PASSBACK**.
   - Bấm Check-out ở phiên đang mở.
   - Kiểm tra trong SSMS:
     ```sql
     SELECT TOP 5 * FROM dbo.CHECK_IN WHERE CheckInID >= 10000000 ORDER BY CheckInID DESC;
     SELECT TOP 5 * FROM dbo.SCAN_LOG ORDER BY ScanLogID DESC;
     ```

4. **Bán gói PT, đăng nhập Thu ngân**
   - Vào Hóa đơn → Tạo hóa đơn nháp cho `M0013`. Chọn gói `PT 1-1 · 3 tháng / 12 buổi`, ngày bắt đầu hôm nay → Lưu bản nháp.
   - Bấm Phát hành. M0013 hạng Gold nên được giảm 5%.
   - Bấm Thanh toán, chọn CASH, nhập đủ số tiền → hóa đơn chuyển sang **PAID**.
   - Kiểm tra trong SSMS:
     ```sql
     SELECT TOP 1 * FROM dbo.INVOICE ORDER BY InvoiceID DESC;
     SELECT TOP 1 * FROM dbo.MEMBERSHIP ORDER BY MembershipID DESC;
     SELECT TOP 1 * FROM dbo.POINT_TRANSACTION ORDER BY TransID DESC;
     ```

5. **Đặt lịch PT, đăng nhập Lễ tân**
   - Vào Lịch PT, chọn ngày mai, HLV của B01, hội viên `M0013`, nguồn Membership.
   - Bấm Giữ chỗ (HELD, giữ 5 phút) → bấm Xác nhận (BOOKED).
   - Kiểm tra trong SSMS:
     ```sql
     SELECT TOP 3 * FROM dbo.PT_APPOINTMENT ORDER BY AppointmentID DESC;
     SELECT TOP 5 * FROM dbo.APPOINTMENT_HISTORY ORDER BY ChangedAt DESC;
     ```

6. **Kho**
   - Đăng nhập Thu ngân → Kho → Nhập kho → Lưu chứng từ (SUBMITTED).
   - Đăng nhập Quản lý chi nhánh → Duyệt → tồn kho tăng.
   - Kiểm tra trong SSMS:
     ```sql
     SELECT TOP 3 * FROM dbo.STOCK_LEDGER ORDER BY LedgerID DESC;
     ```

## Lỗi thường gặp

| Thông báo | Cách xử lý |
|---|---|
| "Không kết nối được API FitLife" | Cửa sổ `npm start` trong thư mục `server` chưa chạy hoặc đã bị tắt |
| `Failed to connect ... MSSQL2022` / `ETIMEOUT` | Làm lại Bước 2: bật TCP/IP, chạy SQL Server Browser, Restart SQL Server |
| `Login failed for user 'sa'` | Sai mật khẩu trong `server/.env`, hoặc server chưa bật chế độ SQL Authentication |
| "Gói ... chưa có trong bảng PACKAGE" | Chưa chạy `09_Demo_Web_Setup.sql` |
| Lịch PT không có slot | Chạy lại `09_Demo_Web_Setup.sql` vào đúng ngày quay clip |
| "Ngoài giờ mở cửa" khi check-in | Trong `server/.env`, đặt `ALLOW_AFTER_HOURS=true`, rồi tắt và chạy lại `npm start` |
| Lỗi có kèm `(SQL 547)`, `(SQL 2627)`, `(SQL 53xxx)` | Ràng buộc CHECK/FK/UNIQUE hoặc trigger trong database đã chặn thao tác sai. Đây là kết quả đúng, có thể đưa vào clip làm minh họa |

Không đưa file `server/.env` (có mật khẩu) lên GitHub; file này đã nằm trong `.gitignore`.

### Ô chọn hội viên (gõ để tìm)
Các ô chọn hội viên ở **Hóa đơn (tạo hóa đơn nháp)**, **Lịch PT** và **Loyalty**, và bộ lọc hội viên ở **Check-in → Lịch sử quét**, dùng `src/components/common/MemberPicker.tsx`:
gõ mã (M20000), tên, SĐT, CCCD hoặc mã thẻ, chờ 300 ms rồi gọi `/api/members/search` theo phạm vi vai trò, hiện tối đa 8 kết quả (↑ ↓ Enter để chọn).
Hội viên được chọn sẽ được nạp thêm vào snapshot (`pinMembers` trong `apiClient.ts` → `/api/snapshot?members=`), nên mọi hội viên trong 36.000 đều chọn được, không chỉ ~300 hội viên mẫu.

