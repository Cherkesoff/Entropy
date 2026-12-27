"""Visual checkpoints for the same meadow in real simulation weather."""
from pathlib import Path
import os
import sys
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("ENTROPY_TESTS", "test-results/autumn"))
source = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT / "dist" / "Энтропия.html"
label = sys.argv[2] if len(sys.argv)>2 else "seasons"
results = OUT / label
results.mkdir(parents=True,exist_ok=True)
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome",headless=True,downloads_path=str(results))
    page=browser.new_page(viewport={"width":1120,"height":748})
    page.set_default_timeout(25000)
    page.on("pageerror",lambda e: errors.append(e.stack))
    page.on("console",lambda m:errors.append(m.text) if m.type=="error" else None)
    page.goto(source.as_uri()+"?seed=307197&span=1")
    page.wait_for_selector("#boot",state="hidden")
    def shot(name):
        page.mouse.move(2,2)
        page.wait_for_timeout(1050)
        page.screenshot(path=str(results/(name+".png")))
        print(name,page.inner_text("#calendar"),page.inner_text("#degrees"),errors[:1],flush=True)
        assert not errors,errors[:1]
    def seek(name,age):
        page.evaluate("""fraction=>{
          const el = key => document.getElementById(key);
          el('when').click();
          const hours=Math.round(fraction*8760);
          el('ty').value=0;
          el('td').value=Math.floor(hours/24);
          el('th').value=hours%24;
          el('go').click();
        }""",age)
        shot(name)
    try:
        shot("summer")
        seek("sep",.3257990868)
        seek("oct",.3586757991)
        seek("first-snow",.4378995434)
        seek("winter",.6737442922)
        seek("april",.8378995434)
        seek("may",.9175799087)
        seek("summer-again",0)
        page.set_viewport_size({"width":390,"height":844})
        page.goto(source.as_uri()+"?material=birch&seed=307197&years=0.6737442922&span=1")
        page.wait_for_selector("#boot",state="hidden")
        shot("birch-winter")
        seek("birch-oct",.3586757991)
        page.click("#climate")
        page.select_option("#preset","tropics")
        page.click("#gr-grass")
        page.click("#apply")
        seek("tropics",.6737442922)
        print("PASS")
    finally:
        browser.close()
