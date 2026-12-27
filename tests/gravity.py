"""Physics replay checkpoints in the self-contained build."""
import os,time,sys,json
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
url=(root/'dist'/'Энтропия.html').as_uri()
out=Path(os.environ['ENTROPY_TESTS'])
out.mkdir(parents=True,exist_ok=True)
errs=[]
with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(out))
    p=chrome.new_page(viewport={"width":1000,"height":715})
    p.set_default_timeout(50000)
    p.on("pageerror",lambda e: errs.append(e.stack))
    p.on("console",lambda m:errs.append(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    def hit(key):
        p.click('#'+key)
    def load(args):
        start=time.time()
        p.goto(url+'?'+args)
        try:
            p.wait_for_selector('#boot',state='hidden')
        finally:
            print('loaded',args,round(time.time()-start,2),p.text_content('#boot')[:250],errs[:1],flush=True)
        assert not errs,errs
    def shot(name):
        p.mouse.move(2,2)
        p.wait_for_timeout(175)
        p.screenshot(path=str(out/(name+'.png')))
        print(name,p.inner_text('#age'),p.inner_text('#materialName'),flush=True)
        assert not errs,errs
        assert 'NaN' not in p.inner_text('body')
    def seek(year):
        hit('when')
        p.fill('#ty',str(year))
        p.fill('#td','0')
        p.fill('#th','0')
        hit('go')
    def slide(v):
        p.locator('#motion-slide').evaluate('(el,v)=>{el.value=v;el.dispatchEvent(new Event("input"))}',v)
    try:
        if '--demo' in sys.argv:
            p.set_viewport_size({"width":390,"height":844})
            for name,args in [
                ('impulse','material=wall&mortar=lime&seed=42&event=impact'),
                ('erosion','material=wall&mortar=lime&seed=307197&event=erosion'),
                ('cascade','material=wall&mortar=lime&seed=307199&event=collapse'),
                ('flake','material=plastered&plaster=lime&seed=307197&event=peel')]:
                load(args)
                p.wait_for_selector('#motion',state='visible')
                p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>0")
                for step in (0,285,600,285):
                    slide(step)
                    shot(name+'-'+str(step))
                    print(p.inner_text('#motion'),flush=True)
                if name in ('impulse','erosion'):
                    slide(600)
                    assert p.locator('#impact-counts').is_visible()
                    hits,secondary,splits=map(int,p.locator('#impact-counts b').all_inner_texts())
                    if name=='impulse':
                        assert hits>0 and (secondary>0 or splits>0)
                    else:
                        assert splits>0
                hit('motion-close')
            print('PASS',flush=True)
            sys.exit(0)
        load("material=wall&mortar=lime&seed=307197&years=150&speed=5")
        shot("150")
        hit('breaks')
        print(p.inner_text('#content')[:900],flush=True)
        p.locator(".fall-event").first.click()
        p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>25")
        slide(0);shot("release")
        slide(350);shot("impact")
        slide(600);shot("landing")
        hit("motion-close")
        for t in (250,500,700,1000,1500,10000,150):
            seek(t);shot("year"+str(t))
        if '--quick' not in sys.argv:
            load("material=wall&mortar=lime&plaster=lime&seed=307197&years=250")
            shot("lime")
            hit("breaks")
            p.locator(".fall-event").first.click()
            p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>25")
            slide(275);shot("plaster-motion")
            hit("motion-close")
            seek(500);shot("lime-500")
            p.set_viewport_size({"width":390,"height":844})
            load('material=plastered&plaster=lime&seed=307197&years=65')
            shot('coated')
            load("material=wall&mortar=lime&compare=wall&compareMortar=cement&seed=307197&years=150&speed=5")
            shot("mixed")
    finally:
        chrome.close()
    print("PASS")
