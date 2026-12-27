"""Check long-term masonry erosion in the full self-contained application."""
import os
import math
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
src = root / 'dist' / 'Энтропия.html'
out = Path(os.environ["ENTROPY_TESTS"])
out.mkdir(exist_ok=True,parents=True)
errors=[]
with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(out))
    p=chrome.new_page(viewport={"width":1160,"height":740})
    p.set_default_timeout(120000)
    p.on("pageerror",lambda e: errors.append(e.stack))
    p.on("console",lambda m:errors.append(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    def shot(name):
        p.mouse.move(2,2)
        p.wait_for_timeout(225)
        p.screenshot(path=str(out/(name+'.png')))
        print(name,p.inner_text('#age'),flush=True)
        assert not errors,errors[:2]
    def hit(key):
        p.click('#'+key)
    def load(seed,mortar,year):
        p.goto(src.as_uri()+f'?material=wall&mortar={mortar}&seed={seed}&years={year}')
        p.wait_for_selector('#boot',state='hidden')
        assert not errors,errors[:2]
    try:
        # Mouse gestures use real pointer events, including capture.
        def orbit(x,y,back,zoom,angle=.12):
            az=math.pi-.17 if back else .15
            p.mouse.move(570,330)
            p.mouse.down()
            p.mouse.move(570+(.36-az)/.006,330+(angle-.305)/.005,steps=4)
            p.mouse.up()
            p.mouse.move(570,330)
            p.mouse.down(button='right')
            p.mouse.move(570-.24*x/(.36*math.cos(az)),330+(.24*y-51)/(.36*math.cos(angle)),steps=3)
            p.mouse.up(button='right')
            p.mouse.move(556,342)
            a=math.log(zoom)/.0016
            while a>0:
                p.mouse.wheel(0,-min(a,149))
                a-=149
            p.wait_for_timeout(175)
        load(int(sys.argv[1]) if len(sys.argv)>1 else 307197,'lime',0)
        def seek(t):
            hit('when')
            p.fill('#ty',str(t))
            p.fill('#td','0')
            p.fill('#th','0')
            hit('go')
        shot("new")
        orbit(0,200,False,1.35,.16)
        for t in (60,110,120,150,230,366,446,500,700,1100,5000):
            seek(t)
            shot('year-'+str(t))
        seek(366)
        shot("rewind")
        hit('slice')
        hit('axis-z')
        hit("v-damage")
        shot("inside")
        hit('uncut')
        hit('v-natural')
        hit('reset')
        hit('breaks')
        print(p.inner_text('#content')[:960],flush=True)
        p.locator('.fall-event').first.click()
        p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>0")
        for t in (0,150,350,600):
            p.locator('#motion-slide').evaluate('(el,v)=>{el.value=v;el.dispatchEvent(new Event("input"))}',t)
            shot('slide-'+str(t))
        hit('motion-close')
        p.set_viewport_size({"width":390,"height":844})
        seek(446)
        shot("phone")
    finally:
        if errors:print(errors[:2],flush=True)
        chrome.close()
    print("PASS")
