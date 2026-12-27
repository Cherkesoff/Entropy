import * as THREE from 'three'
import { soloSections, sectionShader } from './soloSection.js'
import { fragmentSurfaces } from './brickSurface.js'
import { settleIslands } from './islands.js'
import { fragmentBatch } from './fragmentBatch.js'
import { birchMaterial } from './birchMaterial.js'
import { steelMaterial } from './steelMaterial.js'
import { stoneAtlas, concreteColor, concreteHelpers } from './concreteMaterial.js'

export const scales = {
  temp: { min: -30, max: 50, colors: ['#4841d4', '#389ef5', '#67e3d8', '#f5d252', '#e54224'] },
  water: { min: 0, max: 1, colors: ['#eace91', '#77d9d3', '#308edd', '#252b8e'] },
  ice: { min: 0, max: 1, colors: ['#212a4e', '#346abe', '#52cef1', '#e0ffff'] },
  stress: { min: 0, max: 3, colors: ['#332556', '#9b3886', '#f4774c', '#ffe56a'] },
  damage: { min: 0, max: 1, colors: ['#214c52', '#9fab56', '#fbc351', '#f06836', '#951c39'] },
  porosity: { min: 0.15, max: 0.5, colors: ['#372d5b', '#386196', '#26b699', '#eee47f'] },
}

const woodScales = {
  ...scales,
  porosity: { ...scales.porosity, min: 0.45, max: 0.9 },
  ice: { ...scales.ice, max: 0.7 },
}
const steelScales = {
  ...scales,
  porosity: { min: 0, max: 1, colors: ['#28394e', '#448fb0', '#b6c798', '#ec9849', '#c13922'] },
  damage: { min: 0, max: 1, colors: ['#253a50', '#7794ad', '#ffcc71', '#e06930', '#8c251d'] },
}
const concreteScales = { ...scales, porosity: { ...scales.porosity, min: 0, max: 0.4 } }
const masonryScales = { ...scales, porosity: { ...scales.porosity, min: 0, max: 0.55 } }
export const scalesFor = (material) =>
  material === 'concrete'
    ? concreteScales
    : material === 'wall' || material === 'plastered'
      ? masonryScales
      : material === 'steel'
        ? steelScales
        : material === 'birch'
          ? woodScales
          : scales

function seed(n) {
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
}
const clamp = (v) => Math.min(1, Math.max(0, v))
const byte = (v) => Math.round(clamp(v) * 255)

// Tiled aggregate made with a seeded multi-resolution height field, quartz
// grains and irregular air pockets. Packed in linear channels to avoid external
// assets or network access when opening the file offline.
let aggregate
let users = 0
function ochreMap() {
  ++users
  if (aggregate) return aggregate
  const s = 512,
    count = s * s,
    rand = seed(8365),
    rgba = new Uint8Array(count * 4)
  const height = new Float32Array(count),
    pigment = new Float32Array(count),
    pit = new Float32Array(count)
  for (let n = 4; n <= s; n *= 2) {
    const sample = Float32Array.from({ length: n * n }, rand)
    const f = n / s
    for (let i = 0; i < count; i++) {
      const x = (i % s) * f,
        y = ((i / s) | 0) * f,
        ix = x | 0,
        iy = y | 0
      const x0 = ix,
        x1 = (ix + 1) % n,
        y0 = iy * n,
        y1 = ((iy + 1) % n) * n
      const u = x - ix,
        v = y - iy
      const lo = sample[x0 + y0] * (1 - u) + sample[x1 + y0] * u
      const hi = sample[x0 + y1] * (1 - u) + sample[x1 + y1] * u
      const a = lo * (1 - v) + hi * v - 0.5
      height[i] += a * (n >= 64 ? 0.135 : 0.065)
      pigment[i] += a * (n >= 64 ? 0.2 : 0.37)
    }
  }
  // Random, slightly elongated pits and inclusions distributed over the tile.
  for (let j = 0; j < 3200; j++) {
    const x = rand() * s,
      y = rand() * s,
      r = 0.7 + 5.25 * rand() ** 9,
      ratio = 0.38 + rand() * 0.63
    const strength = rand() < 0.22 ? -0.73 : 0.45 + 0.55 * rand()
    const c = Math.cos(j),
      sn = Math.sin(j)
    for (let yy = Math.floor(y - r); yy <= y + r; yy++)
      for (let xx = Math.floor(x - r); xx <= x + r; xx++) {
        const dx = xx - x,
          dy = yy - y
        const d = ((dx * c + dy * sn) ** 2 + ((dy * c - dx * sn) / ratio) ** 2) / (r * r)
        const q = clamp(1.34 - d * 1.5 + rand() * 0.45 - 0.23)
        const i = ((xx + s) % s) + s * ((yy + s) % s)
        pit[i] += strength * q
      }
  }
  for (let i = 0; i < count; i++) {
    const spark = rand() - 0.5
    rgba[i * 4] = byte(0.5 + pigment[i])
    rgba[i * 4 + 1] = byte(0.56 + height[i] - 0.52 * pit[i] + spark * 0.11)
    rgba[i * 4 + 2] = byte(0.52 + 0.3 * height[i] - 0.57 * pit[i] + spark * 0.3)
    rgba[i * 4 + 3] = byte(0.5 + spark)
  }
  const map = new THREE.DataTexture(rgba, s, s)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.anisotropy = 4
  map.generateMipmaps = true
  map.needsUpdate = true
  aggregate = map
  return map
}

const varying = `
varying vec3 localPos;
varying vec3 localN;
varying vec4 condition;
varying vec3 seams;
varying vec2 fractureData;
`

const clayShader = `
uniform sampler2D grain;
uniform vec3 exposure;
uniform vec2 climateShift;
uniform float powderCover;
uniform vec4 section;
uniform vec3 scaleParams;
uniform vec3 legend[5];

vec4 projectGrain(vec3 uv, vec3 w) {
  return texture2D(grain,uv.zy)*w.x + texture2D(grain,uv.xz)*w.y + texture2D(grain,uv.xy)*w.z;
}

vec3 ramp(float v) {
  float at=clamp((v-scaleParams.x)*scaleParams.y,0.,1.)*scaleParams.z;
  int i=min(3,int(at));
  return mix(legend[i],legend[i+1],at-float(i));
}

vec3 textureNormal(vec3 pos,vec3 norm,float height){
  vec3 dx=dFdx(pos),dy=dFdy(pos);
  vec3 r=cross(dy,norm),s=cross(norm,dx);
  float area=dot(r,dx);
  vec3 g=sign(area)*(dFdx(height)*r+dFdy(height)*s);
  return normalize(max(0.000001,abs(area))*norm-g);
}
`
const clayColor = `
  vec3 unitN=normalize(localN);
  vec3 weights=unitN*unitN;
  weights*=weights;
  weights/=max(.001,dot(weights,vec3(1.)));
  vec4 coarse=projectGrain(localPos/vec3(219.,142.,169.),weights);
  vec4 g=projectGrain((localPos+1.6*coarse.r)/vec3(115.,94.,99.),weights);
  vec4 grains=projectGrain((localPos+g.g*.12)/25.,weights);
  float sat=clamp(condition.r+climateShift.x,0.,1.);
  float frozen=clamp(condition.g+climateShift.y,0.,sat), aging=condition.b;
  float y=localPos.y;
  float surface=smoothstep(0.,2.2,section.w-dot(section.xyz,localPos));
  float water=clamp((sat-frozen-.1)*1.24+exposure.y*.62,0.,1.);
  float upward=smoothstep(.22,.96,unitN.y);
  float snow=smoothstep(.3,.72,exposure.x*1.53+coarse.r*.48+g.g*.18-.25);
  snow*=smoothstep(.48,.79,unitN.y+(coarse.r-.5)*.51)*surface;
  float frost=clamp((frozen-.11)*1.38,0.,1.)*smoothstep(.05,.51,g.r)*surface;
  // The damage field spans a whole solver cell. Only its crest should
  // read as a hairline. Grain modulates an existing line, never creates one.
  float split=clamp(fractureData.y,0.,1.);
  float edgeNoise=.13*(grains.g-.5)+.08*(g.g-.5);
  float antialias=min(.06,.32*fwidth(split));
  float line=smoothstep(.59-antialias,.80+antialias,split*(1.+edgeNoise));
  float exposed=(1.-smoothstep(.02,1.35,fractureData.x))*surface;
  snow*=1.-exposed;
  line*=smoothstep(.1,2.45,fractureData.x);
  float charcoal=max(0.,.51-g.b);
  float quartz=max(0.,g.b-.63);
  float grainsize=max(0.,.5-grains.b);
  float pores=smoothstep(.16,.41,seams.z);
  // Sub-grain pits on an old, powder-coated surface lose contrast.
  // The actual voids in the surface mesh and the porosity field are intact.
  float dusting=smoothstep(.35,.8,aging)*surface*powderCover*(1.-water*.6);
  float pits=min(.95,charcoal*(1.85+1.45*pores)+grainsize*.74)*(1.-.39*dusting);
  float stain=clamp(.24+coarse.r*.56+g.r*.33+upward*.11+grains.r*.13-.21,0.,1.);
  vec3 pigment=mix(vec3(.31,.038,.015),vec3(.83,.192,.053),stain);
  float stratum=texture2D(grain,vec2(localPos.x*.0012+(localPos.z*.003),
      y*.034+localPos.z*.012+coarse.g*.043)).x;
  pigment*=.88+.23*stratum;
  pigment*=.81+.38*coarse.r;
  pigment*=.6+.47*g.g+.22*grains.g+coarse.g*.155;
  pigment=mix(vec3(.85,.296,.106),pigment,.47+.53*surface);
  pigment=mix(pigment,vec3(.88,.585,.305),quartz*1.84);
  // Freshly exposed clay stays close to the fired colour. The actual
  // opening and its normals supply the contrast at separated edges.
  pigment*=mix(vec3(1.),vec3(1.03,1.12,1.10)*(.86+grains.g*.28),exposed);
  float recessed=1.-smoothstep(.0,.44,fractureData.x);
  pigment*=mix(vec3(1.),vec3(.63,.57,.53),recessed*surface);
  pigment*=mix(vec3(1.),vec3(.51,.44,.40),line);
  pigment*=1.-pits*.78;
  pigment=mix(pigment,pigment*vec3(.38,.30,.29),water);
  pigment*=.67+.33*smoothstep(-3.,14.,y);
  pigment*=1.-.33*aging*surface;
  pigment*=mix(vec3(1.),vec3(.96,1.07,1.14)*(.82+.34*grains.g),dusting);
  pigment=mix(pigment,vec3(.435,.585,.65)*(.67+grains.r*.51),frost*.69);
  pigment=mix(pigment,vec3(.85,.893,.95)*(.95+grains.r*.1),snow);
  diffuseColor.rgb=pigment;
  roughnessFactor=mix(.89,.36,water*(1.-snow));
  float bump=(g.g-.5)*(.98+pores*.56)+.26*(grains.g-.5)+.61*(coarse.g-.5)+.11*stratum;
  normal=textureNormal(-vViewPosition,normal,bump*(1.-snow*.74)*(1.-water*.21));
`

function clayMaterial(concrete = false) {
  const uniforms = {
    grain: { value: ochreMap() },
    exposure: { value: new THREE.Vector3() },
    climateShift: { value: new THREE.Vector2() },
    powderCover: { value: 0 },
    section: { value: new THREE.Vector4() },
    scaleParams: { value: new THREE.Vector3() },
    legend: { value: Array.from({ length: 5 }, () => new THREE.Color()) },
  }
  const shader = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 })
  if (concrete) {
    uniforms.stones = { value: stoneAtlas() }
    uniforms.atlasOffset = { value: new THREE.Vector3() }
  }
  shader.customProgramCacheKey = () => (concrete ? 'entropy-concrete' : 'entropy-clay')
  shader.onBeforeCompile = (program) => {
    Object.assign(program.uniforms, uniforms)
    program.vertexShader = program.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
      ${varying}
      attribute vec4 clay;
      attribute vec3 fault;
      uniform vec3 exposure;
      attribute float tear;
      attribute vec3 materialPoint;
      attribute vec3 materialNormal;
      attribute float crack;`,
      )
      .replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      // Recess just the fracture surface (sub-millimetre edge loss).
      // Opening the seam must not translate either rigid body.
      float aperture=mix(1.,smoothstep(0.,.32,exposure.z),fault.x);
      transformed-=normal*(.57*aperture*(1.-smoothstep(.1,2.45,tear)));
      localPos=materialPoint; localN=materialNormal;
      seams=fault; condition=clay;
      fractureData=vec2(tear,crack);`,
      )
    program.fragmentShader = program.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      ${varying}
      ${clayShader}
      ${concrete ? concreteHelpers : ''}`,
      )
      .replace('#include <normal_fragment_maps>', concrete ? concreteColor : clayColor)
      .replace(
        '#include <opaque_fragment>',
        `
        if(scaleParams.z>0.) {
          vec3 n=normalize(localN);
          float form=.68+.24*dot(n,normalize(vec3(-.25,.84,.69)))+.11*smoothstep(.5,.8,1.-surface);
          outgoingLight=ramp(condition.w)*form*(1.-pits*.31);
        }
        #include <opaque_fragment>`,
      )
  }
  function setWeather(w) {
    // Keep diagnostics pinned to the sampled fields. The third component
    // controls the mechanical opening, independent of the display clock.
    if (uniforms.scaleParams.value.z) return
    uniforms.exposure.value.setX(w.snowCover).setY(w.rain)
    uniforms.climateShift.value.set(w.waterShift ?? 0, w.iceShift ?? 0)
  }
  const update = (frame, view) => {
    if (concrete) {
      const rand = seed(frame.fractures.seed)
      uniforms.atlasOffset.value.set(219 * rand(), 199 * rand(), 174 * rand())
    }
    const { snowCover, rain } = frame.weather
    uniforms.exposure.value.set(snowCover, rain, frame.fractures.opening?.fraction ?? 1)
    uniforms.climateShift.value.set(0, 0)
    const fines = frame.sediment?.totals.fines ?? 0
    uniforms.powderCover.value = fines / (fines + 0.035)
    const scale = (concrete ? concreteScales : scales)[view.mode]
    if (scale) {
      const { min, max, colors } = scale
      uniforms.scaleParams.value.set(min, 1 / (max - min), colors.length - 1)
      uniforms.legend.value.forEach((v, i) => v.set(colors[Math.min(i, colors.length - 1)]))
    } else uniforms.scaleParams.value.set(0, 0, 0)
    const { cut, depth } = view
    const section = uniforms.section.value
    if (cut === 'x') section.set(1, 0, 0, 250 * depth - 125)
    else if (cut === 'y') section.set(0, 1, 0, 65 * depth)
    else if (cut === 'z') section.set(0, 0, 1, 120 * depth - 60)
    else section.set(0, 0, 0, 1e3)
  }
  function dispose() {
    shader.dispose()
    uniforms.stones?.value.dispose()
    if (--users === 0) {
      aggregate.dispose()
      aggregate = null
    }
  }
  return { shader, update, setWeather, grain: uniforms.grain, dispose }
}

// Imaging the interior is a visualization of field samples and not a
// radiographic scanner simulation. The far shell supplies a dark background.
function volume(group, meshes) {
  const back = new THREE.MeshBasicMaterial({ color: 0x0d293e, side: THREE.BackSide })
  const edge = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
    varying vec3 vNorm;
    varying vec3 vEye;
    varying float vDamage;
    attribute vec4 clay;
    void main(){
      vNorm=normalMatrix*normal;
      vDamage=clay.b;
      vec4 p=modelViewMatrix*vec4(position,1.);
      gl_Position=projectionMatrix*p;
      vEye=-p.xyz;
    }`,
    fragmentShader: `
    varying vec3 vNorm;
    varying vec3 vEye;
    varying float vDamage;
    void main(){
      float rim=pow(1.-abs(dot(normalize(vNorm),normalize(vEye))),3.4);
      vec3 x=mix(vec3(.1,.8,1.),vec3(1.,.51,.19),smoothstep(.15,.83,vDamage));
      gl_FragColor=vec4(x,.056+rim*.88);
      #include <colorspace_fragment>
    }`,
  })
  const shells = []
  function makeShell(mesh) {
    const shell = new THREE.Mesh(mesh.geometry, edge)
    shell.visible = false
    shell.renderOrder = 5
    shell.raycast = () => {}
    group.add(shell)
    return shell
  }
  const dot = new THREE.Vector3()
  const n = 15600,
    pos = new Float32Array(n * 3),
    col = new Float32Array(n * 3)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const disk = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    vertexShader: `
    varying vec3 tint;
    void main(){
      tint=color;
      vec4 p=modelViewMatrix*vec4(position,1.);
      gl_Position=projectionMatrix*p;
      gl_PointSize=clamp(4600./max(1.,-p.z),1.,48.);
    }`,
    fragmentShader: `
    varying vec3 tint;
    void main(){
      float r=distance(gl_PointCoord,vec2(.5))*2.;
      gl_FragColor=vec4(tint,pow(max(0.,1.-r*r),3.)*.28);
    }`,
  })
  const points = new THREE.Points(geo, disk)
  points.frustumCulled = false
  points.visible = false
  points.renderOrder = 4
  group.add(points)
  function update(frame, view) {
    const show = view.mode === 'xray'
    points.visible = show
    if (show) while (shells.length < meshes.length) shells.push(makeShell(meshes[shells.length]))
    shells.forEach((s, i) => {
      const mesh = meshes[i]
      s.visible = show && mesh.visible
      if (s.visible) {
        s.geometry = mesh.geometry
        s.quaternion.copy(mesh.quaternion)
        s.position.copy(mesh.position)
      }
    })
    if (!show) return
    const { damage, porosity, loss } = frame.fields
    const rand = seed(32456)
    let at = 0
    for (let i = 0; i < n; i++) {
      const x = ((i % 50) + 0.15 + 0.7 * rand()) / 50,
        y = ((((i / 50) | 0) % 13) + 0.15 + 0.7 * rand()) / 13,
        z = (((i / 650) | 0) + 0.15 + 0.7 * rand()) / 24
      const pore =
          frame.material === 'concrete'
            ? 0.1 + porosity[i]
            : frame.material === 'birch'
              ? 0.18 + (porosity[i] - 0.51) * 0.46
              : porosity[i],
        d = damage[i]
      if (
        loss[i] >= (frame.material === 'steel' ? 1 : 0.5) ||
        (view.cut === 'x' && x > view.depth) ||
        (view.cut === 'y' && y > view.depth) ||
        (view.cut === 'z' && z > view.depth)
      )
        continue
      if (frame.material !== 'steel' && pore < 0.215 && d < 0.19) continue
      const part = meshes[frame.fractures.ids[i]]
      if (!part?.visible) continue
      dot
        .set(x * 250 - 125, 65 * y, 120 * z - 60)
        .applyQuaternion(part.quaternion)
        .add(part.position)
      dot.toArray(pos, at)
      const m = frame.material === 'steel' ? 0.34 * (1 - d) : Math.max(0, pore - 0.18)
      col[at++] = Math.min(1, d * d * 2)
      col[at++] = m * 1.76
      col[at++] = m * 4.4 * (1 - d)
    }
    geo.setDrawRange(0, at / 3)
    geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = true
  }
  return {
    back,
    update,
    dispose() {
      edge.dispose()
      back.dispose()
      disk.dispose()
      geo.dispose()
    },
  }
}

// Only the interface currently breaking should open in a replay. Other
// fissures keep their width even on a second break of the same fragment.
function markOpening(geometries, { ids, opening }) {
  const { parent, child } = opening
  for (let id = 0; id < geometries.length; id++) {
    const g = geometries[id]
    if (!g?.drawRange.count) continue
    const { position, tear, fault } = g.attributes
    const other = id === parent ? child : id === child ? parent : -1
    for (let i = 0; i < g.userData.vertexCount; i++) {
      let mark = 0
      if (other >= 0 && tear.array[i] < 2.5) {
        const x = Math.floor(position.getX(i) * 0.2 + 24.5)
        const y = Math.floor(position.getY(i) * 0.2 - 0.5)
        const z = Math.floor(position.getZ(i) * 0.2 + 11.5)
        for (let dz = z; dz <= z + 1; dz++)
          for (let dy = y; dy <= y + 1; dy++)
            for (let dx = x; dx <= x + 1; dx++) {
              if (
                dx >= 0 &&
                dx < 50 &&
                dy >= 0 &&
                dy < 13 &&
                dz >= 0 &&
                dz < 24 &&
                ids[dx + 50 * dy + 650 * dz] === other
              )
                mark = 1
            }
      }
      fault.array[3 * i] = mark
    }
    fault.needsUpdate = true
  }
}

// The mesher emits all pieces in material coordinates. One transform per body
// keeps grain, maps, probe coordinates and section positions locked together.
export function createSpecimen(scene, material = 'brick') {
  const wood = material === 'birch'
  const steel = material === 'steel'
  const group = new THREE.Group(),
    surface = fragmentSurfaces(),
    clay = steel
      ? steelMaterial(steelScales)
      : wood
        ? birchMaterial(woodScales)
        : clayMaterial(material === 'concrete')
  const blank = new THREE.BufferGeometry()
  group.name =
    material === 'concrete'
      ? 'Бетонный брусок'
      : steel
        ? 'Стальной брусок'
        : wood
          ? 'Берёзовый брусок'
          : 'Керамический кирпич'
  const individual = new THREE.Group()
  group.add(individual)
  const batch = fragmentBatch(group, individual, clay.shader)
  const sections = soloSections()
  sectionShader(clay.shader)
  const meshes = []
  function allocate(i) {
    const mesh = new THREE.Mesh(blank, clay.shader)
    mesh.name = i ? 'Фрагмент ' + i : 'Основной фрагмент'
    mesh.receiveShadow = mesh.castShadow = true
    mesh.visible = false
    individual.add(mesh)
    return mesh
  }
  const xray = volume(group, meshes)
  const reference = new THREE.Box3Helper(
    new THREE.Box3(new THREE.Vector3(-125, 0, -60), new THREE.Vector3(125, 65, 60)),
    0xffeea6,
  )
  reference.material.transparent = true
  reference.material.opacity = 0.85
  reference.material.depthTest = false
  reference.renderOrder = 10
  scene.add(group, reference)
  let lastFields = null,
    lastKey = '',
    geometries = []
  function update(frame, view, prepared) {
    const { mask, poses, lifts, opening } = frame.fractures
    const slicing = view.mode === 'natural' && view.cut !== 'none'
    const source = slicing ? { ...view, cut: 'none', depth: 0.5 } : view
    const key = [mask, source.mode, source.cut, source.depth, opening?.fault].join('/')
    if (prepared || frame.fields !== lastFields || key !== lastKey) {
      geometries = prepared || surface.update(frame, source, mask)
      if (opening) markOpening(geometries, frame.fractures)
      lastFields = frame.fields
      lastKey = key
    }
    while (meshes.length < poses.length) meshes.push(allocate(meshes.length))
    meshes.forEach((mesh, id) => {
      const g = geometries[id],
        pose = poses[id]
      mesh.visible = !!(g && pose && g.drawRange.count)
      if (!mesh.visible) return
      // A viewing slice must not make a supported ledge fall.
      const resting = source.cut === 'none' ? settleIslands(g, pose, lifts[id]) : null
      mesh.geometry = resting?.geometry ?? g
      // Share the shader with merged fragments. No shader compilation is
      // necessary when a fast-forward crosses the draw-batching threshold.
      mesh.geometry.setAttribute('materialPoint', g.attributes.position)
      mesh.geometry.setAttribute('materialNormal', g.attributes.normal)
      mesh.position.copy(pose.p)
      if (resting) mesh.position.y = resting.baseY
      mesh.quaternion.copy(pose.q)
      mesh.material = view.mode === 'xray' ? xray.back : clay.shader
    })
    reference.visible = view.mode === 'dilation' && frame.stats.loss < 1
    if (wood) {
      // The reference frame isolates thermal elongation, not moisture strain.
      const s = frame.stats
      group.scale.set(
        1 +
          ((s.deltaLength ?? 0) * (reference.visible ? 500 : 1) +
            (reference.visible ? 0 : (s.deltaLong ?? 0))) /
            250,
        1 + (reference.visible ? 0 : (s.deltaHeight ?? 0)) / 65,
        1 + (reference.visible ? 0 : (s.deltaWidth ?? 0)) / 120,
      )
    } else group.scale.setScalar(1 + ((reference.visible ? 500 : 1) * (frame.stats.deltaLength ?? 0)) / 250)
    if (slicing)
      for (let id = 0; id < meshes.length; id++)
        if (meshes[id].visible) sections.apply(meshes[id], id, view, group.scale)
    clay.update(frame, view)
    xray.update(frame, view)
    batch.update(view.mode !== 'xray' && !view.replay)
    group.updateMatrixWorld(true)
    frame.shards = meshes
  }
  function dispose() {
    scene.remove(group, reference)
    reference.dispose()
    blank.dispose()
    batch.dispose()
    sections.dispose()
    surface.dispose()
    clay.dispose()
    xray.dispose()
  }
  return { update, setWeather: clay.setWeather, dispose, group }
}
