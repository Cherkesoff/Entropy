"""Validate the saved simulations against the material-loss counters in the film."""
from render import MATS, REGIONS, Q
from pathlib import Path
import json,re
from playwright.sync_api import sync_playwright
def loss(mat,climate):
    log=json.loads((Q/f'{mat}-{climate}-quad.json').read_text('utf8'))
    assert len(log)==135 and log[-1][0]==500
    assert all(b[0]>=a[0] for a,b in zip(log,log[1:]))
    return log[-1][1]*100
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,downloads_path=str(Q),args=['--enable-gpu'])
    p=browser.new_page(viewport=dict(width=1480,height=870),locale='en-US')
    p.set_default_timeout(90000)
    errors=[]
    p.on('pageerror',lambda e: errors.append(e.stack))
    for mat in ['all',*MATS]:
        p.goto(Path('dist/Энтропия.html').resolve().as_uri()+'?lang=en&seed=17465&check='+mat)
        p.wait_for_selector('#boot',state='hidden')
        p.set_input_files('#file',str(Q/'saves'/f'{mat}.json'))
        p.wait_for_function("document.querySelectorAll('.tile').length===4&&document.querySelector('#age').innerText.includes('500')")
        p.wait_for_timeout(500)
        rows=p.locator('.tile').all_inner_texts()
        print(mat,rows,flush=True)
        for k,r in enumerate(rows):
            expected=loss(MATS[k],'mid') if mat=='all' else loss(mat,REGIONS[k])
            actual=float(re.search(r'Loss ([0-9.]+)',r).group(1))
            assert abs(expected-actual)<.051,(mat,k,actual,expected)
        p.screenshot(path=str(Q/f'save-{mat}.png'))
    assert not errors,errors
    browser.close()
