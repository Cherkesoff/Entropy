"""Check the real steel specimen on mobile and desktop, including WebGL and saved comparisons."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
out = Path(os.environ.get("ENTROPY_TESTS", "test-results/steel/browser"))
out.mkdir(parents=True,exist_ok=True)
url = (root / "dist" / "Энтропия.html").as_uri()
errors=[]

def inspect(browser, phone):
    screen = {"width":390,"height":844} if phone else {"width":1120,"height":750}
    p=browser.new_page(viewport=screen,is_mobile=phone,has_touch=phone)
    p.set_default_timeout(18000)
    p.on("pageerror",lambda e: errors.append(e.stack))
    p.on("console",lambda m:errors.append(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    def hit(key):
        (p.tap if phone else p.click)("#"+key)
    def shot(name):
        p.mouse.move(3,3)
        p.wait_for_timeout(170)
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
        hit("go")
    def menu(text):
        hit("menu")
        p.locator("#popover button").filter(has_text=text).click()
    try:
        if not phone:
            load("material=steel&speed=quarter")
            shot("new")
            assert "Коррозия" in p.inner_text("#breaks")
            for age in [1,5,50,500,5000,10000,50000,5]:
                seek(age)
                shot("year-"+str(age))
            hit("stats")
            shot("stats")
            assert "Осталось стали" in p.inner_text("#readings")
            assert "Чешуйки оксидов" in p.inner_text("#readings")
            hit("close")
            hit("slice")
            hit("axis-x")
            shot("inside")
            hit("v-water")
            shot("film")
            hit("uncut")
            for key in ["ice","stress","temp","damage","porosity","dilation","xray","natural"]:
                hit("v-"+key)
                if key in ["porosity","xray","natural"]: shot("mode-"+key)
            p.mouse.click(550,340)
            p.wait_for_selector("#probe")
            assert "Потеря металла" in p.inner_text("#probe")
            hit("dismiss")
            hit("compare")
            hit("branch")
            p.select_option("#preset","coast")
            hit("fromHere")
            seek(50)
            shot("coast")
            assert "побережье" in p.inner_text("#tile1")
            hit("compare")
            hit("solo")
            hit("backStart")
            hit("play")
            p.wait_for_function("document.querySelector('#age').textContent.includes('1 год')")
            hit("play")
            hit("reverse")
            p.wait_for_function("document.querySelector('#age').textContent.includes('0 лет')")
            if p.locator("#play.playing").count():hit("play")
        else:
            load("years=1")
            hit("sample")
            hit("material-steel")
            shot("picker")
            hit("replaceSample")
            shot("phone")
            assert "Стальной" in p.inner_text("#materialName")
            hit("breaks")
            shot("corrosion")
            hit("rustMap")
            assert "Ржавчина" in p.inner_text("#legend")
            shot("oxide")
            hit("v-natural")
            hit("breaks")
            hit("rust-1")
            hit("breaks")
            hit("steelStats")
            shot("phone-stats")
            hit("close")
            hit("compare")
            shot("options")
            hit("addMaterial")
            hit("compare")
            p.locator(".add-material").filter(has_text="берёзой").tap()
            p.wait_for_selector("#tile2 small:not(:empty)")
            hit("v-water")
            shot("three")
            assert all(t in p.inner_text("#legend") for t in ["сухой массы","объёма пор","плёнки"])
            hit("v-natural")
            with p.expect_download() as save:
                menu("Сохранить опыт")
            saved=out/"steel.json"
            save.value.save_as(str(saved))
            data=json.loads(saved.read_text(encoding="utf-8"))
            assert [r[0]["config"]["material"] for r in data["runs"]]==["steel","brick","birch"]
            hit("compare")
            hit("solo")
            p.set_input_files("#file",str(saved))
            p.wait_for_selector("#tile2 small:not(:empty)")
            assert "Сталь" in p.inner_text("#tile0")
            load("material=steel&compare=birch&compare=brick&years=10")
            shot("shared")
            assert "Берёза" in p.inner_text("#tile1") and "Кирпич" in p.inner_text("#tile2")
    finally:
        if errors:print(errors[:2],flush=True)
        p.close()

with sync_playwright() as pw:
    chrome=pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(out))
    try:
        inspect(chrome,False)
        inspect(chrome,True)
        assert not errors,errors
    finally:
        chrome.close()
    print("PASS")
