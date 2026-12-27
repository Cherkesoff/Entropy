"""Visual joint regression cases. Same camera, climate and sample before and after each change."""
import os
import math
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
src = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else root / "dist" / "Энтропия.html"
out = Path(os.environ["ENTROPY_TESTS"])
out.mkdir(exist_ok=True,parents=True)
errors=[]
with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(out))
    p=chrome.new_page(viewport={"width":1160,"height":740})
    p.set_default_timeout(60000)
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
        load(307197,"lime",120)
        orbit(280,364,True,4.0)
        shot("ledge")
        hit("reset")
        orbit(285,353,False,4.25,.04)
        shot("opposite")
        hit("reset")
        shot("whole")
        hit("backStart")
        shot("new")
        orbit(285,353,False,4.25)
        shot("fresh")
        if "--fast" not in sys.argv:
            load(42,"lime",125)
            orbit(0,359,False,4.1)
            shot("lime42")
            load(307197,"cement",250)
            orbit(88,134,True,4.0)
            shot("cement")
            hit("reset")
            hit("slice")
            hit("axis-z")
            shot("section")
            hit("v-water")
            shot("water")
            hit("uncut")
            hit("v-natural")
            hit("breaks")
            p.locator(".fall-event").first.click()
            p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>25")
            p.locator('#motion-slide').evaluate('(el)=>{el.value=120;el.dispatchEvent(new Event("input"))}')
            shot('fall')
    finally:
        if errors:print(errors[:2],flush=True)
        chrome.close()
    print("PASS")
