import os
from playwright.sync_api import sync_playwright
from pathlib import Path
from datetime import datetime,timedelta,timezone
import html as html_lib
ROOT=Path(__file__).resolve().parents[1];source=(ROOT/'preview/fitlife-preview.html').read_text();folder=ROOT/'docs/screenshots'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None),args=['--no-sandbox']);page=b.new_page(viewport={'width':1440,'height':1000},locale='vi-VN',timezone_id='Asia/Ho_Chi_Minh');errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_default_timeout(6000);page.clock.install(time=datetime.now(timezone(timedelta(hours=7))).replace(hour=10,minute=0,second=0,microsecond=0));page.set_content(source)
 def wait():page.wait_for_timeout(500)
 def nav(name):page.locator('nav a').filter(has_text=name).first.click();wait()
 def role(name):page.locator('.profile select').select_option(name);wait()
 def branch(name):page.locator('.branch-top select').select_option(name);wait()
 def click(name):page.get_by_role('button',name=name,exact=True).first.click()
 def fill(name,value):page.get_by_label(name,exact=True).first.fill(str(value))
 def sel(name,value):page.get_by_label(name,exact=True).first.select_option(value);wait()
 def tab(name):page.get_by_role('tab',name=name,exact=True).click();wait()
 def text(s):assert s in page.locator('body').inner_text(),s
 def shot(n):page.screenshot(path=str(folder/(n+'.png')),full_page=True)
 def ok():click('Đồng ý');wait()
 click('Đăng nhập demo');wait();role('Cashier');nav('Hội viên');text('1–10 / 26');click('›');wait();text('11–20 / 26');shot('31_member_page2');print('PASS server-side member pagination',flush=True)
 role('Receptionist');nav('Hội viên');click('Thêm hội viên');fill('Họ tên','Demo kiểm tra tạo mới');fill('Số điện thoại','0900000001');fill('Email','new@example.test');click('Lưu hồ sơ');wait();text('Số điện thoại đã tồn tại');shot('32_inline_validation');fill('Số điện thoại','0999999911');click('Lưu hồ sơ');wait();text('Demo kiểm tra tạo mới');text('Trial Session');nav('Loyalty');sel('Tài khoản Loyalty','M0027');text('SILVER');assert 'STANDARD' not in page.locator('body').inner_text();shot('33_new_silver');print('PASS duplicate phone inline and new SILVER history',flush=True)
 nav('Lịch PT');sel('Hội viên','M0025');sel('Nguồn quyền','Trial');click('Thử tranh slot');wait();text('Người 1: giữ chỗ thành công');text('Người 2:');shot('34_trial_collision');page.clock.fast_forward(301000);page.get_by_role('button',name='Tải lại',exact=True).click();wait();text('2 buổi');print('PASS collision and expired hold restores Trial on refresh',flush=True)
 role('Cashier');branch('B02');role('Branch Manager');branch('B02');nav('Kho');click('Điều chuyển');fill('Lý do','Điều chuyển demo review2');click('Lưu chứng từ');ok();branch('B01');tab('Chứng từ');click('Duyệt');ok();click('Xuất hàng');ok();text('Đang vận chuyển');role('Cashier');branch('B02');nav('Kho');tab('Chứng từ');click('Kiểm nhận');click('Lưu kiểm nhận');wait();# confirm if step uses modal
 if page.get_by_role('button',name='Đồng ý',exact=True).count():ok()
 text('Đã nhận');role('Branch Manager');branch('B02');nav('Kho');tab('Chứng từ');click('Duyệt phiếu nhận');ok();text('Hoàn tất');shot('35_transfer_complete');print('PASS multi-branch transfer',flush=True)
 page.get_by_role('button',name='Mô phỏng lỗi kết nối').click();wait();text('Không tải được dữ liệu');click('Thử lại');wait();text('Quản lý kho');print('PASS load failure and retry',flush=True)
 assert not errors,errors;b.close()
