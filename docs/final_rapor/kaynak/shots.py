import sys, time
from playwright.sync_api import sync_playwright
F=sys.argv[1]; tok=open(F+'/u1.tok').read().strip()
pages=[('home','index.html',None),('report','rapor.html?id=7','#next:not([hidden])'),('report2','rapor.html?id=7',None),('breath','nefes.html',None),('faq','sss.html',None),('nights','geceler.html',None),('profile','profil.html',None)]
with sync_playwright() as p:
    b=p.chromium.launch(channel="chrome")
    ctx=b.new_context(viewport={"width":390,"height":800},device_scale_factor=2)
    ctx.add_cookies([{"name":"oturum","value":tok,"domain":"localhost","path":"/"}])
    for name,url,sel in pages:
        pg=ctx.new_page(); pg.emulate_media(color_scheme="light")
        pg.add_init_script("localStorage.setItem('tema','gunduz')")
        pg.goto("http://localhost:8003/"+url)
        if sel: pg.wait_for_selector(sel,timeout=120000)
        time.sleep(3)
        if name=='report2':
            pg.wait_for_selector('canvas, svg',timeout=60000); 
            y=pg.evaluate("(()=>{const e=document.querySelector('canvas, #spo2, .chart'); return e? e.getBoundingClientRect().top+scrollY-80:900})()")
            pg.evaluate(f"window.scrollTo(0,{y})"); time.sleep(1)
        pg.screenshot(path=f"{F}/shots/{name}.png")
        pg.close()
    b.close()
