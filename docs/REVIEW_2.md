# FITLIFE HUB — xử lý 9 góp ý sau bản BR/RDM v4

Căn cứ: UI Implementation Guide §4, §7, §9, §11–15; Full Business Rules v4 và Full RDM v4 Final trong ZIP nhóm cung cấp. BR/RDM ưu tiên khi guide minh họa khác tên nghiệp vụ. Không sửa tài liệu gốc, không tự tạo schema SQL.

| # | Phản hồi | Bản Review 2 | Căn cứ / cách kiểm tra |
|---|---|---|---|
| 1 | Page đọc thẳng u.db | Bỏ DB/snapshot khỏi UI; App chỉ giữ session; page loader gọi các service async theo scope và bộ lọc; Member list/getById phân trang ở service; Loyalty account; Dashboard/Reports nhận kết quả tổng hợp. | `src/app/context.ts`, `src/pages`, `src/services`, `src/hooks/Resource.tsx`; §9. Không import fixture tại page/features. |
| 2 | Types rỗng | Domain interfaces thật trong 11 file `src/types`; `common.ts` re-export; thêm membership trial, payment manual review, staff, inventory, branch. | §4, §13; types là DTO, không phải DDL. |
| 3 | Tên trạng thái Invoice | Giữ PAID, PENDING_PAYMENT, PARTIALLY_PAID; thêm chú thích rõ SettledAt là timestamp, không có enum SETTLED trong BR148. | BR148, BR164. |
| 4 | Role thứ 8 và Receptionist | Giữ Cashier Manager vì thẩm quyền duyệt hoàn; giữ invoice/payment cho Receptionist có quyền theo assignment BR012. Đổi chi nhánh demo chọn actor tại chi nhánh. | BR011, BR012, BR015, BR183. Không coi menu là quyền thật. |
| 5 | Trial/PT và lịch ca | TrialSession độc lập, M0025 có 2 lượt; chọn Trial, giữ, xác nhận, hủy/đổi, hết hạn, thu hồi khi mua gói; tab Coach Schedule; kết quả lịch sử. | BR095, BR121–126, BR139–140. |
| 6 | Reports, Manual Review, Donut | Trang reports riêng 4 tab; doanh thu, bán gói, hội viên lâu chưa quay lại/sắp hết hạn, HLV hoàn thành/hủy/no-show/rating, kho; Donut phân bố hạng; trang Manual Review list và xác minh/từ chối. | BR094, BR107, BR138, BR169–172, §7.9. |
| 7 | Platinum và STANDARD | M0013 chi tiêu 36 triệu, PLATINUM, monthly/tier history nhất quán; new member SILVER và tier history SILVER. | BR078/093. |
| 8 | Xác nhận, lỗi field | Custom Modal DOM, không window.confirm; nội dung tác động; lỗi field native/inline và duplicate phone, số tiền/điểm/4 số cuối thẻ/lý do. | §12. Lỗi transaction/cross-field vẫn có toast và cần API error contract. |
| 9 | Chi nhánh gần nhất | `memberService.list/getById` dẫn xuất lần CheckIn ALLOWED mới nhất; hiển thị “Chưa check-in” nếu chưa có lượt hợp lệ; không dùng branch đăng ký thay thế. M0013 có lượt ở B02, đăng ký B01. | BR107. |

## Cấu trúc bàn giao
- Pages: async loader, nhận dữ liệu trả từ service. Features: view nghiệp vụ. Services: các adapter mock Promise. Mocks/data: fixture; mocks/handlers: scope, projection, lifecycle. Types: domain DTO. Components/layout và feedback: layout và loading/error. Hooks/Resource: shared async loader tương thích preview offline.
- `README.md`, `.env.example`, `docs/API_PENDING.md`, `docs/MOCK_RULES.md`, `docs/RDM_MAPPING.md`, `docs/TEST_RESULTS.md`, screenshot và test scripts.

## Giới hạn cần ghi nhận
- Chưa xác nhận build Vite với React/npm thật (registry DNS EAI_AGAIN). Offline bundle từ TSX và Chromium được kiểm thử riêng. Kiểm tra TypeScript bằng shim tạm không thay thế strict build thật.
- Trial: chưa xác minh NationalID một lần trong đời, chưa đủ quy trình hoàn thành/no-show/sửa kết quả bằng chứng thực, scheduler/transaction server, không khóa đồng thời đa trình duyệt.
- Reports: fixture outcome/review lịch sử, chưa có RDM/SQL query thật; chưa đủ renewal mapping, tính occupancy lịch sử và số liệu đối soát thật.
- Manual Review: mock hồ sơ, VERIFIED không tự RESOLVED hoặc ghi Payment SUCCESS; callback, bằng chứng và link Payment chính thức cần API/provider.
- Phân quyền và luồng nhạy cảm còn là mô phỏng, cần backend xác thực/ràng buộc. Xem MOCK_RULES.md cho các BR chưa hoàn thiện.
- Cần DDL/SQL seed và API contract; chưa tự nối SQL Server, chưa tuyên bố nghiệm thu toàn bộ BR.
