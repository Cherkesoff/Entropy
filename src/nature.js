import * as THREE from 'three'
import { meadowMotion, meadowDormancy } from './sway.js'
import { createDeposits } from './deposits.js'
import { recolonize, shootCount } from './talusGrass.js'

// The meadow is built from seeded, bent ribbons and a small tile of noise.
// It has its own mipmapped image plane, so the lens can blur the distance
// while the brick, near grass and their shadows stay at native resolution.
const TAU = Math.PI * 2
// The rain targets span 740 × 725 mm. Keep a margin for the shadow mip levels.
const MAP_MM = 800,
  PITCH = 2.5,
  GRID = MAP_MM / PITCH
const sat = (v) => Math.max(0, Math.min(1, v))
function seed(x) {
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 4294967296
  }
}

function terrainMap() {
  const rand = seed(19061),
    size = 512
  const texels = new Uint8Array(size * size * 4)
  // Each channel is one seamless band of terrain detail.
  for (let c = 0; c < 4; c++) {
    const n = [8, 32, 128, 512][c],
      scale = n / size
    const a = Float32Array.from({ length: n * n }, rand)
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y * scale),
        row2 = (row + 1) % n
      const t = y * scale - row,
        v = t * t * (3 - 2 * t)
      for (let x = 0; x < size; x++) {
        const col = Math.floor(x * scale),
          col2 = (col + 1) % n
        const u = x * scale - col,
          w = u * u * (3 - 2 * u)
        const r0 = a[row * n + col] * (1 - w) + a[row * n + col2] * w
        const r1 = a[row2 * n + col] * (1 - w) + a[row2 * n + col2] * w
        texels[4 * (y * size + x) + c] = 255 * (r0 * (1 - v) + r1 * v)
      }
    }
  }
  const map = new THREE.DataTexture(texels, size, size)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = map.needsUpdate = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  return map
}

// Plant and soil shades are authored in display RGB. Both the offscreen
// meadow and the in-focus geometry use the same light and weather.
const skyUniforms = `
uniform float sunlight;
uniform float time, wind, wetness, cover, winter, mood, withGrass;
uniform int ground;
uniform vec3 haze;
uniform vec3 grade;
uniform sampler2D terrain;
vec3 finishColor(vec3 color, float r) {
  color = mix(color, haze, smoothstep(198., 1140., r)*.66);
  color = mix(vec3(dot(color,vec3(.3,.55,.15))*.7),color,mood);
  return min(color*grade, vec3(1.));
}
`

const earthVert = `
varying vec3 vWorld;
void main(){
  vWorld = (modelMatrix*vec4(position,1.)).xyz;
  gl_Position = projectionMatrix*viewMatrix*vec4(vWorld,1.);
}`
const earthFrag =
  skyUniforms +
  `
varying vec3 vWorld;
uniform sampler2D occlusion;
void main(){
  vec2 p = vWorld.xz;
  float r = length(p);
  vec4 a = texture2D(terrain,p*.0023);
  vec4 b = texture2D(terrain,p*.0088+vec2(.127,.35));
  vec4 c = texture2D(terrain,p*.0176);
  vec4 d = texture2D(terrain,p*.042);
  float patches = a.r*.43+a.g*.29+b.g*.16+b.b*.12;
  float grit = (a.a+b.b-.98)*1.03 + (c.a-.5)*.8;
  float clumps = smoothstep(.44,.8,.55*a.b+.45*b.g+.08*grit);
  float shadow = .45+.6*a.g+.15*c.g;
  vec3 soil = mix(vec3(.18,.129,.100), vec3(.46,.351,.246), clumps);
  soil *= shadow + .27*grit;
  soil += vec3(.12,.098,.075)*smoothstep(.72,.93,b.b*.65+c.a*.35);
  float moss = smoothstep(.29,.64,patches + .21*grit + .15*smoothstep(78.,200.,r));
  vec3 green = mix(vec3(.135,.172,.078),vec3(.38,.41,.15),a.g);
  green *= .57 + .27*grit + .43*b.b + .21*b.r;
  vec3 litter=vec3(.39,.267,.131)*(.42+.68*a.g+.40*b.b+.37*grit);
  green = mix(green,litter,smoothstep(.04,.84,winter)*.91);
  vec3 color = mix(soil,green,moss*withGrass);
  if(ground == 2){
    color = vec3(.47,.46,.421)*(.56+.36*a.r+.26*b.r+.20*grit);
    color += .1*vec3(c.g-.5);
    float seam = abs(a.r*.48+b.r*.33+c.r*.19-.54+.03*a.b);
    color *= .63 + .37*smoothstep(.0,.017,seam);
  } else if(ground == 3){
    float ripple = sin(p.y*.43+p.x*.027+4.*a.r);
    color = vec3(.84,.71,.50)*(.91+.14*a.r+.075*grit+.035*ripple);
  }
  float sunBreak = .69*a.r+.31*b.r;
  color *= (1.-wetness*.31)*(1.+withGrass*sunlight*(sunBreak-.4)*.69);
  color.rgb *= .83+.17*a.r+.05*b.b;
  color += vec3(.06,.046,.017)*smoothstep(.66,.93,b.b*.5+a.a*.5);
  float snow = smoothstep(.08,.51,cover + (b.b-.5)*.24 + (a.g-.5)*.13);
  vec3 drift=vec3(.83,.889,.965)*(.88+.14*a.g+.029*grit+.035*b.g);
  color = mix(color,drift,snow);
  // Project local support onto the earth, with a soft skirt beneath edges.
  vec2 uv = p/${MAP_MM}.0 + .5;
  float occl = textureLod(occlusion,uv,0.65).r*.52+
    textureLod(occlusion,uv,2.35).r*.29+textureLod(occlusion,uv,3.25).r*.19;
  color *= 1.-.98*occl*(1.-smoothstep(.46,.5,max(abs(uv.x-.5),abs(uv.y-.5))));
  float canopy = .43+.57*smoothstep(.15,.83,texture2D(terrain,p*.00094).r);
  color *= mix(vec3(1.),vec3(.39,.52,.56)+vec3(.95,.83,.68)*canopy,
    withGrass*smoothstep(208.,630.,r)*(1.-snow));
  gl_FragColor = vec4(finishColor(color,r), 1.);
}`

// Orientation is reconstructed in world space, including on orbit and zoom.
const skyVert = `
varying vec2 vUv;
varying vec3 vDir;
uniform mat4 rayMatrix;
void main(){
  vUv = uv;
  vDir = (rayMatrix*vec4(position.xy,1.,1.)).xyz;
  gl_Position = vec4(position.xy,.99999,1.);
}`
const skyFrag =
  skyUniforms +
  `
varying vec3 vDir;
void main(){
  vec3 dir = normalize(vDir);
  vec2 p = vec2(atan(dir.x,dir.z),dir.y)*vec2(.4775,1.6);
  vec4 t = texture2D(terrain,p);
  float brightness = smoothstep(.14,.89,.31*t.g+t.r*.67+.23*dir.y);
  vec3 col = mix(haze*.62, mix(haze*1.6,vec3(1.,.98,.86),brightness),brightness);
  col = mix(col, vec3(.73,.85,.96), smoothstep(.07,.55,dir.y));
  gl_FragColor = vec4(finishColor(col,55.),1.);
}`

const lensFrag = `
varying vec3 vDir;
varying vec2 vUv;
uniform sampler2D image;
uniform float focus;
uniform float lod;
uniform float height;
void main(){
  // Project a low plane to estimate the local circle of confusion. The
  // mip level varies continuously; no fullscreen convolution is necessary.
  vec3 d = normalize(vDir);
  float dist = max(cameraPosition.y-height,1.) / max(.002,-d.y);
  float defocus = abs(1.-focus/max(dist,1.));
  float level = max(0.,log2(max(.035,defocus-.154)*lod));
  vec3 meadow = textureLod(image,vUv,level).rgb;
  gl_FragColor = vec4(meadow,1.);
}`

// An alternate, rooted pose is authored per blade. Use the same geometry
// for the depth pass so flattened tufts cannot cast upright summer shadows.
const bendPlant = `
attribute vec3 blade;
attribute vec4 laid;
uniform vec2 stemState;
float lodging() {
  float phase = stemState.y;
  if(blade.z>3.5 && blade.z<4.5) return 0.;
  if(blade.z>2.5 && blade.z<3.5) return smoothstep(.015,.26,phase);
  if(blade.z>1.5) return smoothstep(.26,.9,phase);
  float firmness = laid.w;
  return smoothstep(.04+.25*firmness,.63+.36*firmness,phase);
}
vec3 plantPosition(vec3 p,float bend) {
  vec3 rest = mix(p,laid.xyz,bend);
  // The lens background has no depth buffer shared with the close grass.
  // Explicitly clip stalks at the snow line in both rendering passes.
  float burial = stemState.x*(14.+7.*laid.w);
  if(blade.z>3.5 && blade.z<4.5) burial = stemState.x*7.;
  if(blade.z>4.5) burial = stemState.x*(12.+5.*laid.w);
  #ifdef USE_INSTANCING
    // Break up the silhouette in both colour and shadow passes. The seed
    // belongs to the blade and rooting site, independent of plant count.
    float site = dot(instanceMatrix[3].xz,vec2(.1391,.047));
    rest.y *= .79+.29*sin(site*(.6+laid.w)+31.4*laid.w);
    burial /= max(.001,instanceMatrix[1].y);
  #endif
  rest.y-=burial;
  return rest;
}
`
const plantVert =
  skyUniforms +
  bendPlant +
  `
attribute vec3 tint;
varying vec3 vColor;
varying vec3 vBlade;
varying float vHeight;
void main(){
  vec3 p = position;
  bool pebble = blade.z>3.5 && blade.z<4.5;
  bool stalk = blade.z>4.5;
  float bend = lodging();
  #ifdef USE_INSTANCING
    // Measure flex from the new root, even on a tall deposit. Otherwise
    // the whole tuft would slide sideways with every gust.
    float h = max(0.,p.y*instanceMatrix[1].y*.02);
    p = (instanceMatrix*vec4(plantPosition(p,bend),1.)).xyz;
  #else
    float h = max(0.,p.y*.02);
  #endif
  float r = length(p.xz);
  float phase = time*1.72 + p.z*.012 + p.x*.009;
  if(!pebble){
    #ifndef USE_INSTANCING
    if(ground==1){
      p.y *= 1.13;
      p.x += blade.x*blade.y*1.3;
    }
    #endif
    // Both layers use the same travelling gusts. The roots stay fixed and
    // the tallest blades bend without the old unbounded quadratic swing.
    float flex = h*h/(1.+.17*h*h)*(1.-.94*bend);
    p.x += flex*wind*(sin(phase)+sin(.45*phase+1.15)*.6+.6);
    p.z += flex*wind*.19*sin(.73*phase+.54);
  }
  #ifdef USE_INSTANCING
    vHeight = p.y-instanceMatrix[3].y;
  #else
    p = plantPosition(p,bend);
    vHeight = p.y;
  #endif
  if(stalk) p.x+=.06*wind*bend*blade.y*blade.y*sin(phase);
  vec3 c = tint;
  #ifdef USE_INSTANCING
    float shade = sin(instanceMatrix[3].x*.22+instanceMatrix[3].z*.13);
    c = mix(c, vec3(1.14,.91,.39)*c.g, .64*smoothstep(.4,.96,shade));
    c *= vec3(1.09,.94,1.)*(.92+.19*cos(instanceMatrix[3].z*.19));
  #endif
  float dry=smoothstep(.035+.19*laid.w,.41+.31*laid.w,stemState.y);
  if(blade.z<1.5){
    float luma = dot(tint,vec3(.2,.7,.1));
    vec3 straw = mix(vec3(.63,.38,.16),vec3(.92,.74,.39),laid.w);
    c=mix(c,straw*(.24+1.25*luma)*(.81+.19*blade.y),dry);
    c *= 1.-wetness*.18;
    float canopy = .42+.21*cos(p.x*.018+p.z*.006)+.16*sin(p.z*.043)+.11*sin(p.y*.062);
    c *= vec3(1.05,1.,1.04)+vec3(.76,.60,.37)*(canopy-.29)*sunlight;
    c += vec3(.017,.039,.037)*(.47+blade.y);
    c *= mix(vec3(.79,.88,.92),vec3(1.24,1.18,1.),blade.y*.88);
  } else if(pebble){
    if(ground==2) c = vec3(c.x)*1.18;
    if(ground==3) c = vec3(.79,.65,.45)*(.63+c.r);
    c *= 1.-wetness*.23;
  } else {
    c=mix(c,vec3(.42,.266,.124)*(.62+.52*blade.y+.18*blade.x),smoothstep(.02,.36,stemState.y));
  }
  float snow = smoothstep(.1,.57,stemState.x-.14*blade.y);
  if(stalk) snow*=.51*(1.-smoothstep(.0,4.,p.y));
  c = mix(c,vec3(.85,.90,.96)*(.42+.64*c.g+.23*blade.y),snow);
  vColor = finishColor(c,r);
  float veil = smoothstep(343.,840.,r);
  vColor = mix(vColor,vColor*vec3(.49,.70,.86)+grade*vec3(.018,.021,.036),veil);
  vBlade = blade;
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`

const plantFrag = `
varying vec3 vColor;
varying vec3 vBlade;
varying float vHeight;
void main(){
  if(vHeight<0.) discard;
  vec3 col = vColor;
  if(vBlade.z<1.5){
    // A folded blade with a fine midrib.
    float fold = vBlade.x;
    float rib = 1.-smoothstep(.0,.11,abs(fold));
    float edge = smoothstep(.78,1.,abs(fold));
    col *= 1.+.096*fold+.21*rib+.14*edge;
  }
  gl_FragColor = vec4(col,1.);
}`

function batch() {
  const pos = [],
    tint = [],
    blade = [],
    laid = [],
    indices = []
  return {
    add(x, y, z, c, f, edge = 0, t = 0, id = 0, restX = x, restY = y, restZ = z, firmness = 0.5) {
      pos.push(x, y, z)
      tint.push(c[0] * f, c[1] * f, c[2] * f)
      blade.push(edge, t, id)
      laid.push(restX, restY, restZ, firmness)
      return pos.length / 3 - 1
    },
    tri(a, b, c) {
      indices.push(a, b, c)
    },
    mesh(uniforms, instances = 0) {
      const geo = new THREE.BufferGeometry()
      for (const [name, arr] of [
        ['position', pos],
        ['tint', tint],
        ['blade', blade],
      ]) {
        geo.setAttribute(name, new THREE.Float32BufferAttribute(arr, 3))
      }
      geo.setIndex(indices)
      geo.setAttribute('laid', new THREE.Float32BufferAttribute(laid, 4))
      const mat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: plantVert,
        fragmentShader: plantFrag,
        side: THREE.DoubleSide,
      })
      if (!instances) return new THREE.Mesh(geo, mat)
      const mesh = new THREE.InstancedMesh(geo, mat, instances)
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.count = 0
      mesh.visible = false
      return mesh
    },
  }
}

function vegetation(uniforms, near) {
  const out = batch(),
    stubble = near ? batch() : null,
    rand = seed(near ? 761 : 1701)
  // Separate sequence: changing the fallen pose never reseeds the summer meadow.
  const autumn = seed(near ? 34912 : 67150)
  const { sin, cos } = Math
  const room = (x, z) => Math.max(Math.abs(x) - 125, Math.abs(z) - 60)
  // Blades have an independent lean, twist and tip tangent, in small tufts.
  function ribbon(x, y, z, h, reach, w, phi, c, steps, lobes = false, id = 0, target = out) {
    const bend = 0.4 + 0.66 * rand()
    const drop = Math.max(0, reach - h * 0.35) * (0.44 + 0.3 * rand())
    const arc = rand() - 0.5,
      roll = (rand() - 0.5) * 2.7
    // Neighbouring blades fall in a common direction with a little independent
    // twist. Keep a low arch at the bend, letting the tip touch the ground.
    const firmness = autumn()
    const sweep = 0.66 * sin(x * 0.023 + z * 0.011) + 0.34 * cos(z * 0.041) + 0.86 * (autumn() - 0.5)
    const lean = sweep + 0.51 * sin(phi - sweep)
    const flatLength = Math.hypot(h, reach) * (0.72 + autumn() * 0.23)
    const fold = Math.min(7.5, h * (0.12 + firmness * 0.17))
    let edge
    for (let i = 0; i <= steps; i++) {
      const u = i / steps,
        u2 = u * u
      const mid = phi + arc * u,
        twist = mid + roll * u
      const length = (0.24 * u + 0.76 * u2) * reach
      const xx = x + length * cos(mid),
        zz = z + length * sin(mid)
      const yy = y + h * u * (1 + bend * (1 - u) * 0.74) - drop * u2
      const width = w * (lobes ? 0.15 + Math.pow(Math.sin(Math.PI * u), 0.58) : 1 - u2)
      const f = 0.26 + 0.82 * Math.pow(u, 0.82)
      const fall = lean + u * arc * 0.54
      const fx = x + cos(fall) * u * flatLength,
        fz = z + sin(fall) * u * flatLength
      const fy = y + fold * sin(Math.PI * u) * (0.65 + 0.32 * firmness) + u * (0.65 + firmness)
      const vx = sin(fall) * width,
        vz = -cos(fall) * width
      const left = target.add(
        xx + sin(twist) * width,
        yy,
        zz - cos(twist) * width,
        c,
        f,
        -1,
        u,
        id,
        fx + vx,
        fy,
        fz + vz,
        firmness,
      )
      const right = target.add(
        xx - sin(twist) * width,
        yy,
        zz + cos(twist) * width,
        c,
        f,
        1,
        u,
        id,
        fx - vx,
        fy,
        fz - vz,
        firmness,
      )
      if (i) {
        target.tri(edge, edge + 1, left)
        if (i !== steps || lobes) target.tri(left, edge + 1, right)
      }
      edge = left
    }
  }
  // Foliage density varies smoothly between clumps, with a depression
  // immediately by the specimen, and a taller meadow behind.
  for (let n = 0; n < (near ? 1010 : 2250); n++) {
    const a = rand() * TAU
    const radius = near ? 219 * Math.sqrt(rand()) : 163 + Math.pow(rand(), 1.7) * 873
    const x = radius * cos(a),
      z = radius * sin(a)
    const gap = room(x, z)
    if (gap < 1 || (!near && radius < 216 && gap < 86)) continue
    const r = sat(gap / 115)
    const cluster =
      0.54 + 0.19 * cos(x * 0.059 + z * 0.03) + 0.18 * sin(z * 0.078) + 0.1 * cos(x * 0.135 - z * 0.083)
    if (rand() > cluster + 0.22 + 0.18 * r) continue
    const size = near
      ? (4 + cluster * 18 + rand() * 12) * (0.5 + 0.74 * r)
      : (18 + cluster * 47 + rand() * 34) * (radius > 495 ? 1.48 : 1)
    const pale = rand() < 0.08
    const clump = 0.66 + rand() * 0.47 + 0.12 * r
    const yellow = 0.16 + 0.61 * rand()
    const nBlade = (near ? 4 : 3) + rand() * 3
    for (let j = 0; j < nBlade; j++) {
      const phi = rand() * TAU
      const h = size * (0.35 + 0.91 * rand())
      const reach = h * (0.12 + rand() * 0.94)
      const lum = (0.68 + rand() * 0.59) * clump * (0.78 + 0.22 * cos(phi))
      const c = pale
        ? [0.63 * lum, 0.53 * lum, 0.23 * lum]
        : [(0.12 + 0.46 * yellow) * lum, (0.4 + 0.21 * yellow) * lum, (0.075 + 0.052 * rand()) * lum]
      const w = (0.53 + rand() * 0.94) * (near ? 0.88 : 1.55)
      ribbon(x + 1.8 * rand(), -0.2, z + 1.8 * rand(), h, reach, w, phi, c, near ? 4 : 2)
    }
    if (near && rand() < 0.27) {
      for (let j = 0; j < 5; j++) {
        const h = size * (0.28 + rand() * 0.29)
        ribbon(
          x,
          -0.1,
          z,
          h,
          h * (0.45 + rand() * 0.71),
          1.25 + 1.45 * rand(),
          j * 1.256 + rand(),
          [0.16 + rand() * 0.11, 0.39 + rand() * 0.126, 0.103],
          5,
          true,
        )
      }
    }
  }

  // Small heads of oxeye daisies; white petals overlap ochre disc florets.
  function daisy(x, z, h, size, white, rigid = false) {
    const phi = rand() * TAU,
      lean = h * 0.27
    const hx = x + lean * cos(phi),
      hz = z + lean * sin(phi)
    const stem = [0.3, 0.42, 0.09]
    const firmness = autumn()
    const target = rigid ? stubble : out
    const type = rigid ? 5 : 2
    const tipX = rigid ? hx + 0.16 * h * Math.sign(x) : x + h * 0.88,
      tipZ = rigid ? hz : z + h * 0.42 * sin(phi)
    const tipY = rigid ? h * (0.82 + firmness * 0.14) : 0.6
    const bow = rigid ? 3.5 * cos(phi) : 0
    const jointX = x + (tipX - x) * 0.7 + bow,
      jointZ = z + (tipZ - z) * 0.7 - bow * 0.5
    // Several stems keep a short bent spur after the flower head is gone.
    // Both endpoints start on the stem, so it has no area while in bloom.
    if (rigid && h > 33) {
      const side = sin(phi) > 0.0 ? 1 : -1
      const spur = (offset, dy, turn) =>
        target.add(
          x + 0.7 * (hx - x),
          h * 0.7,
          z + 0.7 * (hz - z),
          stem,
          0.83,
          turn,
          0.7,
          type,
          jointX + offset,
          tipY * 0.7 + dy,
          jointZ + offset * 0.32,
          firmness,
        )
      const i = spur(-0.48, 0, -1)
      spur(0.48, 0, 1)
      spur(3.9 * side, 3.8, -1)
      spur(3.9 * side, 4.76, 1)
      spur(7.5 * side, 4.3 + 2.6 * cos(phi), 0)
      target.tri(i, i + 1, i + 2)
      target.tri(i + 1, i + 2, i + 3)
      target.tri(i + 2, i + 3, i + 4)
    }
    for (let k = 0; k < 2; k++) {
      const dx = k * 0.58,
        dz = (1 - k) * 0.58
      const i = target.add(x - dx, 0, z - dz, stem, 0.45, -1, 0, type, x - dx, 0, z - dz, firmness)
      target.add(x + dx, 0, z + dz, stem, 0.6, 1, 0, type, x + dx, 0, z + dz, firmness)
      for (const sign of [-1, 1]) {
        target.add(
          x + 0.7 * (hx - x) + dx * 0.75 * sign,
          h * 0.7,
          z + 0.7 * (hz - z) + dz * 0.75 * sign,
          stem,
          0.84,
          sign,
          0.7,
          type,
          jointX + sign * dx * 0.87,
          tipY * 0.7,
          jointZ + sign * dz * 0.87,
          firmness,
        )
      }
      target.add(
        hx - dx * 0.64,
        h,
        hz - dz * 0.64,
        stem,
        0.88,
        -1,
        1,
        type,
        tipX - dx * 0.65,
        tipY,
        tipZ - dz * 0.65,
        firmness,
      )
      target.add(
        hx + dx * 0.64,
        h,
        hz + dz * 0.64,
        stem,
        1.08,
        1,
        1,
        type,
        tipX + dx * 0.65,
        tipY - 0.55,
        tipZ + dz * 0.65,
        firmness,
      )
      target.tri(i, i + 1, i + 2)
      target.tri(i + 2, i + 1, i + 3)
      target.tri(i + 2, i + 3, i + 4)
      target.tri(i + 4, i + 3, i + 5)
    }
    const tx = rand() - 0.5,
      tz = rand() - 0.75
    const count = white ? 14 : 7
    const center = [0.99, 0.64, 0.084]
    const core = out.add(hx, h + size * 0.26, hz, center, 1.2, 0, 1, 3, hx, h, hz, firmness)
    const petal = white ? [1, 0.98, 0.91] : [1, 0.79, 0.084]
    for (let k = 0; k < count; k++) {
      const angle = (k * TAU) / count
      const crown = (rand() - 0.59) * 0.32
      function point(theta, rad, lift, c, f) {
        const dx = size * rad * cos(theta),
          dz = size * rad * sin(theta)
        return out.add(
          hx + dx,
          h + dx * tx + dz * tz + size * lift,
          hz + dz,
          c,
          f,
          0,
          1,
          3,
          hx,
          h,
          hz,
          firmness,
        )
      }
      const Y = point(angle, 0.32, 0.11, center, 0.9 + rand() * 0.3)
      const Z = point(angle + TAU / count, 0.32, 0.11, center, 0.71)
      out.tri(core, Y, Z)
      const span = (TAU / count) * 0.44,
        tone = 0.87 + rand() * 0.22
      const i = point(angle, 0.245, 0.09, petal, 0.69)
      point(angle - span, 0.78, crown * 0.6, petal, tone * 0.94)
      point(angle + span, 0.78, crown * 0.6, petal, tone)
      point(angle - span * 0.57, 1, crown, petal, tone)
      point(angle + span * 0.57, 1, crown, petal, tone * 1.1)
      out.tri(i, i + 1, i + 2)
      out.tri(i + 1, i + 2, i + 3)
      out.tri(i + 3, i + 2, i + 4)
    }
  }
  if (near) {
    for (let i = 0; i < 195; i++) {
      const side = rand() < 0.5 ? -1 : 1,
        x = rand() * 259 - 129.5,
        z = side * (60 + rand() ** 1.5 * 41)
      const h = 2 + rand() ** 1.7 * 10
      const c = [0.22 + rand() * 0.19, 0.321 + rand() * 0.24, 0.09]
      for (let j = 0; j < 4; j++)
        ribbon(
          x,
          -0.34,
          z,
          h * (0.46 + 0.7 * rand()),
          0.32 * h + rand() * 5,
          0.44 + rand() * 0.54,
          rand() * 3.14 * side,
          c,
          3,
          true,
        )
    }
    for (const f of [
      [-146, 38, 27, 6, 1],
      [-159, 40, 46, 8, 1, true],
      [-151, 26, 34, 4, 0],
      [158, -29, 42, 6, 1, true],
      [172, -6, 32, 5, 0, true],
      [161, -42, 49, 4, 0],
      [29, -139, 46, 6, 1, true],
      [-97, -123, 35, 7, 1],
      [-9, 159, 27, 4, 0],
      [-13, 154, 32, 3, 0, true],
      [133, 121, 22, 6, 1, true],
    ])
      daisy(...f)
  } else {
    for (let k = 0; k < 44; k++) {
      const a = rand() * TAU,
        r = 248 + rand() * 416
      daisy(r * cos(a), r * sin(a), 44 + rand() * 104, 4 + rand() * 7, rand() < 0.72)
    }
  }
  const mesh = out.mesh(uniforms)
  mesh.castShadow = near
  let shoots
  if (near) {
    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    mesh.customDepthMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.stemState = uniforms.stemState
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + bendPlant)
        .replace('#include <begin_vertex>', 'vec3 transformed=plantPosition(position,lodging());')
    }
    // All pioneer clumps share one small geometry. Generate it last so
    // the first frame and the meadow around other materials stay unchanged.
    const tuft = batch()
    for (let i = 0; i < 8; i++) {
      const leaf = i > 4
      const h = leaf ? 4.5 + 6 * rand() : 7 + 11 * rand()
      const tone = 0.78 + 0.29 * rand()
      const tint = [(0.15 + 0.19 * rand()) * tone, (0.36 + 0.15 * rand()) * tone, 0.08 + 0.04 * rand()]
      const angle = 2.4 * i + rand() * 0.62
      ribbon(
        0.94 * cos(angle),
        -0.25,
        0.94 * sin(angle),
        h,
        h * ((leaf ? 0.74 : 0.22) + 0.74 * rand()),
        leaf ? 1.1 + 0.78 * rand() : 0.49 + 0.5 * rand(),
        angle,
        tint,
        3,
        leaf,
        0,
        tuft,
      )
    }
    shoots = tuft.mesh(uniforms, shootCount)
    shoots.name = 'Трава на осыпи'
    shoots.customDepthMaterial = mesh.customDepthMaterial
  }
  return { mesh, stubble: stubble?.mesh(uniforms), shoots }
}

function pebbles(uniforms) {
  const out = batch(),
    rand = seed(751)
  for (let i = 0; i < 1750; i++) {
    const x = (rand() - 0.5) * 460,
      z = (rand() - 0.5) * 386
    if (Math.abs(x) < 124 && Math.abs(z) < 59) continue
    const a = rand() * TAU
    const w = (0.3 + Math.pow(rand(), 3.7) * 3.33) * sat((253 - Math.hypot(x, z)) * 0.017)
    const h = w * (0.12 + 0.48 * rand()),
      depth = w * (0.44 + 0.51 * rand())
    const light = (0.56 + 1.12 * rand()) * (i % 10 === 0 ? 1.69 : 1)
    const c = rand() < 0.52 ? [0.37, 0.32, 0.265] : [0.3, 0.233, 0.154]
    const first = out.add(x + w * 0.16, h, z, c, light * 1.12, 0, 1, 4)
    for (let n = 0; n < 6; n++) {
      const phi = (n * TAU) / 6 + a
      const dx = Math.cos(phi),
        dz = Math.sin(phi)
      const half = 0.44 + rand() * 0.16
      out.add(
        x + dx * w * half,
        h * (0.45 + 0.23 * rand()),
        z + depth * dz * half,
        c,
        light * (0.78 - 0.25 * dx + 0.15 * dz),
        0,
        0.68,
        4,
      )
      out.add(x + dx * w, -0.19, z + depth * dz, c, 0.39 * light, 0, 0, 4)
      const b = first + 1 + 2 * n,
        d = first + 1 + 2 * ((n + 1) % 6)
      out.tri(first, b, d)
      out.tri(b, d, b + 1)
      out.tri(d, b + 1, d + 1)
    }
  }
  return out.mesh(uniforms)
}

// A vertical projection of the surviving faces serves two independent queries.
// The upper envelope catches drops. The lower one controls ambient contact.
// Working in world coordinates also handles tumbling and stacked fragments.
function groundMap(contact) {
  const top = new Float32Array(GRID * GRID)
  const shade = contact.image.data
  let local = new Float32Array(0)
  const center = GRID / 2 - 0.5
  const previous = []
  let valid = false

  // Matrix changes during a fall, geometry versions during erosion. Weather
  // alone leaves both depth envelopes untouched, including their GPU texture.
  function unchanged(shards) {
    let active = 0,
      same = valid
    for (const mesh of shards) {
      if (!mesh?.visible) continue
      const { geometry: g, matrixWorld } = mesh
      const p = g.attributes.position,
        ix = g.index
      const count = g.userData.vertexCount ?? p.count
      const state = (previous[active++] ??= { matrix: new THREE.Matrix4() })
      if (
        state.position === p &&
        state.pVersion === p.version &&
        state.index === ix &&
        state.iVersion === ix?.version &&
        state.count === count &&
        state.start === g.drawRange.start &&
        state.length === g.drawRange.count &&
        state.matrix.equals(matrixWorld)
      )
        continue
      same = false
      state.position = p
      state.pVersion = p.version
      state.index = ix
      state.iVersion = ix?.version
      state.count = count
      state.start = g.drawRange.start
      state.length = g.drawRange.count
      state.matrix.copy(matrixWorld)
    }
    if (previous.length !== active) same = false
    previous.length = active
    valid = true
    return same
  }

  function impact(x, z) {
    const col = Math.floor(x / PITCH + GRID / 2)
    const row = Math.floor(z / PITCH + GRID / 2)
    return col < 0 || row < 0 || col >= GRID || row >= GRID ? 0 : top[row * GRID + col]
  }

  function project(mesh) {
    const g = mesh.geometry
    const attr = g.attributes.position
    const nv = Math.min(g.userData.vertexCount ?? attr.count, attr.count)
    if (!nv || !g.drawRange.count) return
    const m = mesh.matrixWorld.elements,
      p = attr.array,
      index = g.index?.array
    const end = Math.min(index ? index.length : nv, g.drawRange.start + g.drawRange.count)
    if (local.length < nv * 3) local = new Float32Array(3 * Math.max(1024, 2 ** Math.ceil(Math.log2(nv))))
    const v = local
    // Integer coordinates represent the centres of texels.
    for (let i = 0; i < nv * 3; i += 3) {
      const x = p[i],
        y = p[i + 1],
        z = p[i + 2]
      v[i] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / PITCH + center
      v[i + 1] = (m[2] * x + m[6] * y + m[10] * z + m[14]) / PITCH + center
      v[i + 2] = m[1] * x + m[5] * y + m[9] * z + m[13]
    }

    const finish = g.attributes.finish
    for (let k = g.drawRange.start; k + 2 < end; k += 3) {
      // The thin dust layer is cut out per pixel in the masonry shader.
      // Projecting its full triangles would blacken the visible ground
      // between grains. Keep the actual bricks, fragments and flakes.
      const kind = finish?.getX(index ? index[k] : k)
      if (kind === 3) continue
      const a = 3 * (index ? index[k] : k)
      const b = 3 * (index ? index[k + 1] : k + 1)
      const c = 3 * (index ? index[k + 2] : k + 2)
      if (a >= nv * 3 || b >= nv * 3 || c >= nv * 3) continue
      const ax = v[a],
        bx = v[b],
        cx = v[c]
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)))
      const x1 = Math.min(GRID - 1, Math.floor(Math.max(ax, bx, cx)))
      if (x1 < x0) continue
      const az = v[a + 1],
        bz = v[b + 1],
        cz = v[c + 1]
      const z0 = Math.max(0, Math.ceil(Math.min(az, bz, cz)))
      const z1 = Math.min(GRID - 1, Math.floor(Math.max(az, bz, cz)))
      if (z1 < z0) continue
      const dx = bx - ax,
        dz = bz - az,
        ex = cx - ax,
        ez = cz - az
      const area = dx * ez - dz * ex
      if (Math.abs(area) < 1e-8) continue
      const ay = v[a + 2],
        dy = v[b + 2] - ay,
        ey = v[c + 2] - ay
      for (let row = z0; row <= z1; row++) {
        for (let col = x0; col <= x1; col++) {
          const u = ((col - ax) * ez - (row - az) * ex) / area
          const w = ((row - az) * dx - (col - ax) * dz) / area
          if (u < -1e-6 || w < -1e-6 || u + w > 1.000001) continue
          const i = row * GRID + col
          const h = ay + dy * u + ey * w
          if (h > top[i]) top[i] = h
          // A continuous surface of sediment catches rain and can cover
          // the roots, but should not cast a contact shadow on itself.
          if (kind >= 4) continue
          // Near-surface contact decays with clearance above the meadow.
          const occlusion = 255 / (1 + 0.1 * Math.max(0, h)) ** 2
          if (occlusion > shade[i]) shade[i] = occlusion
        }
      }
    }
  }

  function originalGrid(frame, view) {
    const loss = frame.fields.loss,
      cut = view.cut
    const settledCells = (frame.settling || 0) / 5
    const xlim = cut === 'x' ? view.depth * 50 : 50,
      zlim = cut === 'z' ? view.depth * 24 : 24
    const ylim = cut === 'y' ? view.depth * 13 : 13
    const rubble = view.mode === 'natural' && cut === 'none' ? sat((frame.stats.loss - 0.7) * 3.3) * 48 : 0
    for (let z = 0; z < 24; z++) {
      for (let x = 0; x < 50; x++) {
        let h = 0,
          ambient = 0
        if (x < xlim && z < zlim) {
          for (let y = 0; y < ylim; y++) {
            if (loss[x + 50 * y + 650 * z] >= 0.5) continue
            if (!h) ambient = 255 / (1 + 0.24 * Math.max(0, y - settledCells))
            h = 5 * (y + 1)
          }
        }
        const i = GRID / 2 + 2 * x - 50 + GRID * (GRID / 2 + 2 * z - 24)
        const high = Math.max(0, h - 5 * settledCells)
        const dark = Math.max(ambient, rubble)
        // A 5 mm cell covers four 2.5 mm texels.
        top[i] = top[i + 1] = top[i + GRID] = top[i + GRID + 1] = high
        shade[i] = shade[i + 1] = shade[i + GRID] = shade[i + GRID + 1] = dark
      }
    }
  }
  function update(frame, view) {
    if (frame.shards && unchanged(frame.shards)) return
    top.fill(0)
    shade.fill(0)
    if (frame.shards) {
      for (const mesh of frame.shards) if (mesh?.visible) project(mesh)
    } else {
      valid = false
      previous.length = 0
      originalGrid(frame, view)
    }
    contact.needsUpdate = true
  }
  return { impact, update }
}

function precipitation(group, impact) {
  const rand = seed(6421),
    start = [],
    end = [],
    cloud = []
  for (let n = 0; n < 930; n++) {
    start.push((rand() - 0.5) * 740, rand() * 490, (rand() - 0.5) * 725)
    end.push(0, 0, 0, 0, 0, 0)
    cloud.push(0, 0, 0, 0, 0, 0)
  }
  const pos = (a) =>
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(a, 3))
  const rain = new THREE.LineSegments(
    pos(end),
    new THREE.LineBasicMaterial({
      transparent: true,
      depthWrite: false,
      opacity: 0.37,
      color: 0xdaecff,
    }),
  )
  const flakes = new THREE.Points(
    pos(cloud),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { snow: { value: 0 } },
      vertexShader: `
    uniform float snow;
    void main(){
      vec4 v = modelViewMatrix*vec4(position,1.);
      gl_Position = projectionMatrix*v;
      gl_PointSize = clamp((1.6+snow*1.23)*780./max(-v.z,1.),1.,12.);
    }`,
      fragmentShader: `
    void main(){
      float a = length(gl_PointCoord-.5);
      gl_FragColor = vec4(.93,.97,1.,.89*(1.-smoothstep(.21,.5,a)));
    }`,
    }),
  )
  for (const o of [rain, flakes]) {
    o.frustumCulled = false
    group.add(o)
  }
  function tick(t, weather, show) {
    const snow = weather.snow > weather.rain
    const rate = snow ? weather.snow : weather.rain
    flakes.visible = show && rate > 0.005
    rain.visible = flakes.visible && !snow
    if (!flakes.visible) return
    flakes.material.uniforms.snow.value = Number(snow)
    const a = rain.geometry.attributes.position,
      b = flakes.geometry.attributes.position
    const speed = snow ? 88 : 1150,
      wind = Math.min(0.65, weather.wind * 0.048)
    const count = Math.floor(850 * rate ** 0.65)
    const len = 6 + 14 * rate
    let points = 0,
      lines = 0
    rain.material.opacity = 0.18 + weather.light * 0.2
    for (let n = 0; n < count; n++) {
      const i = 3 * n
      if (snow) {
        const y = (start[i + 1] + 490 - ((t * speed) % 490)) % 490
        const x = start[i] + (256 - y) * wind + Math.sin(n + y * 0.017) * 19
        if (y >= impact(x, start[i + 2])) b.setXYZ(points++, x, y, start[i + 2])
        continue
      }
      // A fraction of the particles samples the brick more closely. Track
      // the end of each falling streak to reuse that impact for the splash.
      const close = n % 4 === 0
      const x = start[i] * (close ? 0.37 : 1),
        z = start[i + 2] * (close ? 0.21 : 1)
      const y = 490 - ((start[i + 1] * 1.3 + t * speed) % 637)
      const h = impact(x, z)
      const age = (h - y) / speed
      if (age <= 0) {
        const head = x + (h - y) * wind
        const l = len * (0.7 + (0.61 * (n % 13)) / 13)
        a.setXYZ(lines++, head, y, z)
        a.setXYZ(lines++, head - l * wind, y + l, z)
      } else {
        for (let j = 0; j < 2; j++) {
          const theta = n * 3.1 + j * 2.85
          const v = 271 + Math.cos(theta) * 113
          const rise = age * (v - 4905 * age)
          if (rise > 0) {
            const r = age * 130
            b.setXYZ(points++, x + r * Math.cos(theta), h + rise, z + r * Math.sin(theta))
          }
        }
      }
    }
    rain.geometry.setDrawRange(0, lines)
    a.needsUpdate = !snow
    flakes.geometry.setDrawRange(0, points)
    b.needsUpdate = true
  }
  return { tick }
}

// Defocused glints on distant leaves. Each glint is attached to one clump,
// not to screen pixels, so the aperture highlights follow the orbit.
function bokeh(uniforms) {
  const rand = seed(688),
    p = [],
    strength = []
  for (let i = 0; i < 111; i++) {
    const a = rand() * TAU,
      r = 301 + rand() * 698,
      y = 33 + rand() * 138
    const n = 1 + rand() * 4
    for (let j = 0; j < n; j++) {
      p.push(r * Math.cos(a) + rand() * 74, y + rand() * 58, r * Math.sin(a) + rand() * 108)
      strength.push(0.15 + rand() ** 1.8 * 0.85, 0.3 + rand() * 0.84)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  geo.setAttribute('strength', new THREE.Float32BufferAttribute(strength, 2))
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms,
    vertexShader: `
    attribute vec2 strength;
    uniform float focus, lod, sunlight, mood, winter, cover;
    varying float alpha;
    void main(){
      vec4 v = modelViewMatrix*vec4(position,1.);
      gl_Position=projectionMatrix*v;
      float blur=clamp((-v.z-focus-140.)/640.,0.,1.);
      gl_PointSize=3.+strength.y*lod*blur*2.9;
      alpha=strength.x*sunlight*mood*.56*blur;
      alpha*=1.-smoothstep(.2,.82,max(winter,cover));
    }`,
    fragmentShader: `
    varying float alpha;
    void main(){
      float r=2.*length(gl_PointCoord-.5);
      float rim=smoothstep(.35,.8,r);
      gl_FragColor=vec4(1.,.945,.61,alpha*(.71+.34*rim)*(1.-smoothstep(.64,1.,r)));
    }`,
  })
  return new THREE.Points(geo, mat)
}

function quad(uniforms, fragmentShader) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: skyVert,
      fragmentShader,
      uniforms,
      depthWrite: false,
      depthTest: false,
    }),
  )
  m.frustumCulled = false
  m.renderOrder = -9999
  return m
}

export function createNature(scene, renderer) {
  const outdoors = new THREE.Group(),
    far = new THREE.Scene()
  const hemi = new THREE.HemisphereLight(0xe7f1ff, 0xd6c9ac)
  const sun = new THREE.DirectionalLight(0xfff0d7)
  const rim = new THREE.DirectionalLight(0xfff8d7)
  rim.position.set(45, 76, -195)
  scene.add(outdoors)
  outdoors.add(hemi, sun, sun.target, rim)
  sun.castShadow = true
  const shadow = sun.shadow
  // The depth pass uses the undeformed blade bases. Only a new weather or
  // specimen frame changes this projection, not the wind in the colour pass.
  shadow.autoUpdate = false
  shadow.mapSize.set(1024, 1024)
  Object.assign(shadow.camera, { left: -240, right: 240, top: 238, bottom: -238, near: 1, far: 865 })
  shadow.camera.updateProjectionMatrix()
  shadow.normalBias = 0.47
  shadow.bias = -0.00015
  const groundShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(550, 490),
    new THREE.ShadowMaterial({ color: 0x101619, depthWrite: false }),
  )
  groundShadow.rotation.x = -Math.PI * 0.5
  groundShadow.position.y = -0.12
  groundShadow.renderOrder = -1
  groundShadow.material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec2 worldXZ;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n worldXZ = position.xy;',
      )
    shader.fragmentShader =
      'varying vec2 worldXZ;\n' +
      shader.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        'gl_FragColor.a *= 1.-smoothstep(153.,231.,length(worldXZ));\n #include <tonemapping_fragment>',
      )
  }
  groundShadow.receiveShadow = true
  outdoors.add(groundShadow)

  const image = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
  })
  const contact = new THREE.DataTexture(new Uint8Array(GRID * GRID), GRID, GRID, THREE.RedFormat)
  contact.generateMipmaps = true
  contact.minFilter = THREE.LinearMipmapLinearFilter
  contact.magFilter = THREE.LinearFilter
  const uniforms = Object.fromEntries(
    Object.entries({
      terrain: terrainMap(),
      time: 0,
      wind: 0,
      stemState: new THREE.Vector2(),
      wetness: 0,
      cover: 0,
      winter: 0,
      sunlight: 1,
      withGrass: 1,
      ground: 0,
      occlusion: contact,
      haze: new THREE.Vector3(),
      grade: new THREE.Vector3(),
      mood: 1,
      rayMatrix: new THREE.Matrix4(),
      image: image.texture,
      focus: 430,
      lod: 12,
      height: 10,
    }).map(([k, value]) => [k, { value }]),
  )
  const u = uniforms
  const earth = new THREE.Mesh(
    new THREE.PlaneGeometry(8200, 8200),
    new THREE.ShaderMaterial({
      vertexShader: earthVert,
      fragmentShader: earthFrag,
      uniforms,
    }),
  )
  earth.rotation.x = -Math.PI * 0.5
  const { mesh: grass, stubble, shoots } = vegetation(uniforms, true),
    { mesh: tall } = vegetation(uniforms, false)
  far.add(quad(uniforms, skyFrag), earth, tall, pebbles(uniforms))
  const glints = bokeh(uniforms)
  outdoors.add(quad(uniforms, lensFrag), grass, stubble, shoots, glints)
  const projection = groundMap(contact)
  const grow = recolonize(shoots, projection.impact)
  const deposits = createDeposits(outdoors, u.terrain.value, contact)
  let sedimentReady = false
  const drops = precipitation(outdoors, (x, z) => Math.max(projection.impact(x, z), deposits.height(x, z)))
  const sway = meadowMotion()
  const shown = {}
  let climate, water
  let weather = null,
    natural = true,
    dirty = true
  const prev = new THREE.Matrix4(),
    transform = new THREE.Matrix4()
  const size = new THREE.Vector2(),
    cam = new THREE.Vector3()

  function update(frame, config, view) {
    climate = config
    water = frame.stats.water
    natural = view.mode === 'natural'
    const g = (u.ground.value = ['grass', 'soil', 'stone', 'sand'].indexOf(config.ground))
    const isGrass = g === 0
    const tropical = g === 1 && config.id === 'tropics'
    glints.visible = isGrass || tropical
    stubble.visible = isGrass
    u.withGrass.value = +isGrass
    u.mood.value = natural ? 1 : 0.53
    setWeather(frame.weather, frame.years)
    projection.update(frame, view)
    grow(frame, config, view)
    deposits.update(frame, view, config)
  }
  // Seasons can advance between two geometry samples, including while the
  // mesher is busy. Keep the impact grid and sediment geometry on that sample.
  function setWeather(w, years) {
    weather = w
    u.wetness.value = sat(w.rain + 0.4 * (w.water ?? water))
    const target = w.snowTarget ?? w.snowCover
    const dormancy = meadowDormancy(years, climate, target)
    sway.aim(w.wind, target, dormancy)
    const humid = sat(w.humidity * 0.008 + w.rain * 0.46)
    const light = sat(w.light)
    const sunlit = sat(w.sun)
    const night = 1 - light
    const dusk = 0.34 * Math.sin(light * Math.PI) * (1 - humid * 0.44)
    u.grade.value.set(
      0.31 + 0.58 * light + 0.18 * sunlit + dusk,
      0.43 + 0.5 * light + 0.1 * sunlit,
      0.63 + 0.3 * light + 0.016 * sunlit - dusk * 0.28,
    )
    u.sunlight.value = sunlit
    if (w.directY > 0) sun.position.set(w.directX, w.directY, w.directZ).normalize().multiplyScalar(448)
    else sun.position.set(-255, 137 + sunlit * 216, 115)
    sun.color.setRGB(1, 0.89 - 0.46 * dusk, 0.73 - 0.7 * dusk)
    sun.intensity = 3.29 * sunlit + 0.12 * light
    rim.intensity = 0.09 + sunlit * 0.41 + 0.14 * night
    rim.color.setRGB(0.37 + 0.62 * light, 0.55 + 0.34 * light, 1 - 0.29 * light)
    hemi.intensity = 0.54 + 0.89 * light + 0.48 * (light - sunlit)
    hemi.color.setRGB(0.29 + 0.52 * light, 0.45 + 0.44 * light, 1)
    hemi.groundColor.setRGB(0.22 + 0.46 * light, 0.26 + 0.36 * light, 0.38 + 0.088 * light)
    groundShadow.material.opacity = 0.065 + sunlit * 0.56
    stubble.castShadow = natural && sunlit > 0.14
    stubble.customDepthMaterial = grass.customDepthMaterial
    shadow.needsUpdate = true
    dirty = true
  }
  function tick(dt, camera, clock) {
    if (!weather) return
    if (!sedimentReady) {
      deposits.prime(renderer, camera, scene)
      sedimentReady = true
    }
    sway.advance(dt)
    const seasonChanged = u.cover.value !== sway.cover.value || u.winter.value !== sway.winter.value
    u.cover.value = sway.cover.value
    u.winter.value = sway.winter.value
    // At this height the last arched tips lie below the snow. Cull both
    // dense batches and keep only the six woody flower stems in the foreground.
    const buried = sway.cover.value >= 0.66 && sway.winter.value >= 0.995
    tall.visible = glints.visible && !buried
    grass.visible = stubble.visible && !buried
    shoots.visible = shoots.count > 0 && !buried
    const cast = natural && u.sunlight.value > 0.26 && sway.cover.value < 0.12
    if (cast !== grass.castShadow || (seasonChanged && (cast || stubble.castShadow)))
      shadow.needsUpdate = true
    grass.castShadow = cast
    shoots.castShadow = cast
    u.wind.value = sway.wind.value
    u.stemState.value.set(sway.cover.value, sway.winter.value)
    u.time.value = clock
    Object.assign(shown, weather)
    shown.snowCover = sway.cover.value
    shown.water = weather.water ?? water
    shown.waterShift = weather.waterShift ?? 0
    shown.iceShift = weather.iceShift ?? 0
    deposits.setWeather(shown)
    drops.tick(clock, shown, natural)
    camera.updateMatrixWorld()
    transform.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const moved = !prev.equals(transform)
    if (!dirty && !moved && !seasonChanged && !(tall.visible && sway.moving)) return shown
    const gray = sat(weather.rain * 0.65 + (1 - sat(weather.light)) * 0.12)
    if (glints.visible) {
      u.haze.value.set(0.41, 0.58, 0.41)
      u.haze.value.lerp(cam.set(0.65, 0.48, 0.29), sway.winter.value)
    } else if (u.ground.value === 3) u.haze.value.set(0.94, 0.78, 0.56)
    else u.haze.value.set(0.62, 0.6, 0.48)
    u.haze.value.lerp(cam.set(0.77, 0.85, 0.96), 0.11 + 0.31 * gray + 0.72 * sway.cover.value)
    prev.copy(transform)
    dirty = false
    u.rayMatrix.value.extractRotation(camera.matrixWorld).multiply(camera.projectionMatrixInverse)
    const focus = camera.position.distanceTo(cam.set(0, 32, 0))
    u.focus.value = focus
    u.height.value = Math.min(tall.visible ? 13 * (1 - sway.winter.value) : 0, camera.position.y * 0.25)
    renderer.getDrawingBufferSize(size)
    const h = Math.round(
      Math.min(
        800,
        size.y,
        size.x / camera.aspect,
        1360 / camera.aspect,
        (camera.view?.height || size.y) * 1.4,
      ),
    )
    const w = Math.round(h * camera.aspect)
    image.setSize(Math.max(1, w), Math.max(1, h))
    u.lod.value = Math.max(2, h * 0.03)
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(image)
      renderer.render(far, camera)
    } finally {
      renderer.setRenderTarget(previous)
    }
    return shown
  }
  function dispose() {
    deposits.dispose()
    shoots.dispose()
    grass.customDepthMaterial.dispose()
    outdoors.removeFromParent()
    for (const root of [outdoors, far])
      root.traverse((o) => {
        o.geometry?.dispose()
        o.material?.dispose()
      })
    image.dispose()
    contact.dispose()
    u.terrain.value.dispose()
    shadow.dispose()
  }
  return {
    update,
    setWeather,
    tick,
    dispose,
    get moving() {
      return (
        ((tall.visible || stubble.visible) && sway.moving) ||
        sway.cover.value !== sway.cover.goal ||
        sway.winter.value !== sway.winter.goal ||
        (natural && weather && Math.max(weather.rain, weather.snow) > 0.005)
      )
    },
  }
}
