import sys,glob,os
from playwright.sync_api import sync_playwright
F=sys.argv[1]
with sync_playwright() as p:
    b=p.chromium.launch(channel="chrome"); pg=b.new_page(device_scale_factor=2.5)
    for f in sorted(glob.glob(F+'/fig/*.html')):
        pg.goto('file://'+f); pg.wait_for_timeout(300)
        pg.locator('#c').screenshot(path=f[:-5]+'.png')
    b.close()
