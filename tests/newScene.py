"""Start a clean experiment from a comparison, cancel, save and reload it."""
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = (ROOT / "dist" / "Энтропия.html").as_uri()
OUT = Path(os.environ["ENTROPY_TESTS"])
OUT.mkdir(parents=True, exist_ok=True)


def exercise(browser, mobile):
    name = "phone" if mobile else "desktop"
    viewport = {"width": 390, "height": 844} if mobile else {"width": 1240, "height": 780}
    page = browser.new_page(viewport=viewport, is_mobile=mobile, has_touch=mobile)
    page.set_default_timeout(90000)
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.on("console", lambda m: errors.append(m.text)
            if m.type == "error" or "GL_INVALID" in m.text else None)

    def hit(selector):
        (page.tap if mobile else page.click)(selector)

    def menu(label):
        hit("#menu")
        button = page.locator("#popover button").filter(has_text=label)
        (button.tap if mobile else button.click)()

    def shot(state):
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
        page.screenshot(path=str(OUT / f"{name}-{state}.png"))
        print(name, state, page.text_content("#age"), page.text_content("#materialName"), flush=True)
        assert not errors, errors[:2]
        assert "NaN" not in page.inner_text("body")

    def comparison():
        assert page.text_content("#age") == "125 лет"
        assert page.text_content("#region") == "Сахара"
        assert page.text_content("#rate span") == "5 лет/с"
        assert page.text_content("#span span") == "500 лет"
        assert page.is_visible("#v-water.on") and page.is_visible("#axis-x.on")
        assert page.is_visible("#section") and page.is_visible("#legend")
        assert page.locator("#splits .tile").count() == 2
        assert "Сталь" in page.inner_text("#tile0") and "Кирпич" in page.inner_text("#tile1")
        assert page.input_value("#depth") == "32"

    def fresh():
        page.wait_for_selector("#boot", state="hidden")
        page.wait_for_selector("#newExperience", state="hidden")
        page.wait_for_function("document.getElementById('materialName').textContent === 'Берёзовый брусок'")
        assert page.text_content("#age") == "0 лет"
        assert page.input_value("#scrub") == "0"
        assert page.text_content("#region") == "Средняя полоса"
        assert page.text_content("#rate span") == "7 дней/с"
        assert page.text_content("#span span") == "50 лет"
        assert page.is_visible("#v-natural.on")
        assert page.input_value("#depth") == "50"
        assert not page.locator("#splits .tile, #compare.on, #play.playing, #reverse.on").count()
        for key in ["motion", "probe", "section", "legend", "panel", "popover", "status"]:
            assert not page.is_visible("#" + key), key
        assert "307197" not in page.text_content("#specimen")

    try:
        page.goto(URL + "?material=steel&compare=brick&years=125&seed=307197&span=500&speed=5")
        page.wait_for_selector("#boot", state="hidden")
        page.wait_for_selector("#tile1 small:not(:empty)")
        hit("#climate")
        page.select_option("#preset", "sahara")
        hit("#fromHere")
        page.wait_for_function("document.getElementById('region').textContent === 'Сахара'")
        hit("#v-water")
        hit("#slice")
        hit("#axis-x")
        page.locator("#depth").evaluate("(el)=>{el.value=32;el.dispatchEvent(new Event('input'))}")
        comparison()
        shot("before")
        before = page.url
        hit("#newScene")
        page.wait_for_selector("#newExperience")
        assert page.is_visible("#new-birch") and page.is_visible("#cancelNew")
        shot("picker")
        with page.expect_download() as save:
            hit("#savePrevious")
        previous = OUT / f"{name}-previous.json"
        save.value.save_as(str(previous))
        old = json.loads(previous.read_text(encoding="utf-8"))
        assert old["years"] == 125 and len(old["runs"]) == 2
        assert old["runs"][0][-1]["config"]["id"] == "sahara"
        assert page.is_visible("#newExperience")
        hit("#cancelNew")
        page.wait_for_selector("#newExperience", state="hidden")
        assert page.url == before
        comparison()
        shot("cancelled")
        menu("Новое")
        page.wait_for_selector("#newExperience")
        hit("#new-birch")
        fresh()
        shot("new")
        query = parse_qs(urlsplit(page.url).query)
        for key in ("compare", "compareMortar", "comparePlaster", "event", "cut", "depth", "speed", "span"):
            assert key not in query, page.url
        assert query.get("years", ["0"]) == ["0"]
        assert query.get("material") == ["birch"]
        with page.expect_download() as save:
            menu("Сохранить опыт")
        saved = OUT / f"{name}-new.json"
        save.value.save_as(str(saved))
        data = json.loads(saved.read_text(encoding="utf-8"))
        assert data["years"] == 0 and len(data["runs"]) == 1
        (section,) = data["runs"][0]
        config = section["config"]
        assert section["start"] == 0 and config["id"] == "mid" and config["ground"] == "grass"
        assert config["material"] == "birch" and config["seed"] != 307197
        assert str(config["seed"]) in page.text_content("#specimen")
        assert query.get("seed") == [str(config["seed"])]
        hit("#toEnd")
        assert page.text_content("#age") == "50 лет"
        page.set_input_files("#file", str(saved))
        page.wait_for_function("document.getElementById('age').textContent === '0 лет'")
        fresh()
        shot("restored")
        page.reload()
        fresh()
        assert str(config["seed"]) in page.text_content("#specimen")
        shot("reload")
    finally:
        if errors:
            print(errors[:2], flush=True)
        page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True, downloads_path=str(OUT))
        try:
            exercise(chrome, False)
            exercise(chrome, True)
        finally:
            chrome.close()
    print("PASS")
