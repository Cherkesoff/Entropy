import * as T from 'three'

let tile,
  users = 0
const byte = (v) => Math.round(255 * Math.max(0, Math.min(1, v)))

// One tiled field shared by every sample. The four channels store mineral
// mottling, grain, aggregate inclusions and a network of fine drying checks.
function aggregate() {
  users++
  if (tile) return tile
  let seed = 93702
  const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
  const s = 512,
    size = s * s
  const pixels = new Uint8Array(size * 4)
  const out = new Float32Array(size)
  for (let c = 0; c < 2; c++) {
    out.fill(0.5)
    for (let j = 0; j < 4; j++) {
      const n = (c ? 64 : 4) << j
      const grid = Float32Array.from({ length: n * n }, rand)
      for (let y = 0; y < s; y++) {
        const v = (y * n) / s,
          b = v | 0,
          dy = v - b,
          r = b * n,
          t = ((b + 1) % n) * n
        for (let x = 0; x < s; x++) {
          const u = (x * n) / s,
            a = u | 0,
            dx = u - a,
            k = (a + 1) % n
          const a0 = grid[r + a] + (grid[r + k] - grid[r + a]) * dx
          const a1 = grid[t + a] + (grid[t + k] - grid[t + a]) * dx
          out[y * s + x] += (a0 + (a1 - a0) * dy - 0.5) * (0.64 - 0.127 * j)
        }
      }
    }
    for (let i = 0; i < size; i++) pixels[4 * i + c] = byte(out[i])
  }
  for (let i = 0; i < size; i++) pixels[4 * i + 2] = byte(0.47 + 0.25 * (rand() - 0.5))
  for (let i = 0; i < 5500; i++) {
    const x = rand() * s,
      y = rand() * s,
      r = 0.7 + 4.8 * rand() ** 8,
      k = rand() > 0.79 ? 0.48 : -0.49
    for (let j = Math.floor(y - r); j <= y + r; j++)
      for (let l = Math.floor(x - r); l <= x + r; l++) {
        const d = ((l - x) ** 2 + (j - y) ** 2) / (r * r),
          q = 4 * (((j + s) % s) * s + ((l + s) % s)) + 2
        pixels[q] = byte(pixels[q] / 255 + k * Math.max(0, Math.min(1, 1.42 - d * 1.5 + rand() * 0.32)))
      }
  }
  const sites = Float32Array.from({ length: 8 * 8 * 2 }, rand)
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const p = (y * s + x) * 4
      const u = x / 64 + (pixels[p] / 255 - 0.5) * 0.49 + (pixels[p + 1] / 255 - 0.5) * 0.097
      const v = y / 64 + (pixels[(p + 10933 * 4) % (4 * size)] / 255 - 0.5) * 0.61
      let a = 8,
        b = 8
      for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++)
        for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
          const h = 2 * ((i & 7) + 8 * (j & 7))
          const d = (i + 0.1 + 0.8 * sites[h] - u) ** 2 + (j + 0.1 + 0.8 * sites[h + 1] - v) ** 2
          if (d < a) {
            b = a
            a = d
          } else if (d < b) b = d
        }
      pixels[p + 3] = byte(1.7 * (Math.sqrt(b) - Math.sqrt(a)))
    }
  tile = new T.DataTexture(pixels, s, s)
  tile.wrapS = tile.wrapT = T.RepeatWrapping
  tile.magFilter = T.LinearFilter
  tile.minFilter = T.LinearMipmapLinearFilter
  tile.generateMipmaps = true
  tile.anisotropy = 2
  tile.needsUpdate = true
  return tile
}

const varyings = `
varying vec3 origin;
varying vec3 axis;
varying vec4 values;
varying vec4 layer;
`
const funcs = `
uniform sampler2D masonryNoise;
uniform vec4 climate;
uniform vec3 range;
uniform vec3 tones[5];
uniform float scan;
uniform float worldScale;
uniform float limestone;
uniform float soilType;
vec3 falseColour(float v) {
  float t=clamp((v-range.x)*range.y,0.,1.)*range.z;
  int i=min(3,int(t));
  return mix(tones[i],tones[i+1],t-float(i));
}
vec3 microNormal(vec3 n,float h){
  vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
  vec3 u=cross(dy,n),v=cross(n,dx);
  float area=dot(dx,u);
  vec3 grad=sign(area)*(dFdx(h)*u+dFdy(h)*v);
  return normalize(max(.000001,abs(area))*n-grad);
}
`
const surface = `
  vec3 n=normalize(axis);
  float mortar=step(.5,layer.x)*(1.-step(1.5,layer.x));
  float lime=step(1.5,layer.x);
  float clay=1.-mortar-lime;
  float powder=step(2.5,layer.x);
  float fracture=1.-step(-.5,layer.x);
  float seed=mix(layer.y,.29,powder);
  float damage=values.b;
  float humidity=clamp(values.r+climate.z,0.,1.);
  float ice=clamp(values.g+climate.w,0.,humidity);
  float wet=clamp((humidity-ice-.11)*1.24+climate.y*.67,0.,1.);
  vec2 uv=vec2(origin.x+.51*origin.z,origin.y+.93*origin.z);
  vec2 other=vec2(origin.x-.41*origin.y,origin.z-.77*origin.y);
  if(layer.x>3.5){
    // On a slope dy/dz may cancel the brick's oblique projection. Use
    // two rotated, nonsingular maps in the plane of the bed or section.
    vec2 p=origin.xz;
    if(layer.x>4.5 && layer.x<5.5) p=abs(n.x)>.5 ? origin.zy : origin.xy;
    if(layer.x>5.5){
      vec3 face=abs(cross(dFdx(origin),dFdy(origin)));
      if(face.x>face.y && face.x>=face.z) p=origin.zy;
      else if(face.z>face.y) p=origin.xy;
    }
    uv=mat2(.90,.44,-.44,.90)*p;
    other=mat2(.79,-.67,.67,.79)*p;
  }
  vec2 offset=vec2(seed,.73*seed);
  vec4 hue=texture2D(masonryNoise,uv*.0043+offset);
  vec4 clayGrain=texture2D(masonryNoise,other*.0087+offset.yx+.029*hue.rg);
  vec4 fine=texture2D(masonryNoise,uv*.026+offset+.019*clayGrain.r);
  vec4 speck=texture2D(masonryNoise,other*.045+offset);
  float pits=max(0.,.49-clayGrain.b)+.66*max(0.,.45-fine.b);
  float sand=max(0.,clayGrain.b-.62)+.62*max(0.,fine.b-.66);
  float variation=clamp(.17+.37*seed+.27*hue.r+.23*clayGrain.r,0.,1.);
  vec3 brick=mix(vec3(.24,.031,.013),vec3(.86,.202,.055),variation);
  brick*=mix(vec3(.84,.71,.67),vec3(1.11,1.21,1.34),seed);
  brick*=.66+.48*clayGrain.g+.27*hue.g;
  brick*=mix(vec3(.74,.67,.67),vec3(1.18,1.2,1.32),hue.r);
  vec3 cement=mix(vec3(.218,.208,.184),vec3(.67,.61,.52),hue.r);
  cement*=mix(vec3(.82,.86,.92),vec3(1.24,1.18,1.07),limestone);
  cement*=.67+.78*fine.g;
  vec3 plaster=mix(vec3(.626,.557,.43),vec3(.95,.903,.764),.6*hue.r+.4*clayGrain.r);
  float stain=clamp(.10+.58*damage+.33*layer.z+.6*(hue.r-.5),0.,1.);
  plaster*=mix(vec3(1.),vec3(.58,.47,.35),stain);
  plaster*=.87+.28*fine.g;
  vec3 body=brick*clay+cement*mortar+plaster*lime;
  // Sub-millimetre residue on the exposed underside of a released bed.
  float imprint=clay*smoothstep(.0,.44,layer.x)*
    smoothstep(.57,.74,.57*hue.g+.26*clayGrain.g+.17*fine.r);
  body=mix(body,cement,.64*imprint);
  body*=1.-min(.72,pits*(1.04-.62*lime+.48*damage));
  body=mix(body,vec3(.85,.654,.418),clamp(sand*(.94-.55*lime),0.,.58));
  float age=max(damage,.79*layer.z*lime);
  float gap=clamp((age-.17)*1.45,0.,1.);
  float fissure=(1.-smoothstep(.005,.025+.124*gap,hue.a))*
             smoothstep(.18,.70,age+.57*(clayGrain.r-.5));
  float craze=(1.-smoothstep(.003,.056,clayGrain.a))*smoothstep(.43,.88,age+.27*(hue.g-.5));
  float crack=clamp(fissure+.6*craze,0.,1.);
  body*=1.-crack*(.59+.24*lime);
  body*=1.-.33*damage;
  body*=layer.w;
  // A fresh transverse break exposes a coarser, porous interior. It is
  // coloured by the same fired material, without a dark contour or a lip.
  vec3 core=mix(vec3(.39,.091,.032),vec3(.86,.293,.123),.53*clayGrain.r+.47*hue.g);
  core*=.53+.67*fine.g+.32*speck.g;
  core*=1.-min(.59,pits*1.12);
  core=mix(core,vec3(.94,.735,.48),min(.68,sand*1.51));
  body=mix(body,core,fracture*.87);
  float deposits=step(3.5,layer.x);
  float section=0.;
  if(deposits>.5){
    // Fine grains use the same material coordinates as the coarse chips.
    // The sediment attributes are physical fractions, not random stains.
    float fines=clamp(.42*hue.g+.37*clayGrain.g+.21*fine.g,0.,1.);
    float grain=clamp(fines+.45*(speck.g-.5)+.46*(clayGrain.b-.47),0.,1.);
    vec3 fired=mix(vec3(.30,.055,.018),vec3(.86,.277,.093),.48*hue.r+.52*grain);
    vec3 pale=mix(vec3(.28,.225,.164),vec3(.75,.608,.39),grain)*mix(vec3(.76,.80,.85),vec3(1.),limestone);
    vec3 substrate=vec3(.122,.066,.028);
    if(soilType< -1.5) substrate=vec3(.48,.348,.18);
    if(soilType< -2.5) substrate=vec3(.21,.173,.147);
    if(soilType< -3.5) substrate=mix(vec3(.076,.053,.027),vec3(.103,.109,.032),hue.r);
    if(layer.x>5.5){
      body=mix(pale,fired,layer.y);
      body=mix(body,substrate,.43*layer.w);
      body*=mix(.39,1.29,layer.z)*mix(.24,1.12,values.w);
    }else{
      section=max(step(4.5,layer.x),smoothstep(.1,2.,values.w));
      float cover=smoothstep(.15,3.8,layer.z+1.6*(grain-.5)+1.4*(hue.r-.5));
      float washed=clamp(.07+.86*layer.y+.76*(hue.r-.5)+.53*(clayGrain.r-.5),0.,1.);
      vec3 dust=mix(pale,fired,washed);
      float gravel=smoothstep(.51,.68,clayGrain.b+.31*(fine.g-.5)+.23*(hue.g-.5));
      dust=mix(dust,mix(pale*1.19,fired*.72,step(fine.r,layer.y)),gravel*(.43+.55*clamp(values.b,0.,1.)));
      float colonized=clamp(layer.w*(.17+.87*clayGrain.r+.76*hue.g),0.,1.);
      float fresh=cover*(1.-colonized*(.89-.45*section));
      body=mix(substrate,dust,fresh);
      body*=.27+1.14*grain+.30*hue.r;
      body*=.64+.65*clayGrain.r+.09*hue.g;
      if(section>.01){
        // A mottled, stratified cross-section. Horizons are illustrative,
        // not sampled event boundaries. Values.w is depth below the skin.
        float horizon=texture2D(masonryNoise,vec2((origin.x+origin.z)*.0015,
          origin.y*.011+.125*hue.r+.051*clayGrain.r)).r;
        body*=mix(1.,.52+.96*horizon,section);
        float below=values.w-layer.z;
        float subsoil=smoothstep(-.5,2.,below);
        float enriched=1.-smoothstep(-1.,2.,below-values.b);
        vec3 mineral=mix(substrate,mix(pale,fired,.74),(.13+.34*gravel)*enriched);
        body=mix(body,mineral*(.36+.97*grain+.21*horizon),section*subsoil);
      }
      if(soilType< -3.5){
        float moss=smoothstep(.42,.88,.53*hue.r+.36*clayGrain.r+.35*grain);
        moss*=smoothstep(.2,.82,colonized+.37*(1.-cover))*(1.-section);
        body=mix(body,mix(vec3(.049,.064,.014),vec3(.18,.216,.047),grain),moss);
      }
    }
    crack=0.;
  }else if(powder>.5){
    float sandiness=clamp(.24+hue.g*.64+speck.b-.48,.08,1.3);
    vec3 dust=mix(vec3(.26,.205,.135),vec3(.385,.111,.044),layer.y);
    dust=mix(dust,vec3(.52,.38,.244),smoothstep(.68,.95,fine.b)*.71);
    float trace=clamp(layer.z*3.1+.36*(hue.r-.5),0.,1.);
    body=mix(vec3(.069,.048,.024),dust,trace)*(.31+1.05*sandiness);
    if(layer.y<0.){
      vec3 soil=vec3(.088,.049,.021);
      if(layer.y< -1.5) soil=vec3(.58,.418,.21);
      if(layer.y< -2.5) soil=vec3(.21,.173,.147);
      if(layer.y< -3.5) soil=mix(vec3(.059,.045,.02),vec3(.078,.13,.024),hue.r);
      body=soil*(.56+.86*sandiness)*(.82+.21*layer.z);
    }
    body*=.61+.62*clayGrain.r;
  }
  body*=mix(vec3(1.),vec3(.36,.31,.26),wet);
  body*=.88+.24*speck.g;
  float snow=smoothstep(.22,.71,climate.x*1.56+.31*(hue.g-.5)+.19*(fine.g-.5));
  snow*=smoothstep(.29,.82,n.y+.29*(hue.r-.5))*(1.-section);
  float frost=clamp((ice-.07)*1.5,0.,1.);
  body=mix(body,vec3(.53,.69,.78)*(.76+.41*fine.g),frost*.69);
  body=mix(body,vec3(.86,.91,.97)*(.94+.1*speck.g),snow);
  diffuseColor.rgb=body;
  roughnessFactor=mix(.92,.44,wet*(1.-snow));
  float h=(.59*(clayGrain.g-.5)+.36*(fine.g-.5)+.15*(speck.g-.5)-.44*pits-.42*crack);
  normal=microNormal(normal,h*worldScale*(1.-.52*lime+.38*powder+.67*fracture)*(1.-.8*snow)*(1.-.22*wet));
  if(deposits>.5){
    if(layer.x<4.5 && origin.y<.03+.41*hue.g+.23*fine.b) discard;
  }else if(powder>.5){
    if(layer.y>=0. && layer.z<.013+.09*hue.g+.047*fine.b) discard;
    if(layer.y<0. && layer.z<.009+.06*hue.g+.052*fine.b) discard;
  }
`

export function masonryFinish(scales) {
  const uniforms = {
    masonryNoise: { value: aggregate() },
    climate: { value: new T.Vector4() },
    range: { value: new T.Vector3() },
    tones: { value: Array.from({ length: 5 }, () => new T.Color()) },
    scan: { value: 0 },
    worldScale: { value: 1 },
    limestone: { value: 1 },
    soilType: { value: -4 },
  }
  const material = new T.MeshStandardMaterial({ roughness: 0.92 })
  material.customProgramCacheKey = () => 'masonry-faces-2'
  material.onBeforeCompile = (program) => {
    Object.assign(program.uniforms, uniforms)
    program.vertexShader = program.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${varyings}
        attribute vec3 site;
        attribute vec4 state;
        attribute vec4 finish;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        origin=site; axis=normal; values=state; layer=finish;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        // The clay and the sediment are sliced at exactly the same plane.
        // Give the solid cap priority at a shared pixel without moving
        // either surface in the scene, collision grid or material probe.
        if(finish.x==5. || (finish.x==4. && state.w>0.))
          gl_Position.z+=.00000095*gl_Position.w;`,
      )
    program.fragmentShader = program.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${varyings}
        ${funcs}`,
      )
      .replace('#include <normal_fragment_maps>', surface)
      .replace(
        '#include <opaque_fragment>',
        `
        if(range.z>0.){
          outgoingLight=falseColour(values.w)*(.80+.16*dot(n,normalize(vec3(-.2,.88,.42))))*layer.w;
        }else if(scan>.5){
          float rim=pow(1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.),2.);
          vec3 beam=mix(vec3(.054,.46,.74),vec3(.47,.85,.85),mortar);
          outgoingLight=mix(beam,vec3(1.,.32,.08),clamp(.84*damage+.26*layer.z,0.,1.))*(.64+.53*rim);
          diffuseColor.a=(.24+.47*rim+.22*damage)*(1.-.60*lime);
        }
        #include <opaque_fragment>`,
      )
  }
  function setWeather(w) {
    uniforms.climate.value.set(w.snowCover ?? 0, w.rain ?? 0, w.waterShift ?? 0, w.iceShift ?? 0)
  }
  function update(frame, view) {
    setWeather(frame.weather)
    uniforms.worldScale.value = frame.material === 'wall' ? 0.24 : 1
    uniforms.limestone.value = Number(frame.masonry.mortar === 'lime')
    uniforms.soilType.value = frame.masonry.ground?.tint ?? -4
    const scale = scales[view.mode]
    if (scale) {
      const { min, max, colors } = scale
      uniforms.range.value.set(min, 1 / (max - min), colors.length - 1)
      uniforms.tones.value.forEach((v, i) => v.set(colors[Math.min(i, colors.length - 1)]))
    } else uniforms.range.value.set(0, 0, 0)
    const xray = view.mode === 'xray'
    if (xray !== material.transparent) {
      uniforms.scan.value = +xray
      material.transparent = xray
      material.depthWrite = !xray
      material.side = xray ? T.DoubleSide : T.FrontSide
      material.needsUpdate = true
    }
  }
  function dispose() {
    material.dispose()
    if (--users === 0) {
      tile.dispose()
      tile = null
    }
  }
  return { material, update, setWeather, dispose }
}
