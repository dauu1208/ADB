# FITLIFE HUB 0.3.0 — Kết quả kiểm thử Review 2

## Môi trường và phạm vi
- Chromium headless, Playwright Python, viewport desktop 1440×1000, mobile 390×844, Asia/Ho_Chi_Minh. Clock kiểm thử đặt 10:00 theo giờ Việt Nam. Dữ liệu mock, không dùng SQL/API thật.
- `node scripts/build-offline.cjs`: xuất bundle preview từ TSX, React UMD offline 16; source Vite khai báo React 18.
- Kiểm tra TypeScript với shim React tạm, strict nhưng tắt noImplicitAny: không báo lỗi. Không tương đương build Vite chính thức.
- `npm install`: FAIL môi trường mạng DNS EAI_AGAIN registry.npmjs.org. Chưa xác nhận `npm run build` và type definitions React thật. Không đánh dấu đạt checklist build chính thức.

## Kết quả Chromium
| Ca | Kết quả |
|---|---|
| Điều hướng 13 menu | PASS |
| Member service: lọc, chi tiết, Platinum, chi nhánh check-in gần nhất | PASS |
| Phân trang Member tại service | PASS |
| Số điện thoại trùng báo cạnh field, hội viên mới SILVER và lịch sử SILVER | PASS |
| Báo cáo riêng, HLV no-show/đánh giá, ít quay lại, kho | PASS |
| Manual Review VERIFIED không tăng tiền Invoice | PASS |
| Trial giữ chỗ, xác nhận, hủy đúng hạn trả lượt | PASS |
| Tranh slot và hết hạn giữ Trial, tải lại trả lượt | PASS |
| Check-in bị từ chối có lý do | PASS |
| Invoice phát hành, thanh toán một phần, thất bại, tất toán CARD | PASS |
| Refund duyệt và thực hoàn | PASS |
| Nhập kho duyệt và Stock Ledger | PASS |
| Điều chuyển kho nguồn/đích hoàn tất | PASS |
| Lỗi tải dữ liệu và thử lại | PASS |
| Responsive mobile, menu role Member | PASS |
| Modal trong sandbox iframe allow-scripts allow-forms, không allow-modals | PASS (chạy riêng) |

Không có JS pageerror trong smoke/regression đã hoàn thành. Test iframe ban đầu timeout tại Reset mock; chạy lại riêng đã PASS. 37 PNG chụp trực tiếp từ các ca thử, không phải bằng chứng SQL/Backend. Không tuyên bố tất cả 223 BR đã qua kiểm thử.

## Chạy lại
`pip install playwright` rồi `python -m playwright install chromium` nếu chưa có browser. Có thể đặt biến CHROMIUM_PATH nếu dùng Chromium cài sẵn.

```
python tests/smoke_review2.py
python tests/regression_review2.py
python tests/iframe_check.py
```

Các script dùng Playwright có hỗ trợ page.clock. Chạy từ thư mục project. Kết quả ảnh được ghi vào `docs/screenshots/`. Các test dùng bản preview đã bundle; sau khi sửa source phải tạo lại bundle hoặc kiểm thử tương đương trên dev server.
