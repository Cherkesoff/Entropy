"""Visual mobile checks of loose material, dry inventories, sections and rewinds."""
from pathlib import Path
import os, sys, time
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
url=(root/'dist'/'Энтропия.html').as_uri()
out=Path(os.environ['ENTROPY_TESTS'])
out.mkdir(parents=True,exist_ok=True)
errs=[]
with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(out))
    p=chrome.new_page(viewport={"width":1100,"height":755}, is_mobile=True,has_touch=True)
    p.set_default_timeout(120000)
    p.on("pageerror",lambda e: errs.append(e.stack))
    p.on("console",lambda m: errs.append(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    def tap(key):
        p.tap('#'+key)
    def shot(name):
        p.wait_for_timeout(240)
        p.screenshot(path=str(out/(name+'.png')))
        print(name,p.inner_text("#age"),flush=True)
        assert not errs, errs[:2]
        assert "NaN" not in p.inner_text("body")
    def seek(year):
        tap("when")
        for key, value in [("ty",year),("td",0),("th",0)]:
            p.fill("#"+key,str(value))
        tap("go")
    try:
        for material,age,late in [('birch',50,500),('brick',500,3000),('concrete',1500,5000),('steel',100,5000),('plastered',150,500)]:
            if len(sys.argv)>1 and material not in sys.argv[1:]: continue
            p.set_viewport_size({"width":1100,"height":755})
            start=time.time()
            p.goto(url+f'?material={material}&seed=307197&years={age}&cut=z')
            p.wait_for_selector('#boot',state='hidden')
            print("load",round(time.time()-start,1),flush=True)
            assert p.is_visible("#section")
            shot(material+'-cut')
            tap("uncut")
            shot(material+'-main')
            p.set_viewport_size({"width":390,"height":844})
            shot(material+'-mobile')
            tap("stats")
            p.wait_for_selector('#readings .balance')
            text=p.inner_text("#readings")
            print(text[-570:],flush=True)
            assert "ветром" in text and "Смыло водой" in text
            if material=="birch": assert 'Прочность связей' in text and 'перегное' in text
            p.get_by_text("Смыло водой", exact=True).scroll_into_view_if_needed()
            shot(material+"-balance")
            tap("close")
            seek(late)
            shot(material+'-late')
            p.set_viewport_size({"width":1100,"height":755})
            shot(material+'-older')
            seek(age)
            tap("stats")
            p.wait_for_selector('#readings .balance')
            assert p.inner_text('#readings')==text
            tap("close")
            tap('play')
            p.wait_for_timeout(540)
            tap('play')
            shot(material+'-play')
    finally:
        if errs:print(errs[:2],flush=True)
        chrome.close()
    print("PASS")
