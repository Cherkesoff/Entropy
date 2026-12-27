"""30-second film, using only frames computed and rendered by render.py."""
from render import MATS, REGIONS, HERO, T, Q, OUT
from PIL import Image,ImageDraw,ImageFont
from functools import lru_cache
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
import json,sys,io,zipfile,subprocess
import numpy as np
import imageio_ffmpeg as ff

names=['Steel','Birch','Concrete','Brick']
places=['Temperate','Sahara','Coast','Arctic']
tones=['#b8e889','#ffd075','#7af2f1','#c4dcff']
gold='#ffcf74'
white='#fffdf8'
dark='#111b17'
for wt in [600,800]:
    fn=T/f'{wt}.ttf'
    if not fn.exists():
        f=TTFont('node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2')
        f=instantiateVariableFont(f,{'wght':wt})
        f.flavor=None
        f.save(fn)
@lru_cache(None)
def font(size,wt):return ImageFont.truetype(str(T/f'{wt}.ttf'),size)
def text(d,x,y,s,sz,color=white,anchor='lm',wt=800):
    d.text((round(x),round(y)),s,font=font(sz,wt),fill=color,anchor=anchor)
def logo(d,x,y,b):
    k=b/40
    for path in [[(2,11),(20,1),(38,11),(20,21)],[(2,17),(20,27),(38,17),(38,22),(20,32),(2,22)],[(2,27),(20,37),(38,27),(38,31),(20,41),(2,31)]]:
        d.polygon([(x+u*k,y+v*k) for u,v in path],fill=gold)
    d.polygon([(x+u*k,y+v*k) for u,v in [(23,1),(17,10),(23,12),(16,21),(21,13),(14,11)]],fill=dark)
@lru_cache(None)
def series(key):
    return zipfile.ZipFile(T/(key+'.zip')),json.loads((Q/(key+'.json')).read_text('utf8'))
def shot(m,c,mode,j):
    z,data=series(f'{m}-{c}-{mode}')
    im=Image.open(io.BytesIO(z.read(str(j)))).convert('RGB')
    return im,*data[j]

def gradient(alpha):
    mask=Image.new('RGBA',(1920,1080),(5,12,10))
    mask.putalpha(Image.fromarray((255*np.clip(alpha,0,1)).astype('uint8')).resize(mask.size))
    return mask
v=np.arange(1080)[:,None]
edge=gradient(.90*np.maximum(0,(v-896)/184)**1.17+.90*np.maximum(0,1-v/184)**1.17)
big=gradient(.89*np.maximum(0,(v-570)/510)**1.32+.67*np.maximum(0,1-v/245)**1.35)
def hero(k,j):
    m=MATS[k]
    c=REGIONS.index(HERO[k])
    im,age,loss=shot(m,REGIONS[c],'hero',j)
    im.paste(big,(0,0),big)
    d=ImageDraw.Draw(im,'RGBA')
    logo(d,68,46,57)
    text(d,142,72,'Entropy',47)
    text(d,1840,72,places[c].upper()+'    /    YEAR '+str(int(age)),39,white,'rm')
    text(d,76,834,names[k],130)
    text(d,84,957,['CORROSION','DECAY','SURFACE LOSS','WEATHERING'][k],43,tones[c])
    for n in range(4):
        x=1504+88*n
        d.rounded_rectangle((x,953,x+72,964),radius=4,fill=gold if n==k else '#ffffff77')
    return im

def quad(k,j,opening=False,cover=False):
    im=Image.new('RGB',(1920,1080),dark)
    data=[]
    for slot in range(4):
        m,c=(MATS[slot],'mid') if opening else (MATS[k],REGIONS[slot])
        section,age,loss=shot(m,c,'intro' if opening else 'quad',j)
        im.paste(section,(slot%2*960,slot//2*540))
        data.append((age,loss))
    assert len({age for age,loss in data})==1
    im.paste(edge,(0,0),edge)
    d=ImageDraw.Draw(im,'RGBA')
    d.rectangle((956,0,963,1080),fill=dark)
    d.rectangle((0,536,1920,543),fill=dark)
    for slot,(age,loss) in enumerate(data):
        x=960*(slot%2)
        y=60 if slot<2 else 1014
        accent=gold if opening else tones[slot]
        d.rounded_rectangle((x+44,y-23,x+54,y+25),radius=4,fill=accent)
        text(d,x+75,y,names[slot] if opening else places[slot],54)
        if not cover:
            text(d,x+914,y,f'{loss*100:.1f}% loss',45,accent,'rm')
            ybar=110 if slot<2 else 962
            d.rounded_rectangle((x+45,ybar,x+915,ybar+7),radius=3,fill='#ffffff64')
            if loss>0:d.rounded_rectangle((x+45,ybar,x+46+int(loss*869),ybar+7),radius=3,fill=accent)
    if opening:
        if j<48 or cover:
            d.rounded_rectangle((201,474,1719,606),radius=31,fill=dark)
            logo(d,247,500,78)
            text(d,362,536,'4 materials. 4 climates.',75)
            text(d,1669,536,'500 years.',75,gold,'rm')
        else:
            d.rounded_rectangle((507,483,1413,597),radius=28,fill=dark)
            text(d,955,538,'Temperate zone    /    Year '+str(age),56,gold,'mm')
    else:
        d.rounded_rectangle((572,485,1348,595),radius=25,fill=dark)
        logo(d,616,511,56)
        text(d,700,535,names[k],56)
        text(d,1295,535,f'Year {age}',56,gold,'rm')
        d.rectangle((980,508,982,570),fill='#ffffff48')
    return im

@lru_cache(None)
def table():
    im=Image.new('RGB',(1920,1080),dark)
    d=ImageDraw.Draw(im,'RGBA')
    logo(d,51,29,70)
    text(d,139,62,'Entropy',63)
    text(d,883,63,'Volume loss after 500 years',53,white,'mm')
    text(d,1862,62,'cherkesov.com/entropy',40,gold,'rm')
    for col,name in enumerate(names):
        text(d,478+col*402,166,name,47,gold,'mm')
    for row,reg in enumerate(REGIONS):
        y=211+row*213
        text(d,34,y+99,places[row],41,tones[row])
        for col,mat in enumerate(MATS):
            x=280+col*402
            pic,age,loss=shot(mat,reg,'quad',134)
            assert age==500
            im.paste(pic.resize((392,220),Image.Resampling.LANCZOS).crop((0,12,392,214)),(x,y))
            d.rounded_rectangle((x+224,y+139,x+384,y+195),radius=14,fill='#0a120ff2')
            text(d,x+305,y+165,f'{loss*100:.1f}%',39,white,'mm')
    return im

def paint(i):
    if i<90:return quad(0,i,True)
    if i>=798:
        result=table().copy()
        d=ImageDraw.Draw(result,'RGBA')
        for k in range(4):
            visibility=min(1.,max(0.,(i-798-k*2+1)/7))
            if visibility<1:
                d.rectangle((0,209+k*213,1920,419+k*213),fill=(17,27,23,round(227*(1-visibility))))
        return result
    k,j=divmod(i-90,177)
    if j<42:return hero(k,j)
    return quad(k,j-42)

if __name__=='__main__':
    if 'preview' in sys.argv:
        for i in [3,67,103,156,246,287,374,451,531,598,670,744,798]:
            try:paint(i).resize((800,450)).save(Q/f'scene{i:03}.jpg',quality=95)
            except FileNotFoundError:pass
    else:
        target=OUT/'Entropy-Four-Materials.mp4'
        cmd=[ff.get_ffmpeg_exe(),'-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s','1920x1080','-r','30','-i','-','-i',str(T/'effects.wav'),'-c:v','libx264','-preset','fast','-threads','6','-pix_fmt','yuv420p','-b:v','7700k','-maxrate','8500k','-bufsize','16M','-profile:v','high','-level','4.1','-g','60','-vf','scale=out_color_matrix=bt709,format=yuv420p','-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','aac','-b:a','160k','-ar','48000','-movflags','+faststart',str(target)]
        proc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
        for i in range(900):
            proc.stdin.write(paint(i).tobytes())
            if i%150==149:print(i+1,flush=True)
        proc.stdin.close()
        assert proc.wait()==0
        quad(0,10,True,True).save(OUT/'Entropy-Four-Materials-cover.jpg',quality=96)
        table().save(OUT/'Entropy-500-years.jpg',quality=96)
        with zipfile.ZipFile(OUT/'Entropy-Experiments.zip','w',zipfile.ZIP_DEFLATED) as z:
            for src in sorted((Q/'saves').glob('*.json')):
                label='Four materials - Temperate' if src.stem=='all' else src.stem.title()+' - Four climates'
                z.write(src,label+'.json')
