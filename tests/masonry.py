"""Visual checkpoints, mixed-worker playback, playback events, comparisons and save files."""
import os
import sys
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
out = Path(os.environ.get("ENTROPY_TESTS", "test-results/masonry/browser"))
out.mkdir(parents=True, exist_ok=True)
solo = "--solo" in sys.argv
url = ((Path(os.environ["TEMP"]) if solo else root / "dist") / "Энтропия.html").as_uri()
errors=[]

def exercise(browser, mobile):
    screen={"width":390,"height":844} if mobile else {"width":1120,"height":750}
    p=browser.new_page(viewport=screen,is_mobile=mobile,has_touch=mobile)
    p.set_default_timeout(75000)
    p.on("pageerror",lambda e: errors.append(e.stack))
    p.on("console",lambda m:errors.append(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    def hit(key):
        (p.tap if mobile else p.click)("#"+key)
    def shot(name):
        p.wait_for_selector("#boot",state="hidden")
        p.mouse.move(3,3)
        p.wait_for_timeout(175)
        p.screenshot(path=str(out/(name+".png")))
        print(name,p.inner_text("#age"),p.inner_text("#materialName"),flush=True)
        assert not errors,errors[:1]
        assert "NaN" not in p.inner_text("body")
    def load(query):
        p.goto(url+"?seed=307197&"+query)
        try:
            p.wait_for_selector("#boot",state="hidden")
        finally:
            assert not errors,errors[:1]
    def seek(year):
        hit("when")
        p.fill("#ty",str(year))
        p.fill("#td","0")
        p.fill("#th","0")
        hit("go")
    def menu(text):
        hit("menu")
        p.locator("#popover button").filter(has_text=text).click()
    def slide(key,value):
        p.locator("#"+key).evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input'))}",value)
    try:
        if not mobile:
            if "--wall" not in sys.argv:
                load("material=concrete&speed=quarter")
                shot("concrete-0")
                hit("slice")
                hit("axis-x")
                shot("concrete-cut")
                hit("uncut")
                for t in (50,100,500,1519):
                    seek(t)
                    shot("concrete-"+str(t))
                hit("stats")
                p.wait_for_selector("#readings .balance")
                assert "Цементная пыль" in p.inner_text("#readings")
                hit("close")
                hit("breaks")
                p.locator(".breaks-list button").first.click()
                p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>30")
                slide("motion-slide",135)
                shot("concrete-chip")
                hit("motion-close")
                hit("sample")
                hit("material-wall")
                shot("settings")
                hit("close")
            if solo:return
            load("material=wall&mortar=lime")
            shot("wall-0")
            for t in (15,50,100,250,1000):
                seek(t)
                shot("wall-"+str(t))
            seek(0)
            hit("play")
            p.wait_for_function("document.querySelector('#scrub').valueAsNumber>0")
            hit("play")
            hit("breaks")
            shot("wall-events")
            p.locator(".fall-event").first.click()
            p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>30")
            for i in [0,250,600]:
                slide("motion-slide",i)
                shot("fall-"+str(i))
            hit("motion-close")
            hit("v-dilation")
            p.wait_for_selector("#delta:not(:empty)")
            shot("wall-dilation")
            assert "мм" in p.inner_text("#delta")
            hit("v-natural")
            load("material=wall&mortar=lime&speed=5")
            event=p.locator("#history .rupture").first
            assert event.is_visible()
            hit("when")
            p.fill("#ty","115")
            hit("go")
            hit("play")
            p.wait_for_selector("#motion",state="visible")
            p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>150")
            p.wait_for_selector("#motion",state="hidden")
            hit("play")
            assert not p.locator("#play.playing").count()
            load("material=wall&plaster=lime&mortar=cement&years=30")
            shot("rendered")
            hit("stats")
            p.wait_for_selector("#readings .balance")
            assert "Отслоилось" in p.inner_text("#readings")
            hit("close")
            hit("slice")
            hit("axis-x")
            shot("wall-cut")
            hit("uncut")
            hit("v-water")
            shot("wall-water")
            hit("v-xray")
            shot("wall-xray")
            hit("v-natural")
            seek(0)
            p.mouse.click(550,340)
            p.wait_for_selector("#probe")
            shot("probe")
            hit("dismiss")
            load("material=plastered&plaster=lime")
            shot("coated")
            for t in (10,30,60):
                seek(t)
                shot("coated-"+str(t))
            hit("breaks")
            p.locator(".fall-event").first.click()
            p.wait_for_function("document.getElementById('motion-slide').valueAsNumber>30")
            slide("motion-slide",300)
            shot("peel")
            hit("motion-close")
            hit("slice")
            hit("axis-x")
            slide("depth",50)
            p.wait_for_function("document.querySelector('#mm').textContent.includes('135')")
            assert "135" in p.inner_text("#mm")
            shot("peel-section")
            hit("uncut")
            hit("compare")
            hit("branch")
            p.select_option("#preset","coast")
            hit("fromHere")
            p.wait_for_function("document.querySelector('#tile1')?.textContent.includes('побережье')")
            assert "побережье" in p.inner_text("#tile1")
        else:
            load("years=15")
            hit("sample")
            hit("material-wall")
            hit("mortar-cement")
            hit("plaster-lime")
            shot("phone-settings")
            hit("replaceSample")
            shot("phone-wall")
            hit("breaks")
            shot("phone-panel")
            hit("compareMix")
            p.wait_for_selector("#tile1 small:not(:empty)")
            shot("mixes")
            hit("sample")
            hit("material-concrete")
            hit("compareSeed")
            p.wait_for_selector("#tile2 small:not(:empty)")
            hit("play")
            p.wait_for_timeout(850)
            hit("play")
            shot("mixed")
            with p.expect_download() as save:
                menu("Сохранить опыт")
            saved=out/"masonry.json"
            save.value.save_as(str(saved))
            data=json.loads(saved.read_text(encoding="utf-8"))
            cfg=[r[0]["config"] for r in data["runs"]]
            assert [r["material"] for r in cfg]==["wall","wall","concrete"]
            assert [r["mortar"] for r in cfg[:2]]==["cement","lime"]
            assert [r["plaster"] for r in cfg[:2]]==["lime","lime"]
            assert data["years"]>15
            hit("compare")
            hit("solo")
            p.set_input_files("#file",str(saved))
            p.wait_for_selector("#tile2 small:not(:empty)")
            assert "Стена" in p.inner_text("#tile0") and "Бетон" in p.inner_text("#tile2")
            hit("v-porosity")
            shot("mixed-porosity")
            load("material=wall&mortar=lime&compare=wall&compareMortar=cement&years=150&speed=5")
            p.wait_for_selector("#tile1 small:not(:empty)")
            assert "Известковый раствор" in p.inner_text("#tile0")
            assert "Цементный раствор" in p.inner_text("#tile1")
            shot("wall-direct")
            load("material=plastered&plaster=lime&years=60&speed=5")
            shot("single")
            load("material=wall&mortar=cement&plaster=lime&years=100&speed=5")
            shot("facade")
            load("material=concrete&years=100&speed=5")
            shot("phone-concrete")
    finally:
        if errors:print(errors[:2],flush=True)
        p.close()

with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(out))
    try:
        if "--phone" not in sys.argv:exercise(chrome,False)
        if not solo and "--desktop" not in sys.argv:exercise(chrome,True)
        assert not errors,errors
    finally:
        chrome.close()
    print("PASS")
