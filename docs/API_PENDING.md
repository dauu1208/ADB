# API contract còn chờ

Tất cả tên dưới đây là **đề xuất định hướng theo hướng dẫn**, không phải API đã tồn tại. Hiện tại tất cả UI chỉ chạy Promise mock. Duy cần cung cấp method, URL, request/response schema, validation, error code, authentication, RBAC/scope, pagination, transaction và idempotency.

| Service | Contract cần thống nhất |
|---|---|
| sessionService / branchService | Đăng nhập, refresh/logout, session, danh mục chi nhánh, scope, Staff Assignment |
| memberService | GET/POST/PATCH members; detail gồm card, memberships, trial, freeze, history |
| checkinService | POST check-ins, checkout; GET open sessions / scan logs; error reason and device |
| appointmentService | GET slots/schedule, POST hold/confirm/cancel/reschedule, history, hold expiry, concurrency |
| invoiceService | Draft/create/issue/cancel; lines, discount, redeem quote, settle and payment methods; partial payment / reconciliation |
| manualReviewService | List PENDING_REVIEW/VERIFIED/REJECTED/RESOLVED; evidence and verify by branch manager; link valid Payment or external resolution, provider idempotency (BR169–172) |
| refundService | Create refund note/lines, decision, allocation across payment(s), refund execution and reversal |
| loyaltyService | Account, point transactions, 12 months spend, tier history/rules, expiry and redemption |
| staffService | Staff list/profile/assignment transfer, salary and leave authorization |
| Commission | Period, policy, historical assignment, record and adjustment |
| inventoryService | Products, stocks, receipt, transfer approve/receive, adjustments, read-only ledger |
| reportService | Dashboard branch/company, occupancy, sales, member, trainer, inventory, pagination and range |

**Integration note (Review 2):** global `apiClient.snapshot()` đã bỏ. `App` chỉ lấy session. Page gọi `list/getById/account/dashboard` của domain service với scope/filters. Lớp `Resource` xử lý tải, lỗi, hủy response cũ bằng request sequence và refetch sau mutation. Mock adapters đang dùng `query/mutate` nội bộ; thay phần triển khai theo contract HTTP khi Duy cung cấp. Member list đã có server-style pagination; các table nhỏ khác còn phân trang cục bộ DTO, cần chốt pagination server trước khi nối dữ liệu lớn. Không đưa DB snapshot ra browser.
