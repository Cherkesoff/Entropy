"""Original non-musical Foley for the four shots. Stereo PCM, 48 kHz."""
import sys,wave
from pathlib import Path
import numpy as np
from scipy.signal import butter,sosfilt
sr=48000
T=Path(sys.argv[1])
rng=np.random.default_rng(17465)
R=rng.uniform
a=np.zeros((sr*30,2))
def tm(d):return np.arange(int(sr*d))/sr
def add(at,w,amp,pan=0):
    i=round(at*sr)
    n=min(len(w),len(a)-i)
    if n>0:a[i:i+n]+=w[:n,None]*np.array([np.sqrt(1-pan),np.sqrt(1+pan)])*amp
def wind(n,f,g):
    y=sosfilt(butter(3,[f,g],fs=sr,btype='bandpass',output='sos'),rng.normal(size=n))
    return y/(y.std()+1e-10)
def impact(at,mass,tone=0,pan=0):
    x=tm(.85)
    z=wind(len(x),74,334)*np.exp(-22*x)
    z+=wind(len(x),1200,8200)*np.exp(-80*x)*.68
    z+=np.sin(2*np.pi*x*58)*np.exp(-13*x)*.91
    z+=wind(len(x),380,2600)*np.exp(-27*x)*.67 +wind(len(x),3000,11900)*np.exp(-39*x)*.37
    z+=wind(len(x),40,130)*np.exp(-7*x)*.64
    if tone:
        for i in [1,1.71,2.77]:
            z+=np.sin(2*np.pi*x*tone*i)*np.exp(-x*16*i)*.77
    add(at,z,mass,pan)
    for _ in range(75):
        q=tm(.09)
        delay=R(0,.82)**2
        h=R(1500,7900)
        add(at+delay,(wind(len(q),h*.48,h*1.26)+.08*np.sin(q*6.28*h))*np.exp(-R(50,120)*q),mass*R(.02,.17)*(1-delay),np.clip(pan+R(-.4,.4),-.95,.95))
def sweep(at,length=.44,power=.08):
    x=tm(length)
    for direction in [-.65,.65]:
        add(at-length*(.68+direction*.10),(wind(len(x),70,320)+.32*wind(len(x),680,2500))*np.sin(np.pi*x/length)**3,power,direction)
def air(at,length,lo,hi,power):
    x=tm(length)
    for pan in [-.8,.8]:
        add(at,wind(len(x),lo,hi)*np.sin(x*np.pi/length)**1.5,power,pan)

s=tm(30)
for pan in [-.85,.85]:
    add(0,wind(len(s),70,480)*(.78+.18*np.sin(1.7*s+pan)+.14*np.sin(4*s)),.042,pan)
    add(0,wind(len(s),1000,6300)*(.7+.24*np.cos(1.2*s)),.009,pan)
impact(.015,.35,136,-.2)
impact(.75,.16,280,.47)
impact(1.54,.21,116,-.4)
for idx in range(4):
    at=3+idx*5.9
    for hit in [at,at+1.4]:
        sweep(hit,.42,.1)
        x=tm(.78)
        add(hit,np.sin(6.283*x*49)*np.exp(-7*x),.33)
    for i in range(39):
        x=tm(.042)
        add(at+1.4+.102*i,wind(len(x),1800,5300)*np.exp(-x*170),.036,R(-.5,.5))
    if idx==0:
        air(at-.14,1.76,230,4700,.055)
        impact(at,.16)
        x=tm(1.54)
        for f in [387,850,1322,2931,4221]:
            add(at,np.sin(x*f*2*np.pi)*np.exp(-x*4.8),.07)
        air(at+1.6,3.8,540,1210,.028)
        for _ in range(110):
            x=tm(.025)
            add(at+R(.2,4.4),wind(len(x),3300,9400)*np.exp(-x*210),R(.006,.039),R(-.7,.7))
    if idx==1:
        impact(at,.17,232)
        air(at,1.87,1200,3800,.026)
        for j in range(5):
            for _ in range(25):
                x=tm(.065)
                f=R(530,2500)
                add(at+.54+j*.96+R(.0,.45),wind(len(x),f*.78,f*1.21)*np.exp(-x*125),R(.04,.16),R(-.85,.85))
        impact(at+3.1,.19,173,.38)
    if idx==2:
        air(at-.3,2.1,310,790,.055)
        for z in [0,1.07,2.74,3.72,4.3]:
            impact(at+z,R(.13,.25),0,R(-.7,.7))
    if idx==3:
        air(at-.24,2.2,470,1800,.049)
        air(at+2,3.2,110,430,.048)
        for z in [0,1.5,2.36,3.12,3.54,4.62]:
            impact(at+z,R(.11,.23),321,R(-.7,.7))
sweep(26.6,.89,.12)
impact(26.61,.3,115)
a*=np.minimum(1,((30-s)/1.2))[:,None]*np.minimum(1,s/.01)[:,None]
a=np.tanh(a*1.55)*.71
with wave.open(str(T/'effects.wav'),'wb') as f:
    f.setparams((2,2,sr,0,'NONE',''))
    f.writeframes((32767*a).astype('<i2').tobytes())
