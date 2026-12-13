# Mapping sơ bộ UI DTO ↔ RDM v4 Final

Nguồn chính: `FITLIFE_Full_RDM_v4_Final.pdf` (9 trang), đối chiếu với BR v4. ZIP còn có bản RDM drawio và hai sơ đồ ERD; ưu tiên PDF có nhãn RDM Final cho tên bảng/cột, không tự chọn hoặc sửa sơ đồ ERD. Cần DDL/Spec được nghiệm thu để chốt datatype/NULL/UQ và contract. Không thêm bảng tùy ý từ frontend DTO.

| UI DTO / màn hình | RDM và trường chính (không phải schema đầy đủ) | Chú ý tích hợp |
|---|---|---|
| branch | BRANCH.BranchID, BranchName, OpeningTime, ClosingTime, Status, ClosureStartAt, PlannedReopenAt; BRANCH_SERVICE, BRANCH_CAPACITY | Dùng BranchID thực; capacity theo effective interval. |
| staff, assignments | STAFF.StaffID, STAFF_ASSIGNMENT.AssignmentID, StartTime, EndTime, StaffID, PositionID, BranchID, DecisionID | HR_DECISION và audit không gộp vào Staff hiện hành. |
| member, membership | MEMBER, MEMBER_CARD, MEMBERSHIP, PACKAGE, PACKAGE_LINE, TRIAL_SESSION, FREEZE | Membership liên kết (InvoiceID,InDetailID) của PACKAGE_LINE; trial tách riêng. |
| loyalty | LOYALTY_ACCOUNT.AccountID, MemberID, PointsBalance, Spend12m; TIER_RULE, POINT_TRANSACTION, MONTHLY_SPENDING, TIER_HISTORY | AccountID không thay MemberID. Lô điểm và TransID thực khi API sẵn sàng. |
| check-in | CHECK_IN, SCAN_LOG, ACCESS_DEVICE | Tách event quét và phiên; chỉ phiên hợp lệ mới mở. |
| PT | COACH_SCHEDULE, PT_SLOT.SlotID, SlotStatus, PT_APPOINTMENT.AppointmentID, APPOINTMENT_HISTORY | Slot OPEN/CLOSED khác appointment HELD/BOOKED/COMPLETED/CANCELLED/NO_SHOW; projection hiện tại cần thay bằng entity riêng. |
| Invoice (RDM tr. 6) | INVOICE.InvoiceID, InvoiceCode, CreatedAt, IssuedAt, DueAt, SettledAt, Status, CollectionClosedAt, TierRateSnapshot, TierMultiplierSnapshot, SalesAssignmentID, SnapshotTierID | `id`, `code`, `date`, `issuedAt`, `dueAt`, `settledAt`, `collectionClosedAt`, `tierRateSnapshot`... là DTO. Tier rate trong UI dùng phần trăm, backend thống nhất dạng tỷ lệ. |
| InvoiceLine (tr. 6–7) | INVOICE_DETAIL(InvoiceID,InDetailID): ItemKind, Quantity, UnitPrice, LineDiscount, AllocatedOrderDiscount, AllocatedPointsDiscount, SalesRateSnapshot, SalesFixedSnapshot, SalesPolicyID; PACKAGE_LINE; PRODUCT_LINE | `netCashLine` là giá trị dẫn xuất; PackageLine/ ProductLine phân biệt subtype. Không coi line ID độc lập là PK duy nhất của DB. |
| Discount (tr. 7) | INVOICE_DISCOUNT: DiscountID, DiscountKind, Amount, Reason, AppliedOrder, RateSnapshot, InvoiceID, TierID, PointsTxnID, ApprovedByStaffID | TIER/FIXED/POINTS; không dùng ORDER_DISCOUNT hay INVOICE_ADJUSTMENT cũ. |
| Payment (tr. 7–8) | PAYMENT.PaymentID, Method, Amount, Status, CreatedAt, PaidAt, FailureReason, InvoiceID, ProcessedBranchID, ProcessedByStaffID, TransRefID; CASH_PAYMENT.CashReceived/ChangeGiven, VNPAY_PAYMENT.TxnRef/ExpiresAt, CARD_PAYMENT.TxnRef/CardLast; MANUAL_REVIEW_PAYMENT | UI DTO dùng optional fields theo method; RDM giữ subtype và FK/unique. |
| Refund (tr. 8) | REFUND_NOTE(RefundID,InvoiceID), Purpose, Amount, Status, ProcessingBranchID, RequestedByStaffID, ApprovedByStaffID; REFUND_LINE.RefundLineID, RefundAmount, ReturnQty, RestockResult, GoodsReceivedAt, BenefitsRevokedAt, InvoiceID, RefundID, InDetailID; REFUND_PAYMENT_ALLOCATION.AllocationID, PaymentID, RefundID, InvoiceID, Amount, Status, RefundMethod, TxnRef | Note độc lập liên kết Invoice; composite FK cùng Invoice, allocation FIFO về Payment. UI mock một line/Note, chưa có từng AllocationID thực. |
| Kho (tr. 8–9) | PRODUCT, STOCK(BranchID,ProductID), STOCK_LEDGER.TransactionType, QuantityChange, SourceEntity, SourceRecordKey, SourceEventKey, StockID; STOCK_TRANSFER.FromStockID, ToStockID, Quantity, GoodReceivedQty, DamagedReceivedQty, MissingQty, Status; STOCK_RECEIPT.TransferID, GoodQty, DamagedQty, StockID; STOCK_ADJUSTMENT | `onHand/reserved/damaged` là projection; ledger chỉ đọc, không thêm StockIssue; receipt và transfer có ID riêng ở DB. |
| Hoa hồng | COMMISSION_POLICY, COMMISSION_PERIOD, COMMISSION_RECORD, STAFF_ASSIGNMENT | Không áp policy mặc định chưa được duyệt. |

Các trường/khóa còn thiếu không được xem là bảng/cột mới. Cần bổ sung mapping API chi tiết trước nghiệm thu tích hợp.

## Review 2: thêm read projections và types
- `MemberListRow.lastBranchId/lastCheckinAt`: dẫn xuất từ CHECK_IN hợp lệ có MAX(CheckInTime); không phải cột lưu mới trên MEMBER. Nếu chưa check-in, hiển thị chưa có và tách branch đăng ký.
- `TrialSession`: khóa ghép memberId/trialNo (1/2), status UNUSED/HELD/USED/LOST, trialDate/hasPT nullable theo BR095/140. `revokedAt` là dữ liệu mô phỏng sự kiện nguồn để kiểm tra thu hồi, không phải cột đề xuất bổ sung SQL.
- `CoachSchedule`: DTO từ COACH_SCHEDULE; `PTOutcome` là read projection PT_APPOINTMENT + SESSION_REVIEW + thông tin lịch, không phải thực thể mới.
- `ManualReviewPayment`: DTO tương ứng MANUAL_REVIEW_PAYMENT, provider/transRefId/amount/receivedAt/reason/evidence/status/reviewer; không tạo giao dịch tiền tự động từ VERIFIED.
- `Invoice.status`: enum theo BR148, PAID với `settledAt` riêng. `successAt` trên allocation mock phục vụ lọc doanh thu hoàn theo thời điểm thành công, mapping chính xác chờ DDL/API.
- `Member`, `Membership`, `Checkin`, `Slot`, `Invoice`, `Payment`, `PointTx` và các DTO khác được định nghĩa trong file types theo domain; `common.ts` re-export và định nghĩa `Scope`, `PageParams`, mock store shape. UI không nhận mock store.
