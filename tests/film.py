"""Exercise browser encoding, cancellation and restoring the original experiment."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
out = Path(os.environ.get("ENTROPY_TESTS", "test-results/video"))
out.mkdir(exist_ok=True, parents=True)
url = os.environ.get("ENTROPY_URL", (root / "dist" / "Энтропия.html").as_uri())

def run(browser, mobile):
    viewport = {"width": 390, "height": 844} if mobile else {"width": 1366, "height": 768}
    page = browser.new_page(viewport=viewport, is_mobile=mobile, has_touch=mobile)
    page.set_default_timeout(90000)
    page.route("https://mc.yandex.ru/**", lambda route: route.fulfill(body=""))
    errors = []
    page.on("pageerror", lambda exc: errors.append(exc.stack))
    material = "steel" if mobile else "wall"
    page.goto(f"{url}?material={material}&seed=17465&span=500&years=12&lang=en")
    frame = page.frame_locator("#project") if page.locator("#project").count() else page
    def locate(selector):
        return frame.locator(selector)
    locate("#boot").wait_for(state="hidden")
    locate("#menu").click()
    locate("#popover button").filter(has_text="Export video").click()
    locate("#filmGo:enabled").wait_for()
    page.screenshot(path=str(out / f"export-{material}.png"))
    locate("#filmSeconds").select_option("5")
    locate("#filmSize").select_option("720")
    locate("#filmShape").select_option("tall" if mobile else "wide")
    locate("#filmOverlay").select_option("full" if mobile else "date")
    locate("#filmFrom").fill("500")
    assert locate("#filmGo").is_disabled()
    locate("#filmFrom").fill("100")
    locate("#filmGo:enabled").wait_for()
    if not mobile:
        locate("#filmGo").click()
        locate("#filmStop").click()
        locate("#filmGo").wait_for()
    locate("#filmGo").click()
    locate("#filmError:not([hidden]), #filmDone:not([hidden])").wait_for()
    assert not locate("#filmError").is_visible(), locate("#filmError").inner_text()
    info = locate("#filmDone video").evaluate("""async v => {
      if (v.readyState < 1) await new Promise(resolve => v.onloadedmetadata=resolve)
      return [v.videoWidth, v.videoHeight, v.duration]
    }""")
    assert info[:2] == ([720,1280] if mobile else [1280,720]) and abs(info[-1]-5) < .02, info
    with page.expect_download() as dl:
        locate("#filmDone a").click()
    path = out / (material + "-" + dl.value.suggested_filename)
    dl.value.save_as(path)
    assert path.stat().st_size > 20000
    locate("#filmClose").click()
    assert locate("#age").inner_text() == "12 years"
    assert not errors, errors
    print(path, info, "OK", flush=True)
    page.close()

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, downloads_path=str(out))
    for mobile in [True, False]:
        run(browser, mobile)
    browser.close()
