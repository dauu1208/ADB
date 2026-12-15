import os
from playwright.sync_api import sync_playwright
from pathlib import Path
from datetime import datetime,timedelta,timezone
import html as html_lib
ROOT=Path(__file__).resolve().parents[1];source=(ROOT/'preview/fitlife-preview.html').read_text();folder=ROOT/'docs/screenshots'
with sync_playwright() as p:
 # isolated sandbox, allow-scripts but no allow-modals: custom confirmation must work
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None),args=['--no-sandbox']);page=b.new_page(viewport={'width':1440,'height':1000});page.set_default_timeout(8000);page.set_content('<iframe sandbox="allow-scripts allow-forms" style="width:100%;height:900px;border:0" srcdoc="'+html_lib.escape(source,quote=True)+'"></iframe>');f=page.frame_locator('iframe');f.get_by_role('button',name='Đăng nhập demo').click();page.wait_for_timeout(600);f.get_by_role('button',name='Reset mock').click();f.get_by_role('dialog',name='Xác nhận thao tác').wait_for();f.get_by_role('button',name='Đồng ý').click();page.wait_for_timeout(500);assert 'Đã reset mock' in f.locator('body').inner_text();page.screenshot(path=str(folder/'36_iframe_confirmation.png'));print('PASS custom confirmation in sandbox iframe without allow-modals',flush=True);b.close()
