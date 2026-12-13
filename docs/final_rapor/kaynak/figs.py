import json, sys, datetime, base64
F=sys.argv[1]; D=json.load(open(F+'/data.json'))
BLUE='#257de0'; ORANGE='#f47230'; INK='#191919'; MUTED='#666666'; GRID='#e6e8eb'
CSS="body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#191919}"
def page(name,w,h,body):
    open(f"{F}/fig/{name}.html","w").write(f"<!doctype html><html><head><meta charset='utf-8'><style>{CSS}</style></head><body><div id='c' style='width:{w}px;height:{h}px;position:relative'>{body}</div></body></html>")

# ---------- Fig 1: architecture
def box(x,y,w,h,title,lines,fill,stroke,owner):
    s=f"<rect x='{x}' y='{y}' width='{w}' height='{h}' rx='8' fill='{fill}' stroke='{stroke}' stroke-width='1.5'/>"
    s+=f"<text x='{x+12}' y='{y+22}' font-size='14' font-weight='700' fill='{INK}'>{title}</text>"
    for i,l in enumerate(lines): s+=f"<text x='{x+12}' y='{y+42+i*17}' font-size='12' fill='{INK}'>{l}</text>"
    s+=f"<text x='{x+w-10}' y='{y+h-9}' font-size='11' text-anchor='end' fill='{MUTED}' font-style='italic'>{owner}</text>"
    return s
def arrow(x1,y1,x2,y2,label='',dy=-6):
    s=f"<line x1='{x1}' y1='{y1}' x2='{x2}' y2='{y2}' stroke='{INK}' stroke-width='1.6' marker-end='url(#a)'/>"
    if label: s+=f"<text x='{(x1+x2)/2}' y='{(y1+y2)/2+dy}' font-size='11' text-anchor='middle' fill='{INK}'>{label}</text>"
    return s
defs="<defs><marker id='a' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto-start-reverse'><path d='M0,0 L10,5 L0,10 z' fill='#191919'/></marker></defs>"
HW=('#eef5fd','#257de0'); FW=('#fff3ec','#f47230'); SW=('#e9f8f4','#00a888'); TL=('#f3f3f3','#999999')
svg=f"<svg width='960' height='470' xmlns='http://www.w3.org/2000/svg'>{defs}"
svg+=f"<text x='20' y='24' font-size='13' fill='{MUTED}'>Hardware (blue) · Embedded firmware (orange) · User-facing software (green) · Offline validation (grey)</text>"
svg+=box(20,50,210,120,'MAX30102 sensor',['Red 660 nm + IR 880 nm LEDs','Photodiode, 18-bit ADC','100 Hz, average of 4','On a soft finger strap'],*HW,'EE role + BME')
svg+=box(20,230,210,120,'ESP32 DevKit V1',['Dual-core MCU, 2.4 GHz Wi-Fi','5 V USB in, 3.3 V to sensor','I²C master (GPIO 21/22)'],*HW,'EE role')
svg+=box(290,50,230,120,'Core 1: sensor task',['Reads FIFO every 38 ms','(≈26 samples/s per channel)','Writes ring buffer','7,800 samples ≈ 5 min (91 KiB)'],*FW,'CE')
svg+=box(290,230,230,120,'Core 0: upload task',['Best-RSSI known network (×3)','Batches ≤ 260 samples, retry','Reconnect without reboot','30 s task watchdog'],*FW,'CE')
svg+=box(590,50,350,150,'Server: Python FastAPI + SQLite',['Stores samples per device and user','Live: finger, quality, SpO₂, heart rate','Night: per-second SpO₂ → cleaning →','  baseline → events → ODI3/ODI4','Risk: ODI3 + STOP-Bang → low/attention/important'],*SW,'CE + BME')
svg+=box(590,250,350,130,'Web interface (browser / Android WebView)',['Signal card, night mode, breath-hold test','Morning report, 14-night trend, FAQ','Doctor printout, STOP-Bang, profile','Consent, JSON export, deletion'],*SW,'CE + BME')
svg+=box(590,400,350,58,'Validation tools (offline)',['Synthetic nights · UCDDB evaluation'],*TL,'CE + BME')
svg+=arrow(125,170,125,228,'')+f"<text x='135' y='204' font-size='11' fill='{INK}'>I1 · I²C (red, IR)</text>"
svg+=arrow(232,110,288,110,'')
svg+=arrow(405,170,405,228,'ring buffer',dy=4).replace("text-anchor='middle'","text-anchor='start'").replace(f"x='405.0'","x='412'")
svg+=arrow(522,290,588,150,'')+f"<text x='290' y='372' font-size='11' fill='{INK}'>I2 (arrow to server) · Wi-Fi 2.4 GHz, HTTP POST</text><text x='290' y='386' font-size='11' fill='{INK}'>/api/samples, JSON batch + device key</text>"
svg+=arrow(765,202,765,248,'')+arrow(752,248,752,204,'')+f"<text x='775' y='230' font-size='11' fill='{INK}'>I3 · HTTP + JSON API</text>"
svg+=f"<line x1='765' y1='398' x2='765' y2='382' stroke='{INK}' stroke-dasharray='4 3'/><text x='775' y='394' font-size='11' fill='{MUTED}'>same algorithm code</text>"
svg+=f"<text x='20' y='400' font-size='11' fill='{MUTED}'>I4 · USB serial: flashing and debugging only</text>"
svg+=f"<text x='20' y='416' font-size='11' fill='{MUTED}'>All data stays on the user's own laptop; no cloud service.</text>"
svg+="</svg>"
page('fig1_arch',960,470,svg)

# ---------- Fig 2: wiring
svg=f"<svg width='760' height='330' xmlns='http://www.w3.org/2000/svg'>"
svg+=f"<rect x='40' y='60' width='200' height='230' rx='8' fill='#eef5fd' stroke='{BLUE}' stroke-width='1.5'/><text x='140' y='88' text-anchor='middle' font-size='15' font-weight='700'>MAX30102 module</text>"
svg+=f"<rect x='480' y='40' width='240' height='250' rx='8' fill='#eef5fd' stroke='{BLUE}' stroke-width='1.5'/><text x='600' y='68' text-anchor='middle' font-size='15' font-weight='700'>ESP32 DevKit V1</text>"
pins=[('VIN','3V3','#d03b3b','3.3 V supply'),('GND','GND','#191919','Ground'),('SDA','GPIO 21','#257de0','I²C data'),('SCL','GPIO 22','#00a888','I²C clock'),('INT','—','#999999','not used (polled)')]
for i,(a,b,c,lab) in enumerate(pins):
    y=118+i*30
    svg+=f"<circle cx='240' cy='{y}' r='4' fill='{c}'/><text x='228' y='{y+4}' text-anchor='end' font-size='13'>{a}</text>"
    if b!='—':
        svg+=f"<line x1='244' y1='{y}' x2='476' y2='{y}' stroke='{c}' stroke-width='2.5'/><circle cx='480' cy='{y}' r='4' fill='{c}'/><text x='492' y='{y+4}' font-size='13'>{b}</text>"
        svg+=f"<text x='360' y='{y-5}' text-anchor='middle' font-size='11' fill='{MUTED}'>{lab}</text>"
    else:
        svg+=f"<line x1='244' y1='{y}' x2='300' y2='{y}' stroke='{c}' stroke-width='2' stroke-dasharray='4 3'/><text x='308' y='{y+4}' font-size='11' fill='{MUTED}'>{lab}</text>"
svg+=f"<text x='140' y='278' text-anchor='middle' font-size='11' fill='{MUTED}'>on-board 1.8 V regulator + I²C pull-ups</text>"
svg+=f"<text x='600' y='275' text-anchor='middle' font-size='11' fill='{MUTED}'>USB 5 V in → on-board 3.3 V regulator</text>"
svg+=f"<line x1='600' y1='290' x2='600' y2='315' stroke='{INK}' stroke-width='1.5'/><text x='590' y='318' text-anchor='end' font-size='12'>USB cable → 5 V adapter or laptop</text>"
svg+="</svg>"
page('fig2_wiring',760,330,svg)

# ---------- Fig 3: firmware flowchart
def fb(x,y,w,h,t,fill,stroke,shape='rect'):
    lines=t.split('|')
    s=f"<rect x='{x}' y='{y}' width='{w}' height='{h}' rx='{h/2 if shape=='pill' else 6}' fill='{fill}' stroke='{stroke}' stroke-width='1.4'/>"
    for i,l in enumerate(lines): s+=f"<text x='{x+w/2}' y='{y+h/2+4+(i-(len(lines)-1)/2)*15}' text-anchor='middle' font-size='12'>{l}</text>"
    return s
def dia(cx,cy,w,h,t):
    lines=t.split('|')
    s=f"<polygon points='{cx},{cy-h/2} {cx+w/2},{cy} {cx},{cy+h/2} {cx-w/2},{cy}' fill='#fff8e6' stroke='#d28e05' stroke-width='1.4'/>"
    for i,l in enumerate(lines): s+=f"<text x='{cx}' y='{cy+4+(i-(len(lines)-1)/2)*14}' text-anchor='middle' font-size='11.5'>{l}</text>"
    return s
O=('#fff3ec',ORANGE)
svg=f"<svg width='900' height='560' xmlns='http://www.w3.org/2000/svg'>{defs}"
svg+=fb(330,10,240,40,'Power on: setup()',*O,'pill')
svg+=fb(300,70,300,50,'Init sensor (LED 12 mA, 100 Hz, avg 4,|411 µs, 16384 range); watchdog 30 s',*O)
svg+=fb(300,140,300,40,'Start tasks on two cores',*O)
svg+=arrow(450,50,450,68)+arrow(450,120,450,138)
svg+=arrow(450,180,220,198)+arrow(450,180,680,198)
svg+=f"<text x='120' y='216' font-size='13' font-weight='700'>Core 1 · sensor task (loop)</text><text x='590' y='216' font-size='13' font-weight='700'>Core 0 · upload task</text>"
svg+=fb(90,225,260,40,'Every 38 ms: read red + IR from FIFO',*O)
svg+=fb(90,290,260,40,'Write (time, red, IR) to ring buffer',*O)
svg+=dia(220,375,240,62,'Buffer full|(7,800 samples)?')
svg+=fb(90,440,260,40,'Overwrite oldest sample',*O)
svg+=arrow(220,265,220,288)+arrow(220,330,220,343)+arrow(220,406,220,438)+f"<text x='228' y='425' font-size='11'>yes</text>"
svg+=f"<path d='M340,375 L380,375 L380,245 L352,245' fill='none' stroke='{INK}' stroke-width='1.6' marker-end='url(#a)'/><text x='350' y='368' font-size='11'>no</text>"
svg+=f"<path d='M90,460 L60,460 L60,245 L88,245' fill='none' stroke='{INK}' stroke-width='1.6' marker-end='url(#a)'/>"
svg+=dia(680,255,250,62,'Wi-Fi connected?')
svg+=fb(560,320,240,48,'Scan, join best known network|(by RSSI); retry every 60 s, no reboot',*O)
svg+=dia(680,420,250,62,'Samples waiting?')
svg+=fb(560,480,240,48,'POST batch ≤ 260 samples;|on HTTP 200 advance read pointer',*O)
svg+=arrow(680,286,680,318)+f"<text x='688' y='305' font-size='11'>no</text>"
svg+=f"<path d='M805,255 L850,255 L850,420 L807,420' fill='none' stroke='{INK}' stroke-width='1.6' marker-end='url(#a)'/><text x='812' y='248' font-size='11'>yes</text>"
svg+=arrow(680,451,680,478)+f"<text x='688' y='468' font-size='11'>yes</text>"
svg+=f"<path d='M555,420 L520,420' fill='none' stroke='{INK}' stroke-width='1.6'/><text x='522' y='412' font-size='11'>no: wait</text>"
svg+=f"<path d='M560,504 L520,504 L520,255 L553,255' fill='none' stroke='{INK}' stroke-width='1.6' marker-end='url(#a)'/>"
svg+=f"<path d='M560,344 L520,344' fill='none' stroke='{INK}' stroke-width='1.6'/>"
svg+=f"<text x='470' y='550' font-size='11' fill='{MUTED}'>Watchdog is fed every loop; a hang longer than 30 s restarts the board.</text>"
svg+="</svg>"
page('fig3_flow',900,560,svg)

# ---------- Fig 4: screens composite
imgs=''
for n,cap in [('home','(a) Home: sensor status and start'),('report','(b) Morning report: overall result'),('report2','(c) Report: SpO₂ and heart-rate charts'),('breath','(d) Guided breath-hold test')]:
    b64=base64.b64encode(open(f"{F}/shots/{n}.png",'rb').read()).decode()
    imgs+=f"<div style='display:inline-block;width:225px;margin:0 6px;vertical-align:top;text-align:center'><img src='data:image/png;base64,{b64}' style='width:225px;border:1px solid #ccd;border-radius:6px'><div style='font-size:12px;margin-top:6px'>{cap}</div></div>"
page('fig4_screens',960,500,imgs)

# ---------- line chart helper
def linechart(name,w,h,series_list,xr,yr,xticks,yticks,xlabel,ylabel,extra='',refs=()):
    L,R,T,B=56,20,16,42
    X=lambda v:L+(v-xr[0])/(xr[1]-xr[0])*(w-L-R); Y=lambda v:T+(yr[1]-v)/(yr[1]-yr[0])*(h-T-B)
    s=f"<svg width='{w}' height='{h}' xmlns='http://www.w3.org/2000/svg'>"
    for v,l in yticks: s+=f"<line x1='{L}' x2='{w-R}' y1='{Y(v)}' y2='{Y(v)}' stroke='{GRID}'/><text x='{L-6}' y='{Y(v)+4}' text-anchor='end' font-size='11' fill='{MUTED}'>{l}</text>"
    for v,l in xticks: s+=f"<text x='{X(v)}' y='{h-B+16}' text-anchor='middle' font-size='11' fill='{MUTED}'>{l}</text>"
    s+=extra(X,Y) if callable(extra) else ''
    for pts,color,wd in series_list:
        d='';pen=False
        for x,y in pts:
            if y is None: pen=False; continue
            d+=('L' if pen else 'M')+f"{X(x):.1f},{Y(y):.1f}"; pen=True
        s+=f"<path d='{d}' fill='none' stroke='{color}' stroke-width='{wd}' stroke-linejoin='round'/>"
    s+=f"<line x1='{L}' x2='{w-R}' y1='{h-B}' y2='{h-B}' stroke='#bbb'/>"
    s+=f"<text x='{(L+w-R)/2}' y='{h-6}' text-anchor='middle' font-size='11.5' fill='{INK}'>{xlabel}</text>"
    s+=f"<text transform='translate(14,{(T+h-B)/2}) rotate(-90)' text-anchor='middle' font-size='11.5' fill='{INK}'>{ylabel}</text>"
    return s+"</svg>"

# ---------- Fig 6: night 7 (two panels, shared x)
n=D['night']; st=n['step']; t0=D['start']/1000
hrs=lambda i:(t0+i*st)/3600
def tickhours():
    out=[];start=datetime.datetime.fromtimestamp(t0)
    h=start.replace(minute=0,second=0)+datetime.timedelta(hours=1)
    end=t0+len(n['spo2'])*st
    while h.timestamp()<end: out.append((h.timestamp()/3600,h.strftime('%H:%M'))); h+=datetime.timedelta(hours=1)
    return out
xr=(t0/3600,(t0+len(n['spo2'])*st)/3600)
sp=[(hrs(i),v) for i,v in enumerate(n['spo2'])]; bl=[(hrs(i),v) for i,v in enumerate(n['baseline'])]
hr=[(hrs(i),v) for i,v in enumerate(n['hr'])]
ref90=lambda X,Y:f"<line x1='{X(xr[0])}' x2='{X(xr[1])}' y1='{Y(90)}' y2='{Y(90)}' stroke='#dc3c3d' stroke-dasharray='5 4'/><text x='{X(xr[1])-4}' y='{Y(90)-5}' text-anchor='end' font-size='11' fill='{INK}'>90% reference</text>"
c1=linechart('x',900,250,[(sp,BLUE,1.1),(bl,'#7a7a7a',1.6)],xr,(86,101),tickhours(),[(v,str(v)) for v in (88,90,92,94,96,98,100)],'','SpO₂ (%)',ref90)
c2=linechart('x',900,190,[(hr,ORANGE,1.1)],xr,(40,120),tickhours(),[(v,str(v)) for v in (40,60,80,100,120)],'Local time, 6–7 December 2026','Heart rate (bpm)')
leg=f"<div style='font-size:12px;margin:0 0 4px 56px'><span style='display:inline-block;width:18px;height:3px;background:{BLUE};vertical-align:middle'></span> SpO₂ (5-s median, minimum per 3 s) &nbsp; <span style='display:inline-block;width:18px;height:3px;background:#7a7a7a;vertical-align:middle'></span> personal baseline (90th percentile of previous 2 min) &nbsp; <span style='display:inline-block;width:18px;height:3px;background:{ORANGE};vertical-align:middle'></span> heart rate</div>"
page('fig6_night',900,470,leg+c1+c2)

# ---------- Fig 7: breath-hold bars (all attempts)
att=[('1','3 Dec','?',3.8),('2','9 Dec','inhale',0.6),('3','9 Dec','inhale',0.7),('4','9 Dec','?',None),('5','9 Dec','exhale',3.0),('6','9 Dec','exhale',6.2),('7','9 Dec','exhale',6.0),('8','9 Dec','exhale',8.0),('9','9 Dec','exhale',1.1),('10','9 Dec','exhale',2.0)]
w,h=900,330;L,R,T,B=56,20,20,70
bw=(w-L-R)/len(att)
Y=lambda v:T+(9-v)/9*(h-T-B)
s=f"<svg width='{w}' height='{h}' xmlns='http://www.w3.org/2000/svg'>"
for v in range(0,10,1):
    s+=f"<line x1='{L}' x2='{w-R}' y1='{Y(v)}' y2='{Y(v)}' stroke='{GRID}'/><text x='{L-6}' y='{Y(v)+4}' text-anchor='end' font-size='11' fill='{MUTED}'>{v}</text>"
for i,(k,d,m,v) in enumerate(att):
    x=L+i*bw+bw*0.2; bwid=bw*0.6
    if v is None:
        s+=f"<text x='{x+bwid/2}' y='{Y(0)-8}' text-anchor='middle' font-size='11' fill='{MUTED}'>no value</text><text x='{x+bwid/2}' y='{Y(0)-22}' text-anchor='middle' font-size='11' fill='{MUTED}'>deleted,</text>"
    else:
        col=BLUE if v>=3 else '#9dc8f7'
        top=Y(v);r=4
        s+=f"<path d='M{x},{Y(0)} L{x},{top+r} Q{x},{top} {x+r},{top} L{x+bwid-r},{top} Q{x+bwid},{top} {x+bwid},{top+r} L{x+bwid},{Y(0)} Z' fill='{col}'/>"
        s+=f"<text x='{x+bwid/2}' y='{top-6}' text-anchor='middle' font-size='12' fill='{INK}'>{v}{'*' if k=='8' else ''}</text>"
    s+=f"<text x='{x+bwid/2}' y='{h-B+16}' text-anchor='middle' font-size='12' fill='{INK}'>#{k}</text><text x='{x+bwid/2}' y='{h-B+31}' text-anchor='middle' font-size='11' fill='{MUTED}'>{m}</text><text x='{x+bwid/2}' y='{h-B+45}' text-anchor='middle' font-size='11' fill='{MUTED}'>{d}</text>"
s+=f"<line x1='{L}' x2='{w-R}' y1='{Y(3)}' y2='{Y(3)}' stroke='#dc3c3d' stroke-dasharray='5 4' stroke-width='1.5'/><text x='{w-R-4}' y='{Y(3)-6}' text-anchor='end' font-size='11.5' fill='{INK}'>detection threshold: 3 points</text>"
s+=f"<line x1='{L}' x2='{w-R}' y1='{Y(0)}' y2='{Y(0)}' stroke='#bbb'/>"
s+=f"<text transform='translate(14,{(T+h-B)/2}) rotate(-90)' text-anchor='middle' font-size='11.5'>Drop from baseline (SpO₂ points)</text>"
s+=f"<text x='{L}' y='{h-4}' font-size='11' fill='{MUTED}'>Method: inhale = hold after a deep breath; exhale = breathe out normally, then hold; ? = not recorded. * after motion-artifact filter (raw 15.5).</text></svg>"
page('fig7_breath',w,h,s)

# ---------- Fig 8: breath series tests 6 and 9
b=D['breath']
s6=[(x,y) for x,y in b['6']]; s9=[(x,y) for x,y in b['9']]
shade=lambda X,Y:f"<rect x='{X(20)}' y='16' width='{X(42)-X(20)}' height='{Y(92)-16}' fill='#f3f3f3'/><text x='{X(21)}' y='30' font-size='11' fill='{MUTED}'>breath held (≈20–42 s, test 6)</text>"
c=linechart('x',900,300,[(s6,BLUE,2),(s9,ORANGE,2)],(0,95),(92,104),[(v,str(v)) for v in range(0,100,10)],[(v,str(v)) for v in range(92,105,2)],'Seconds from start of test','SpO₂ (%, not clipped at 100)',shade)
leg=f"<div style='font-size:12px;margin:0 0 4px 56px'><span style='display:inline-block;width:18px;height:3px;background:{BLUE};vertical-align:middle'></span> Test 6 (detected, drop 6.2) &nbsp; <span style='display:inline-block;width:18px;height:3px;background:{ORANGE};vertical-align:middle'></span> Test 9 (not detected, drop 1.1)</div>"
page('fig8_breath_series',900,325,leg+c)

# ---------- Fig 9: UCDDB scatter from A2
sv=open('/Users/ozgeguher/Desktop/uyku-apnesi/docs/odev_kaynak/scatter.svg').read()
page('fig9_ucddb',760,430,sv)
print('ok')
