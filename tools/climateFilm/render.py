"""Synchronized climate study. Use with the offline HTML from studio.mjs."""
from pathlib import Path
import base64, json, math, sys, time, zipfile
from playwright.sync_api import sync_playwright
T,Q,OUT=map(Path,sys.argv[1:4])
REGIONS=['mid','sahara','coast','arctic']
MATS=['steel','birch','concrete','brick']
HERO=['coast','mid','arctic','sahara']

def camera(az,el,z,y,x=0):
    return dict(az=az,el=el,zoom=z,target=[x,y,0])

def smooth(u):return u*u*(3-2*u)

def plan(mat,kind,j):
    k=MATS.index(mat)
    if kind=='intro':
        u=j/89
        age=round(120*u*u)
        pose=camera(.82-.74*u,.48-.16*u,1.1,31-12*u)
    elif kind=='hero':
        u=j/41
        age=round(25*u*u*365)/365
        pose=[
          camera(-.96+.64*u,.21+.16*u,1.64-.36*u,30),
          camera(1.09-.7*u,.13+.38*u,1.46-.18*u,26),
          camera(-.72+.52*u,.10+.19*u,1.53-.26*u,31),
          camera(.85-.46*u,.13+.18*u,1.6-.32*u,32)
        ][k]
    else:
        u=min(1,j/116)
        age=round(25+475*(.41*u+.59*u*u))
        g=j/134
        high=math.sin(math.pi*g)**3
        az=[-.32+.92*g,.4-.84*g,-.2+.67*g,.4-.7*g][k]
        el=[.36+.2*high,.48+.17*high,.29+.35*high,.32+.77*high][k]
        pose=camera(az,el,1.04+.05*g,31-[5,17,5,11][k]*u)
    return dict(pose=pose,day=10,age=age)

def render(page,mat,reg,kind,count,probe=False):
    key=f'{mat}-{reg}-{kind}'
    path=T/(key+'.zip')
    if not probe and path.exists() and (Q/(key+'.json')).exists():return
    page.evaluate('a=>prepare(...a)',[mat,reg,kind=='hero'])
    log=[]
    marks=[0,count//2,count-1]
    with zipfile.ZipFile(T/'progress.zip','w') as frames:
        for i in marks if probe else range(count):
            values=plan(mat,kind,i)
            data,loss,age=page.evaluate('d=>draw(d)',values)
            assert abs(age-values['age'])<1e-6 and 0<=loss<=1.00001
            raw=base64.b64decode(data)
            assert raw[:2]==b'\xff\xd8' and len(raw)>6000
            log.append([age,loss])
            frames.writestr(str(i),raw)
            if i in marks:(Q/f'{key}-{i:03}.jpg').write_bytes(raw)
    if not probe:
        (T/'progress.zip').replace(path)
        (Q/(key+'.json')).write_text(json.dumps(log))
    print(key,len(log),round(loss*100,1),round(time.monotonic()-start),flush=True)

if __name__=='__main__':
    probe='probe' in sys.argv
    start=time.monotonic()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True,downloads_path=str(Q),args=['--enable-gpu','--disable-background-timer-throttling'])
        for mat in MATS:
            page=browser.new_page(viewport=dict(width=960,height=540),locale='en-US')
            page.on('pageerror',lambda e: print(e.stack))
            page.on('console',lambda msg:print(msg.text[:600]) if msg.type=='error' else None)
            page.goto((T/'stage.html').as_uri())
            page.wait_for_function('window.draw!==undefined')
            render(page,mat,HERO[MATS.index(mat)],'hero',42,probe)
            render(page,mat,'mid','intro',90,probe)
            for reg in REGIONS:
                render(page,mat,reg,'quad',135,probe)
            page.close()
        browser.close()
