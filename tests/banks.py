"""Reproduce the 500-year stack, the rust toe at grazing angle and an unchanged birch control."""
import os,sys,math
from pathlib import Path
from playwright.sync_api import sync_playwright
url=(Path(__file__).resolve().parents[1]/'dist'/'Энтропия.html').as_uri()
out=Path(os.environ['ENTROPY_TESTS'])
out.mkdir(parents=True,exist_ok=True)
errs=[]
with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel='chrome',headless=True,downloads_path=str(out))
    p=chrome.new_page(viewport={"width":1250,"height":736})
    p.on("pageerror",lambda e:err(e.stack))
    def err(msg):
        errs.append(msg)
        print(msg[:512],flush=True)
    p.on("console",lambda m:err(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    p.set_default_timeout(90000)
    def shot(name):
        p.mouse.move(2,2)
        p.wait_for_timeout(225)
        p.screenshot(path=str(out/(name+'.png')))
        print(name,p.inner_text('#age'),flush=True)
        assert not errs,errs[:1]
    def seek(year):
        p.click('#when')
        for k,v in [('ty',year),('td',0),('th',0)]: p.fill('#'+k,str(v))
        p.click('#go')
    def orbit(angle,el,zoom,x=0,y=24):
        p.click('#reset')
        p.mouse.move(580,335)
        p.mouse.down()
        p.mouse.move(580+(.52-angle)/.006,335+(el-.445)/.005,steps=4)
        p.mouse.up()
        p.mouse.move(580,335)
        p.mouse.down(button='right')
        p.mouse.move(580-x/.36,335+(y-31)/.36,steps=4)
        p.mouse.up(button='right')
        p.mouse.move(622,354)
        step=math.log(zoom)/.0016
        while step>0:
            p.mouse.wheel(0,-min(step,149))
            step-=149
        p.wait_for_timeout(100)
    try:
        for kind,year in [('concrete',500),('brick',500),('steel',100),('birch',50)]:
            if len(sys.argv)>1 and kind not in sys.argv[1:]: continue
            p.set_viewport_size({"width":1250,"height":736})
            p.goto(url+f'?material={kind}&seed=307197&years={year}&span=500&speed=5')
            p.wait_for_selector('#boot',state='hidden')
            shot(kind+'-default')
            if kind=='birch':continue
            if kind!='steel':
                orbit(.94,.44,1.14)
                shot(kind+'-diagonal')
                orbit(.04,.11,1.32)
                shot(kind+'-side')
                p.click('#slice')
                p.click('#axis-z')
                shot(kind+'-cut')
                p.click('#uncut')
                p.click('#reset')
                seek(100)
                shot(kind+'-100')
                seek(1500)
                shot(kind+'-1500')
                seek(500)
            else:
                orbit(-.75,.55,2.10,-51,-79)
                shot(kind+'-100')
                for t in (30,250,500,1500,5000):
                    seek(t)
                    shot(kind+'-'+str(t))
                seek(500)
                orbit(.38,.21,1.66,17,-24)
                shot(kind+'-side')
            p.click('#reset')
            p.set_viewport_size({"width":390,"height":844})
            shot(kind+'-mobile')
    finally:
        chrome.close()
    print("PASS")
