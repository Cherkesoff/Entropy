"""Touch workflow for the same wall, physical budget, buried fragments and late soil."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
url = (root / "dist" / "Энтропия.html").as_uri()
out = Path(os.environ["ENTROPY_TESTS"])
out.mkdir(parents=True, exist_ok=True)
errors = []
with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True, downloads_path=str(out))
    p = chrome.new_page(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True)
    p.set_default_timeout(120000)
    p.on("pageerror", lambda e: errors.append(e.stack))
    p.on("console", lambda m: errors.append(m.text) if m.type=="error" or "GL_INVALID" in m.text else None)
    def tap(key):
        p.tap("#"+key)
    def shot(name):
        p.wait_for_timeout(225)
        p.screenshot(path=str(out / (name+".png")))
        assert not errors, errors[:2]
        assert "NaN" not in p.inner_text("body")
        print(name, p.inner_text("#age"),flush=True)
    def seek(year):
        tap("when")
        for key, value in [("ty", year), ("td",0), ("th",0)]:
            p.fill("#"+key,str(value))
        tap("go")
    try:
        p.goto(url+"?material=wall&mortar=lime&seed=307197&years=500&cut=z")
        p.wait_for_selector("#boot",state="hidden")
        assert p.is_visible("#section")
        shot("phone-cut")
        tap("uncut")
        shot("phone-500")
        tap("breaks")
        text = p.inner_text("#content")
        print(text[:558],flush=True)
        assert "Баланс сухой массы" in text and "96,48 кг" in text
        p.get_by_text("В осыпи", exact=True).scroll_into_view_if_needed()
        shot("balance")
        tap("close")
        seek(3000)
        shot("phone-3000")
        seek(500)
        tap("breaks")
        assert p.inner_text("#content")==text
        tap("close")
        p.set_viewport_size({"width":1220,"height":726})
        for year in (100,366,500,700,1100,3000):
            seek(year)
            shot("wall-"+str(year))
            tap("slice")
            tap("axis-z")
            shot("section-"+str(year))
            if year == 500:
                tap("axis-y")
                p.locator("#depth").evaluate("(el)=>{el.value=18;el.dispatchEvent(new Event('input'))}")
                shot("section-y")
                p.locator("#depth").evaluate("(el)=>{el.value=50;el.dispatchEvent(new Event('input'))}")
            tap("uncut")
    finally:
        chrome.close()
    print("PASS")
