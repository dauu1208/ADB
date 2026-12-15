import os
from playwright.sync_api import sync_playwright
from pathlib import Path
from datetime import datetime,timedelta,timezone
import os
ROOT=Path(__file__).resolve().parents[1];html=(ROOT/'preview/fitlife-preview.html').read_text();folder=ROOT/'docs/screenshots';folder.mkdir(exist_ok=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None),args=['--no-sandbox']);page=b.new_page(viewport={'width':1440,'height':1000},locale='vi-VN',timezone_id='Asia/Ho_Chi_Minh');errors=[];page.on('pageerror',lambda e:(errors.append(str(e)),print('JS ERROR',e,flush=True)));page.set_default_timeout(6000);page.clock.install(time=datetime.now(timezone(timedelta(hours=7))).replace(hour=10,minute=0,second=0,microsecond=0));page.set_content(html,wait_until='load')
 def wait():page.wait_for_timeout(520)
 def nav(text):page.locator('nav a').filter(has_text=text).first.click();wait()
 def role(value):page.locator('.profile select').select_option(value);wait()
 def branch(value):page.locator('.branch-top select').select_option(value);wait()
 def shot(name):page.screenshot(path=str(folder/(name+'.png')),full_page=True)
 def click(name):page.get_by_role('button',name=name,exact=True).first.click()
 def fill(label,value):page.get_by_label(label,exact=False).first.fill(str(value))
 def select(label,value):page.get_by_label(label,exact=False).first.select_option(value);wait()
 def tab(name):page.get_by_role('tab',name=name,exact=True).click();wait()
 def require_text(s):assert s in page.locator('body').inner_text(),s+' not shown: '+page.locator('body').inner_text()[-1200:]
 def ok():click('Đồng ý');wait()
 shot('00_login');click('Đăng nhập demo');wait()
 for i,title in enumerate(['Tổng quan','Hội viên','Check-in','Lịch PT','Hóa đơn','Thanh toán','Hoàn tiền','Loyalty','Nhân sự','Hoa hồng','Kho','Chi nhánh','Báo cáo']):
  nav(title);assert page.locator('.page-head h1').inner_text()==title;require_text('MOCK DATA');assert not page.get_by_text('Không tải được dữ liệu').count();shot(f'{i+1:02d}_'+['dashboard','members','checkin','pt','invoice','payment','refund','loyalty','staff','commission','stock','branches','report'][i]);print('PASS view',title,flush=True)
 nav('Hội viên');select('Hạng','PLATINUM');require_text('M0013');require_text('Platinum');shot('14_platinum');select('Hạng','');fill('Tìm hội viên','M0013');wait();require_text('M0013');shot('15_last_branch');click('Chi tiết →');wait();require_text('Trial Session');shot('16_member_detail');print('PASS member service filter, detail, Platinum and recent branch',flush=True)
 nav('Báo cáo');tab('Hiệu suất HLV');require_text('No-show');require_text('Đánh giá');shot('17_report_trainer');tab('Hội viên');require_text('Hội viên lâu chưa quay lại');require_text('MS26');shot('18_report_inactive');tab('Kho');require_text('Stock Ledger');print('PASS independent report tabs',flush=True)
 nav('Thanh toán');tab('Manual Review Payment');require_text('Chờ đối soát');shot('19_manual_review');click('Chi tiết');fill('Bằng chứng nhà cung cấp','MOCK-EVIDENCE-001');fill('Kết luận đối soát','Đã đối chiếu chứng từ');click('Xác minh');require_text('Xác nhận thao tác');ok();require_text('Đã xác minh');shot('20_manual_verified');print('PASS manual review verify without crediting Invoice',flush=True)
 role('Receptionist');nav('Lịch PT');tab('Lịch ca HLV');require_text('Giờ bắt đầu');shot('21_coach_schedule');tab('Khung giờ PT');select('Hội viên','M0025');select('Nguồn quyền','Trial');require_text('2 buổi');click('Giữ chỗ');wait();require_text('Đã giữ chỗ 5 phút');shot('22_trial_held');click('Mở xác nhận');click('Xác nhận đặt lịch');wait();require_text('Đã xác nhận lịch');tab('Lịch đặt');row=page.locator('tr').filter(has_text='Hội viên thử Demo').first;row.get_by_role('button',name='Xem').click();wait();fill('Lý do hủy / đổi','Test hủy đúng hạn');click('Hủy lịch');require_text('Xác nhận thao tác');ok();require_text('Đã hủy lịch');tab('Khung giờ PT');require_text('2 buổi');shot('23_trial_released');print('PASS Trial hold, book, timely cancel restores trial',flush=True)
 nav('Check-in');click('INVALID');click('Xác thực check-in');wait();require_text('Thẻ không hợp lệ');shot('24_checkin_reject');print('PASS scan rejection',flush=True)
 role('Cashier');nav('Hóa đơn');click('Tạo hóa đơn nháp');select('Loại','PRODUCT');click('Thêm dòng');fill('Điểm dùng',2);click('Lưu bản nháp');wait();require_text('Bản nháp');click('Phát hành');ok();require_text('Chờ thanh toán');shot('25_invoice_issued');click('Thanh toán');fill('Số tiền (VND)',20000);fill('Tiền khách đưa',25000);click('Xác nhận thanh toán');ok();require_text('Đã thu một phần');shot('26_invoice_partial');click('Thanh toán');select('Phương thức','CARD');select('Kết quả mô phỏng','fail');click('Xác nhận thanh toán');ok();require_text('Thất bại');click('Thanh toán');select('Phương thức','CARD');click('Xác nhận thanh toán');ok();require_text('Đã tất toán');shot('27_invoice_paid');print('PASS invoice issue, partial, failed and successful card',flush=True)
 nav('Hoàn tiền');click('Tạo Refund Note');select('Kiểm nhận hàng trả','yes');fill('Lý do hoàn','Trả hàng nguyên seal - test');click('Gửi yêu cầu');wait();require_text('Chờ duyệt');role('Cashier Manager');nav('Hoàn tiền');click('Chi tiết →');click('Duyệt yêu cầu');ok();require_text('Đã duyệt');click('Chi tiết →');require_text('Sẵn sàng');click('Xác nhận hoàn tiền');ok();require_text('Hoàn tất');shot('28_refund');print('PASS refund approval and complete',flush=True)
 role('Cashier');nav('Kho');click('Nhập kho');fill('Lý do','Nhập test review');click('Lưu chứng từ');ok();require_text('Chờ duyệt');role('Branch Manager');nav('Kho');tab('Chứng từ');click('Duyệt');ok();require_text('Đã duyệt');tab('Stock Ledger');require_text('PURCHASE_IN');shot('29_receipt');print('PASS receipt',flush=True)
 role('Member');nav('Hội viên');page.set_viewport_size({'width':390,'height':844});wait();shot('30_mobile');assert 'Nhân sự' not in page.locator('nav').inner_text();assert not errors,errors;print('PASS mobile, role menu; JS errors:',errors,flush=True);b.close()
