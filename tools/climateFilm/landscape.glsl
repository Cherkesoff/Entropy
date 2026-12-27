// Extend the view past the stage floor. Original materials, deposition,
// illumination, contacts, precipitation and climate settings come from Entropy.
  float sy=d.y, sx=atan(d.x,-d.z);
  vec2 sea=cameraPosition.xz+d.xz*cameraPosition.y/max(.0005,-sy);
  float r=length(sea);
  vec3 sky=mix(vec3(.99,.93,.81),vec3(.31,.67,.91),smoothstep(-.02,.29,sy));
  vec4 ns=texture2D(terrain,vec2(sx*.22,sy*.68));
  sky=mix(sky,vec3(1.,.992,.96),.65*smoothstep(.57,.84,ns.r*.62+ns.g*.28+ns.b*.1));
  if(region==2){
    float shore=-sea.y-.1*sea.x;
    float ft=1.-smoothstep(600.,2300.,shore);
    vec4 chop=texture2D(terrain,sea*vec2(.00067,.0029)+vec2(.011,-.038)*time);
    vec4 swell=texture2D(terrain,sea*vec2(.0013,.0054)+vec2(.0,.072)*time);
    float turb=.65*chop.g+.35*swell.b;
    float coast=shore-210.+19.*sin(.007*sea.x+time*1.52)+8.*sin(.029*sea.x+time*2.35)+11.*turb;
    vec3 cyan=mix(vec3(.045,.31,.52),vec3(.12,.65,.685),ft);
    float shimmer=sin(.095*shore-time*2.9+5.*chop.r);
    cyan+=.08*shimmer*(.24+.76*turb)+.34*(turb-.5);
    float crest=smoothstep(.79,.99,shimmer)*smoothstep(.42,.85,turb);
    cyan=mix(cyan,vec3(.86,.95,.94),.65*crest);
    cyan=mix(cyan,vec3(.87,.86,.65),.9*(1.-smoothstep(0.,85.,coast)));
    float foam=1.-smoothstep(.5,11.+19.*turb,abs(coast-9.+6.*swell.g));
    cyan=mix(cyan,vec3(.99,1.,.99),foam*(.65+.35*chop.b));
    cyan=mix(cyan,vec3(.55,.74,.85),smoothstep(-.072,.001,sy));
    meadow=mix(meadow,cyan,smoothstep(-3.,11.,coast));
    meadow=mix(meadow,sky,smoothstep(-.006,.003,sy));
  }
  if(region==1){
    meadow*=vec3(1.11,.92,.75);
    vec3 dunes=mix(vec3(1.,.9,.69),sky,smoothstep(-.05,.23,sy));
    for(int j=0;j<4;j++){
      float k=float(j);
      float pos=sx*(4.4+k*.86)+k*5.7;
      float ridge=.081-.065*k+.053*sin(pos)+.014*sin(pos*1.85+1.5);
      float shade=smoothstep(.1,.45,cos(pos-.4)-.45*(ridge-sy));
      vec3 sand=mix(vec3(.98,.75,.44),vec3(.78,.45,.21),shade);
      sand+=.096*(ridge-sy)+.004*sin(sy*510.+pos*6.);
      dunes=mix(dunes,mix(sand,vec3(1.,.905,.78),.54-.15*k),1.-smoothstep(ridge-.008,ridge+.008,sy));
    }
    meadow=mix(meadow,dunes,smoothstep(245.,645.,r));
  }
  if(region==3){
    vec3 peaks=mix(vec3(.88,.947,.995),vec3(.44,.67,.86),smoothstep(.005,.34,sy));
    for(int j=0;j<3;j++){
      float k=float(j);
      vec4 ridges=texture2D(terrain,vec2(sx*.45+.21*k,.13*k));
      float ridge=.21-.098*k-.17*abs(sin(sx*(4.5-k)+.8*k))+.088*(ridges.r-.5)+.043*(ridges.g-.5)+.014*(ridges.b-.5);
      float face=texture2D(terrain,vec2(sx*.68+sy*.57,.21*k+sy*.38)).r;
      vec3 rock=mix(vec3(.27,.415,.56),vec3(.97,.991,1.),smoothstep(.2,.7,face+.21*ridges.g-.5*(ridge-sy)));
      peaks=mix(peaks,mix(rock,vec3(.77,.85,.96),.53-k*.13),1.-smoothstep(ridge-.006,ridge+.004,sy));
    }
    meadow=mix(meadow,peaks,smoothstep(280.,740.,r));
  }
