import * as THREE from 'three'

// One shared, offline mipmapped tile. Its channels represent different
// physical scales: broad mottling, oxide grains, pits and grinding marks.
function source(seed) {
  let x = seed >>> 0
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 4294967296
  }
}

const byte = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255)
let shared
let users = 0

function surfaceTexture() {
  users++
  if (shared) return shared
  const side = 512,
    size = side * side
  const data = new Uint8Array(size * 4)
  const rand = source(70977)
  const channel = new Float32Array(size)
  function noise(nx, ny, strength) {
    const grid = Float32Array.from({ length: nx * ny }, rand)
    for (let y = 0; y < side; y++) {
      const fy = (y * ny) / side,
        j = fy | 0,
        v = fy - j
      const t = v * v * (3 - 2 * v),
        r = nx * j,
        s = nx * ((j + 1) % ny)
      for (let x = 0; x < side; x++) {
        const fx = (x * nx) / side,
          i = fx | 0,
          k = (i + 1) % nx
        const u = fx - i,
          a = u * u * (3 - 2 * u)
        const lo = grid[r + i] * (1 - a) + grid[r + k] * a
        const hi = grid[s + i] * (1 - a) + grid[s + k] * a
        channel[y * side + x] += (lo * (1 - t) + hi * t - 0.5) * strength
      }
    }
  }
  for (const [k, frequency] of [
    [0, 5],
    [1, 45],
  ]) {
    channel.fill(0.5)
    noise(frequency, frequency, 0.66)
    noise(2 * frequency, 2 * frequency, 0.41)
    noise(4 * frequency, 4 * frequency, 0.33)
    noise(8 * frequency, 8 * frequency, 0.22)
    for (let i = 0; i < size; i++) data[4 * i + k] = byte(channel[i])
  }
  // Small pits, with ragged edges and a long tail of larger cavities.
  for (let k = 0; k < 12000; k++) {
    const x = rand() * side,
      y = rand() * side
    const radius = 0.64 + 4.65 * rand() ** 8,
      depth = 0.43 + 0.57 * rand()
    for (let j = Math.floor(y - radius); j <= y + radius; j++) {
      for (let i = Math.floor(x - radius); i <= x + radius; i++) {
        const p = 4 * (((j + side) % side) * side + ((i + side) % side))
        const d = ((i - x) ** 2 + (j - y) ** 2) / (radius * radius)
        data[p + 2] = Math.max(data[p + 2], byte(depth * (1.15 - d + 0.34 * (rand() - 0.5))))
      }
    }
  }
  // Transverse position is nearly fixed along an individual tool pass.
  channel.fill(0.5)
  noise(3, 83, 0.39)
  noise(11, 213, 0.48)
  noise(37, 512, 0.63)
  for (let j = 0; j < 380; j++) {
    const x = rand() * side,
      y = (rand() * side) | 0,
      span = 15 + rand() ** 2 * 297
    const alpha = (rand() - 0.55) * 0.63
    for (let dx = 0; dx < span; dx++) {
      const t = dx / span
      channel[side * y + (((x + dx) | 0) % side)] += 4 * t * (1 - t) * alpha
    }
  }
  for (let i = 0; i < size; i++) data[4 * i + 3] = byte(channel[i])
  shared = new THREE.DataTexture(data, side, side)
  shared.wrapS = shared.wrapT = THREE.RepeatWrapping
  shared.magFilter = THREE.LinearFilter
  shared.minFilter = THREE.LinearMipmapLinearFilter
  shared.generateMipmaps = true
  shared.anisotropy = 2
  shared.needsUpdate = true
  return shared
}

const varyings = `
varying vec3 steelPoint;
varying vec3 steelNormal;
varying vec4 steelState;
varying float steelLoss;
`
const helpers = `
uniform sampler2D finishMap;
uniform vec4 millOffset;
uniform vec4 steelWeather; // ambient light, direct sun, snow cover and rain
uniform vec2 steelShift;
uniform vec3 steelSun;
uniform vec3 groundTone;
uniform vec2 recession;
uniform vec4 section;
uniform vec3 scaleParams;
uniform vec3 legend[5];

vec3 steelRamp(float value) {
  float t=clamp((value-scaleParams.x)*scaleParams.y,0.,1.)*scaleParams.z;
  int i=min(3,int(t));
  return mix(legend[i],legend[i+1],t-float(i));
}

vec3 scaledRelief(vec3 n,float h) {
  vec3 dx=dFdx(-vViewPosition), dy=dFdy(-vViewPosition);
  vec3 u=cross(dy,n), v=cross(n,dx);
  float area=dot(dx,u);
  vec3 g=sign(area)*(dFdx(h)*u+dFdy(h)*v);
  return normalize(max(.000001,abs(area))*n-g);
}

// A rough, distant sky and ground proxy. Reflection directions are world
// vectors, so a moving camera changes the highlights, not the surface pattern.
// The broad horizon and sky lobes approximate a filtered reflection without
// a second scene render or an environment-map download.
vec3 steelLandscape(vec3 r,float gloss) {
  float daylight=steelWeather.x;
  float sun=steelWeather.y;
  float snow=steelWeather.z;
  float dusk=daylight*(1.-daylight)*3.2;
  float cloud=texture2D(finishMap,r.xz*.54+vec2(.17,.61)).r;
  float air=clamp(.24+sun-.29*steelWeather.w,0.,1.);
  vec3 horizon=mix(vec3(.94,1.02,1.08),vec3(1.08,.67,.39),dusk*air);
  vec3 zenith=mix(vec3(.52,.585,.65),vec3(.20,.39,.69),air);
  vec3 sky=mix(horizon,zenith,smoothstep(.04,1.03,r.y+.21*(cloud-.5)));
  sky+=vec3(.38,.34,.29)*smoothstep(.41,.9,cloud)*air;
  float field=.55*cloud+.45*texture2D(finishMap,r.xz*.82+r.yy*.26).r;
  vec3 earth=mix(groundTone,vec3(.61,.71,.83),snow);
  earth=mix(earth,vec3(.215,.24,.269),.23+.36*field);
  earth*=.63+.8*field;
  float width=.65-.33*gloss;
  float skyline=r.y-.064+(field-.5)*.24;
  vec3 environment=mix(earth,sky,smoothstep(-width,width,skyline));
  // Wide lobe from the sunlit part of the sky, in addition to the direct
  // shadowed GGX highlight provided by MeshStandardMaterial.
  float cosine=max(0.,dot(r,steelSun));
  float flare=cosine*cosine;
  flare*=flare;
  environment+=sun*vec3(1.02,.92,.79)*(.45*flare+1.4*flare*flare*flare);
  return environment*mix(vec3(.044,.075,.137),vec3(1.),daylight);
}
`

const steelFinish = `
  vec3 p=steelPoint;
  vec3 localN=normalize(steelNormal);
  vec3 w=localN*localN;
  w*=w;
  w/=max(.0001,dot(w,vec3(1.)));
  float cut=1.-smoothstep(.025,.75,section.w-dot(section.xyz,p));
  float coating=1.-cut;
  float loss=clamp(steelLoss,0.,1.);
  float damage=clamp(steelState.b,0.,1.);
  float moisture=clamp(steelState.r+steelShift.x,0.,1.);
  float ice=clamp(steelState.g+steelShift.y,0.,1.)*coating;
  float film=clamp(moisture+.44*steelWeather.w,0.,1.)*coating*(1.-ice);

  // The cut ends are sawed across the length. Rolling and finishing marks
  // on the long sides instead follow X. Coordinates remain in the metal.
  vec2 start=millOffset.xy, offset=millOffset.zw;
  vec2 faceX=p.zy*vec2(.009,.058)+offset;
  vec2 faceY=p.xz*vec2(.0031,.042)+start;
  vec2 faceZ=p.xy*vec2(.0043,.048)+offset.yx;
  float tool=texture2D(finishMap,faceX).a*w.x
          +texture2D(finishMap,faceY).a*w.y
          +texture2D(finishMap,faceZ).a*w.z;
  float scratch=(tool-.5)*(.78+.46*w.x);
  // Two oblique samples of the volume maintain the same oxide field right
  // around a chamfer, even when the rolling directions change at the corner.
  vec2 a=vec2(p.x+.54*p.y,p.z+.82*p.y);
  vec2 b=vec2(p.z-.47*p.x,p.y-.65*p.x);
  vec4 broad=texture2D(finishMap,a*.0065+start);
  vec4 flake=texture2D(finishMap,b*.0131+offset+.058*broad.rg);
  vec4 dust=texture2D(finishMap,a*.032+offset+.064*flake.rg);
  vec4 fine=texture2D(finishMap,b*.061+start+.04*dust.gr);
  float grain=.53*dust.g+.47*fine.g;
  float mottling=(broad.r-.5)*.54+(flake.r-.5)*.48+(dust.r-.5)*.26+(grain-.5)*.25;
  float nucleus=clamp(.48+1.46*mottling-.29*broad.b-.14*flake.b,0.,1.);
  float resistance=smoothstep(.01,.94,nucleus);
  float delta=damage-resistance+.066*damage*damage;
  float stained=smoothstep(.0,.09,damage)*coating;
  float rust=smoothstep(-.05,.062,delta)*stained;
  float halo=stained*smoothstep(-.275,.06,delta);
  float specks=max(dust.b,fine.b*.71);
  float pitting=clamp(.47*loss+.45*recession.x+.18*recession.y,0.,1.);
  float pit=clamp(.9*broad.b+.52*flake.b+.49*specks,0.,1.)*rust;
  float scale=clamp(.63*damage+.36*pitting+.35*(flake.g-.5)+.85*(dust.r-.5)+.44*(broad.g-.5),0.,1.);
  float activeEdge=1.-smoothstep(.02,.24,abs(damage-resistance));
  float bloom=clamp(.52+.55*(broad.g-.5)+.73*(grain-.5)+.34*activeEdge,0.,1.);
  vec3 oxide=mix(vec3(.321,.067,.017),vec3(.826,.263,.049),bloom);
  vec3 hematite=mix(vec3(.041,.032,.030),vec3(.242,.056,.021),dust.g);
  oxide=mix(oxide,hematite,smoothstep(.45,1.05,scale)*(.92-.28*activeEdge));
  oxide*=clamp(.61+.8*grain+.43*(fine.r-.5),.40,1.49);
  oxide*=1.-pit*(.49+.32*pitting);
  oxide*=mix(vec3(1.),vec3(.42,.32,.28),film);

  vec3 steel=vec3(.56,.619,.70)*(1.+.56*scratch+.105*(broad.g-.5)+.11*(grain-.5));
  steel*=mix(.96,1.15,cut);
  steel*=mix(vec3(1.),vec3(.58,.41,.26),halo);
  steel*=1.-.41*damage*coating;
  vec3 colour=mix(steel,oxide,rust);
  float upwards=inverseTransformDirection(normal,viewMatrix).y;
  float snow=smoothstep(.18,.73,1.43*steelWeather.z+.38*(broad.g-.5)+.19*(dust.r-.5));
  snow*=smoothstep(.42,.88,upwards+.23*(flake.r-.5))*coating;
  float frost=ice*smoothstep(.12,.87,.41+.44*grain+.33*(broad.g-.5));
  colour=mix(colour,vec3(.59,.74,.83)*(.75+.46*grain),frost);
  colour=mix(colour,vec3(.85,.90,.97)*(.94+.11*grain),snow);
  float ambient=.65+.35*smoothstep(-2.,12.,p.y);
  diffuseColor.rgb=colour*ambient;
  float bare=(1.-rust)*(1.-frost)*(1.-snow);
  metalnessFactor=.92*bare;
  float drag=clamp(.324-.21*scratch+.10*w.x+.06*(broad.r-.5),.21,.52);
  roughnessFactor=mix(mix(drag,.87,rust),.215+.14*rust,film);
  roughnessFactor=mix(roughnessFactor,.59,frost);
  roughnessFactor=mix(roughnessFactor,.93,snow);
  float relief=.037*scratch+.023*(grain-.5);
  relief+=rust*(.19*(flake.g-.5)+.24*(dust.g-.5)+.11*(fine.g-.5))-.31*pit;
  normal=scaledRelief(normal,relief*(1.-snow*.82)*(1.-film*.52));
`

const environment = `
  if(scaleParams.z>0.) {
    float form=.68+.24*dot(localN,normalize(vec3(-.25,.84,.69)))+.11*cut;
    outgoingLight=steelRamp(steelState.w)*form;
  } else {
    vec3 v=normalize(vViewPosition);
    float facing=clamp(dot(v,normal),0.,1.);
    vec3 r=inverseTransformDirection(reflect(-v,normal),viewMatrix);
    vec3 env=steelLandscape(r,1.-roughnessFactor);
    float grazing=pow(1.-facing,4.);
    vec3 tint=mix(steel,vec3(.96,.979,1.),grazing);
    float clearcoat=(film*.092+frost*.25)*(1.-snow);
    // The local grinding direction broadens the highlight across the fine
    // scratches. Reconstruct the tangent even for a newly exposed section.
    vec3 tangent=dFdx(-vViewPosition)*mix(dFdy(p.y),dFdy(p.z),w.y)
                -dFdy(-vViewPosition)*mix(dFdx(p.y),dFdx(p.z),w.y);
    tangent*=inversesqrt(max(1.e-12,dot(tangent,tangent)));
    vec3 sunDir=mat3(viewMatrix)*steelSun;
    float axial=dot(tangent,v+sunDir);
    float stripe=1./(1.+24.*axial*axial);
    float glint=max(0.,dot(normal,sunDir))*steelWeather.y*stripe;
    env+=vec3(1.03,.96,.83)*glint*(.86+.92*stripe);
    vec3 reflected=env*(bare*tint*(.92-.23*roughnessFactor)+clearcoat);
    outgoingLight+=reflected*ambient;
    vec3 bright=max(vec3(0.),outgoingLight-.76);
    outgoingLight=min(outgoingLight,vec3(.76))+bright/(1.+bright*4.2);
  }
  #include <opaque_fragment>
`

const terrain = {
  grass: [0.149, 0.197, 0.133],
  soil: [0.128, 0.108, 0.086],
  stone: [0.27, 0.28, 0.285],
  sand: [0.53, 0.408, 0.235],
}

export function steelMaterial(scales) {
  const uniforms = {
    finishMap: { value: surfaceTexture() },
    millOffset: { value: new THREE.Vector4() },
    steelWeather: { value: new THREE.Vector4(1, 0.7, 0, 0) },
    steelSun: { value: new THREE.Vector3(-0.58, 0.74, 0.33) },
    groundTone: { value: new THREE.Vector3() },
    steelShift: { value: new THREE.Vector2() },
    recession: { value: new THREE.Vector2() },
    section: { value: new THREE.Vector4() },
    scaleParams: { value: new THREE.Vector3() },
    legend: { value: Array.from({ length: 5 }, () => new THREE.Color()) },
  }
  const shader = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.92 })
  shader.customProgramCacheKey = () => 'entropy-steel-1'
  shader.onBeforeCompile = (program) => {
    Object.assign(program.uniforms, uniforms)
    program.vertexShader = program.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${varyings}
        attribute vec4 clay;
        attribute vec3 fault;
        attribute vec3 materialPoint;
        attribute vec3 materialNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        steelPoint=materialPoint; steelNormal=materialNormal;
        steelState=clay; steelLoss=fault.z;`,
      )
    program.fragmentShader = program.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${varyings}
        ${helpers}`,
      )
      .replace('#include <normal_fragment_maps>', steelFinish)
      .replace('#include <opaque_fragment>', environment)
  }

  let previous
  function setWeather(w) {
    if (uniforms.scaleParams.value.z) return
    const strength = w.sun ?? 0
    uniforms.steelWeather.value.set(w.light ?? 1, strength, w.snowCover ?? 0, w.rain ?? 0)
    const s = uniforms.steelSun.value
    if (w.directY > 0) s.set(w.directX ?? 0, w.directY, w.directZ ?? 0)
    else s.set(-255, 137 + 216 * strength, 115)
    s.normalize()
    uniforms.steelShift.value.set(w.waterShift ?? 0, w.iceShift ?? 0)
  }

  function update(frame, view) {
    const { seed } = frame.fractures
    if (seed !== previous) {
      previous = seed
      const rand = source(seed)
      uniforms.millOffset.value.set(rand(), rand(), rand(), rand())
    }
    const scale = scales[view.mode]
    if (scale) {
      const { min, max, colors } = scale
      uniforms.scaleParams.value.set(min, 1 / (max - min), colors.length - 1)
      uniforms.legend.value.forEach((v, i) => v.set(colors[Math.min(i, colors.length - 1)]))
    } else uniforms.scaleParams.value.set(0, 0, 0)
    setWeather(frame.weather)
    const depth = frame.stats.penetration ?? 0,
      pit = frame.stats.maxPit ?? 0
    uniforms.recession.value.set(depth / (depth + 0.55), pit / (pit + 1.4))
    uniforms.groundTone.value.fromArray(terrain[frame.ground] ?? terrain.grass)
    const section = uniforms.section.value
    if (view.cut === 'x') section.set(1, 0, 0, view.depth * 250 - 125)
    else if (view.cut === 'y') section.set(0, 1, 0, view.depth * 65)
    else if (view.cut === 'z') section.set(0, 0, 1, view.depth * 120 - 60)
    else section.set(0, 0, 0, 1000)
  }

  function dispose() {
    shader.dispose()
    if (--users === 0) {
      shared.dispose()
      shared = null
    }
  }
  return { shader, update, setWeather, dispose }
}
