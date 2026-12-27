import * as THREE from 'three'

// The material lives in the coordinates of the original piece. All dimensions
// below are millimetres. X follows the stem. The pith lies below the sawn face.
import { birchAnatomy, randomSource } from './birchAnatomy.js'

// A single mipmapped texture is shared across the comparison views. R, G
// and B encode three bands of seamless noise. A holds the vessel openings.
// No projected picture of a timber face is used for the rings or the knots.
let tile,
  users = 0
function structure() {
  users++
  if (tile) return tile
  const side = 512,
    size = side * side
  const data = new Uint8Array(4 * size)
  const temp = new Float32Array(size)
  const rand = randomSource(916342)
  for (let channel = 0; channel < 3; channel++) {
    temp.fill(0.5)
    for (let octave = 0; octave < 3; octave++) {
      const n = 1 << (2 + 2 * channel + octave)
      const grid = Float32Array.from({ length: n * n }, rand)
      const scale = n / side,
        weight = [0.62, 0.41, 0.32][octave]
      for (let y = 0; y < side; y++) {
        const fy = y * scale,
          j = fy | 0,
          v = fy - j,
          t = v * v * (3 - 2 * v)
        const row = j * n,
          other = ((j + 1) % n) * n
        for (let x = 0; x < side; x++) {
          const fx = x * scale,
            i = fx | 0,
            k = (i + 1) % n,
            u = fx - i,
            s = u * u * (3 - 2 * u)
          const a = grid[row + i] * (1 - s) + grid[row + k] * s
          const b = grid[other + i] * (1 - s) + grid[other + k] * s
          temp[y * side + x] += (a * (1 - t) + b * t - 0.5) * weight
        }
      }
    }
    for (let i = 0; i < size; i++) data[4 * i + channel] = 255 * Math.min(1, Math.max(0, temp[i]))
  }
  for (let i = 0; i < 13000; i++) {
    const x = rand() * side,
      y = rand() * side
    const radius = 0.6 + 0.93 * rand() ** 3
    for (let j = Math.floor(y - radius); j <= y + radius; j++) {
      for (let k = Math.floor(x - radius); k <= x + radius; k++) {
        const d = ((k - x) ** 2 + (j - y) ** 2) / (radius * radius)
        const at = 4 * (((j + side) % side) * side + ((k + side) % side)) + 3
        data[at] = Math.max(data[at], 255 * Math.min(1, 1.3 * (1 - d)))
      }
    }
  }
  tile = new THREE.DataTexture(data, side, side)
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping
  tile.magFilter = THREE.LinearFilter
  tile.minFilter = THREE.LinearMipmapLinearFilter
  tile.generateMipmaps = true
  tile.anisotropy = 2
  tile.needsUpdate = true
  return tile
}

const varyings = `
varying vec3 woodPos;
varying vec3 woodNorm;
varying vec4 woodState;
varying vec3 woodBreak;
varying float woodDecay;
`

const helpers = `
uniform sampler2D woodNoise;
uniform vec4 stem;      // pith y,z, mean ring pitch, taper
uniform vec4 figure;    // pattern offsets and sweep
uniform vec4 sproutA;
uniform vec4 sproutB;
uniform vec3 exposure;  // snow, rain, opening
uniform vec2 climateShift;
uniform vec2 history;   // solar and moisture exposure
uniform vec4 section;
uniform vec3 scaleParams;
uniform vec3 legend[5];

vec3 woodRamp(float v){
  float t=clamp((v-scaleParams.x)*scaleParams.y,0.,1.)*scaleParams.z;
  int i=min(3,int(t));
  return mix(legend[i],legend[i+1],t-float(i));
}

// Resolve a branch as a tapering core starting at the pith. Its angle
// controls the shape of the knot on each cut. The surrounding fibres bend
// equivalently on opposite sides of the very same split.
vec3 woodKnot(inout vec2 q, float x, vec4 sprout, float irregularity) {
  vec2 dir=sprout.yz;
  vec2 tangent=vec2(-dir.y,dir.x);
  float ray=max(0.,dot(q,dir));
  float along=x-sprout.x-.32*ray;
  float across=dot(q,tangent);
  float radius=sprout.w*(.14+.011*ray);
  vec2 uv=vec2((.56+.033*sprout.w)*along,across+.13*along);
  float r2=dot(uv,uv)/(radius*radius);
  float branch=smoothstep(3.,21.,ray);
  float fall=branch/(1.+r2*.22);
  q-=tangent*(across*fall*1.12);
  q-=dir*(fall*radius*.95);
  float dist=sqrt(r2)+(.07+.67*irregularity)*fall;
  float core=(1.-smoothstep(.75,1.18,dist))*branch;
  float rim=1.-smoothstep(.01,.21,abs(dist-.96));
  return vec3(core,rim*branch,dist);
}

vec3 raiseFibres(vec3 old, float h) {
  vec3 dx=dFdx(-vViewPosition), dy=dFdy(-vViewPosition);
  vec3 u=cross(dy,old), v=cross(old,dx);
  float area=dot(dx,u);
  vec3 grad=sign(area)*(dFdx(h)*u+dFdy(h)*v);
  return normalize(max(.000001,abs(area))*old-grad);
}
`

const grain = `
  vec3 localN=normalize(woodNorm);
  vec3 p=woodPos;
  float surface=smoothstep(.02,2.1,section.w-dot(section.xyz,p));
  float endFace=smoothstep(.42,.93,abs(localN.x));
  float topFace=smoothstep(.25,.97,localN.y);
  float splitFace=1.-smoothstep(.12,1.93,woodBreak.x);
  float outside=surface*(1.-.88*splitFace);
  float damage=clamp(woodState.b,0.,1.);
  float totalWater=clamp(woodState.r+climateShift.x,0.,1.);
  float frozen=clamp(woodState.g+climateShift.y,0.,totalWater);
  float water=totalWater-frozen;
  float wet=clamp(smoothstep(.13,.49,water)*.91+.76*exposure.y*outside,0.,1.);

  vec2 offset=figure.xy;
  vec4 slow=texture2D(woodNoise,vec2(p.x*.0037,p.x*.0012)+offset);
  vec2 q=p.yz-stem.xy;
  q-=vec2(figure.z,figure.w)*p.x;
  q+=vec2(6.6*(slow.r-.5)+.78*(slow.g-.5),2.3*(slow.g-.5));
  q*=vec2(1.,.945);
  vec2 crossUV=q*.008 + vec2(p.x*.00035,p.x*.00011) + offset;
  vec4 swell=texture2D(woodNoise,crossUV);
  vec4 broad=texture2D(woodNoise,vec2(.0028*p.x,.006*p.z+.003*p.y)+offset);
  q+=1.29*(swell.rg-.5)+.78*(broad.rg-.5);
  vec4 detail=texture2D(woodNoise,vec2(p.x+p.z*.2,p.y-p.z)*.011+offset);
  vec3 knotA=woodKnot(q,p.x,sproutA,detail.g-.5);
  vec3 knotB=woodKnot(q,p.x,sproutB,.7*(detail.g-.5)+.3*(detail.b-.5));
  float knot=max(knotA.x,knotB.x), rim=max(knotA.y,knotB.y);
  float branchDist=min(knotA.z,knotB.z);

  // The same slightly eccentric cylinders intersect a tangential face
  // in long arches and the end face in annual arcs.
  float radius=length(q);
  vec4 rays=texture2D(woodNoise,q*.017+offset);
  vec4 widths=texture2D(woodNoise,vec2(.0061*radius+offset.x,offset.y));
  float r=radius*(1.+stem.w*p.x)+.37*(rays.g-.5)+.8*(swell.b-.5);
  float phase=r/stem.z + .9*(widths.g-.5) + .20*(widths.b-.5);
  float aa=1.-smoothstep(.27,.75,fwidth(phase));
  float t=cos(6.2831853*phase);
  float late=clamp(.5+.5*t,0.,1.);
  float ridges=late*late;
  float rings=mix(.3,ridges*(.53+.47*ridges),aa);
  float bands=(.38+.66*widths.r+.34*widths.g)*(1.-.39*knot);
  float violin=rings*bands;

  // Section-aware fibres follow the deflected growth coordinates. Project
  // elongated vessels on the long faces and tiny pores on the end grain.
  vec2 sideWeight=localN.yz*localN.yz;
  float flatSide=sideWeight.x/(sideWeight.x+sideWeight.y+.0001);
  vec2 drift=q+1.6*(rays.rg-.5)+vec2(.23*(broad.g-.5),.09*(swell.g-.5));
  vec4 tangential=texture2D(woodNoise,vec2(p.x*.0022,drift.y*.026)+offset);
  vec4 radial=texture2D(woodNoise,vec2(p.x*.0027,drift.x*.026)+offset.yx);
  vec4 fibre=mix(radial,tangential,flatSide);
  vec4 silk=texture2D(woodNoise,vec2(p.x*.0023,(drift.x*.7+drift.y)*.054)+offset);
  vec4 vessels=texture2D(woodNoise,(q+.19*(swell.rg-.5))*.044+offset);
  float pores=mix(fibre.a*.49+silk.a*.25,vessels.a,endFace);
  float textureTone=mix((fibre.g-.5)*.51+(fibre.b-.5)*.87+(silk.g-.5)*.36+(silk.b-.5)*.27,
                        (vessels.g-.5)*.37+(vessels.b-.5)*.47,endFace);
  float straw=clamp(.51+.57*(broad.r-.5)+.38*(widths.r-.5)+.38*(fibre.r-.5),0.,1.);
  vec3 wood=mix(vec3(.69,.418,.191),vec3(.959,.751,.446),straw);
  wood*=1.-vec3(.20,.29,.385)*violin;
  wood*=mix(1.,.79,endFace);
  float knotWave=.5+.5*cos(branchDist*19.+detail.b*5.7+swell.g);
  vec3 knotTint=mix(vec3(.172,.069,.023),vec3(.58,.304,.13),.27*knotWave+.43*detail.b+.3*detail.g);
  knotTint*=.57+.47*smoothstep(.04,.67,branchDist);
  wood=mix(wood,knotTint,knot*.9);
  wood*=1.-rim*.32;

  // Insolation and cumulative wetting are history variables. A freshly
  // revealed cross-section can still contain wet or decayed material.
  float drySun=history.x*(1.-smoothstep(.03,.46,history.y))*(1.-wet)*outside;
  wood*=mix(vec3(1.),vec3(1.02,.92,.72),drySun);
  float grey=clamp(history.x*(.47+.66*topFace+.28*(broad.r-.5))
                +history.y*.25+.16*damage,0.,1.)*outside;
  grey*=1.-.63*drySun;
  vec3 silver=vec3(.46,.416,.354)*(.79+.4*broad.g);
  silver*=1.-.31*violin-.29*knot;
  wood=mix(wood,silver,grey);
  float stain=clamp(history.y*(.15+.34*smoothstep(.25,.81,broad.g))+
                .39*(1.-smoothstep(0.,25.,p.y))+.23*wet,0.,1.);
  // The damage map includes sunlight and dry checking. Only accumulated
  // warm, damp exposure produces the dark inner pockets. Slow pockets
  // follow the grain and remain attached to the same fibres after a split.
  float colonized=clamp(woodDecay,0.,1.);
  float pocket=.45*(fibre.r-.5)+.47*(broad.g-.5)+.3*(swell.r-.5)+.25*(detail.g-.5);
  float rot=smoothstep(.16,.84,colonized*(.89+.44*stain)+pocket)*smoothstep(.0,.21,colonized);
  vec3 brown=vec3(.146,.077,.037)*(.47+.79*fibre.r+.34*silk.g);
  wood=mix(wood,brown,rot*(.78+.22*outside));
  // Fine, broken pale flecks in the softened layer. No outlined cracks.
  float wisps=smoothstep(.68,.92,.75*silk.g+.23*fibre.g+.28*rays.b);
  float threads=wisps*rot*smoothstep(.46,.79,broad.r+.31*(swell.g-.5));
  wood=mix(wood,vec3(.64,.566,.404),threads*.54);
  wood*=1.-outside*stain*.32;
  wood*=clamp(1.+textureTone*(.66+grey*.43+damage*.51),.44,1.63);
  wood*=1.-clamp(pores*(.54+damage*.25),0.,.77);
  wood*=.74+.26*smoothstep(-3.,12.,p.y);

  // Preserve the graph's actual crack routes. Local drying checks follow
  // the longitudinal fibre structure. They have no effect on scalar maps.
  float exposureMask=surface*smoothstep(.03,1.76,woodBreak.x);
  float check=smoothstep(.19,.62,damage+history.x*.19)*smoothstep(.66,.93,fibre.g+.13*(silk.g-.5));
  check*=smoothstep(.44,.8,.7*fibre.r+.48*broad.g)*(1.-endFace);
  // Follow the zero crossing of the candidate cut, not the whole band of
  // weakened bonds. Its tangent is measured in the original timber, so
  // turning the camera or the fragment cannot rotate the grain.
  float dist=woodBreak.z;
  vec3 tangent=dFdx(p)*dFdy(dist)-dFdy(p)*dFdx(dist);
  float along=abs(tangent.x)*inversesqrt(max(dot(tangent,tangent),1.e-12));
  float load=woodBreak.y+.22*(fibre.r-.5)+.12*(silk.g-.5);
  float acrossEnd=.28+.64*smoothstep(.77,1.02,load);
  float longitudinal=mix(smoothstep(.46,.93,along),acrossEnd,endFace);
  float opening=smoothstep(.46,.86,load)*longitudinal*exposureMask;
  float strand=dist+.64*(fibre.r-.5)+.43*(fibre.g-.5)+.12*(silk.b-.5);
  float halfWidth=opening*(.04+.23*fibre.g+.14*silk.g)*(1.+.82*smoothstep(.85,1.05,load));
  // Pixel coverage keeps a submillimetre recess thin on a distant face.
  float pixel=max(.025,fwidth(strand));
  float slit=max(0.,min(strand+pixel*.5,halfWidth)-max(strand-pixel*.5,-halfWidth))/pixel;
  float groove=slit*opening;
  float lip=(1.-smoothstep(halfWidth,halfWidth+.16+.28*pixel,abs(strand)))*opening;
  float crackLine=max(.42*check*exposureMask,groove);
  wood*=1.-.74*crackLine;
  wood*=mix(vec3(1.),vec3(.57,.475,.394),wet);
  // A mottled surface coating favours the humid contact zone. A newly
  // exposed cross-section retains its interior colour without a green rim.
  float dampFoot=1.-smoothstep(8.,49.,p.y+13.*(swell.r-.5));
  float cover=smoothstep(.13,.74,colonized)*outside*smoothstep(.08,.54,history.y);
  float moss=cover*smoothstep(.52,.84,.64*detail.r+.27*broad.r+.34*(detail.g-.5)
                                 +.31*dampFoot+.08*topFace-.16*endFace);
  vec3 mossTone=mix(vec3(.045,.054,.013),vec3(.19,.222,.048),detail.b);
  wood=mix(wood,mossTone*(.61+.56*fibre.g)*(1.-.4*wet),moss*.87);
  float frost=smoothstep(.05,.46,frozen)*(.6+.4*vessels.r)*surface;
  float snow=smoothstep(.22,.71,exposure.x*1.6+.34*(broad.g-.5)+.2*(silk.g-.5));
  snow*=smoothstep(.36,.79,localN.y+.32*(rays.g-.5))*outside;
  wood=mix(wood,vec3(.53,.646,.705)*(.86+.27*silk.b),frost*.76);
  wood=mix(wood,vec3(.853,.903,.97)*(.95+.09*silk.b),snow);
  diffuseColor.rgb=wood;
  roughnessFactor=mix(.77+damage*.16,.28,wet*(1.-snow));
  float relief=.18*textureTone-.13*pores-.055*rings-.06*crackLine-.11*lip
              +.18*moss+.025*threads-.09*rot;
  normal=raiseFibres(normal,relief*(1.+1.8*damage+.8*grey)*(1.-.75*snow));
`

export function birchMaterial(scales) {
  const uniforms = {
    woodNoise: { value: structure() },
    exposure: { value: new THREE.Vector3() },
    climateShift: { value: new THREE.Vector2() },
    history: { value: new THREE.Vector2() },
    stem: { value: new THREE.Vector4() },
    figure: { value: new THREE.Vector4() },
    sproutA: { value: new THREE.Vector4() },
    sproutB: { value: new THREE.Vector4() },
    section: { value: new THREE.Vector4() },
    scaleParams: { value: new THREE.Vector3() },
    legend: { value: Array.from({ length: 5 }, () => new THREE.Color()) },
  }
  const shader = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 })
  shader.customProgramCacheKey = () => 'entropy-birch-3'
  shader.onBeforeCompile = (program) => {
    Object.assign(program.uniforms, uniforms)
    program.vertexShader = program.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${varyings}
        attribute vec4 clay;
        attribute vec3 fault;
        attribute float tear;
        attribute float crack;
        attribute vec3 materialPoint;
        attribute vec3 materialNormal;
        uniform vec3 exposure;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float aperture=mix(1.,smoothstep(0.,.32,exposure.z),fault.x);
        transformed-=normal*(.57*aperture*(1.-smoothstep(.1,2.45,tear)));
        woodPos=materialPoint; woodNorm=materialNormal;
        woodState=clay; woodBreak=vec3(tear,crack,fault.y); woodDecay=fault.z;`,
      )
    program.fragmentShader = program.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${varyings}
        ${helpers}`,
      )
      .replace('#include <normal_fragment_maps>', grain)
      .replace(
        '#include <opaque_fragment>',
        `
        if(scaleParams.z>0.) {
          float form=.68+.24*dot(localN,normalize(vec3(-.25,.84,.69)))+.11*smoothstep(.5,.8,1.-surface);
          outgoingLight=woodRamp(woodState.w)*form;
        }
        #include <opaque_fragment>`,
      )
  }

  let previous
  function setWeather(w) {
    if (uniforms.scaleParams.value.z) return
    uniforms.exposure.value.setX(w.snowCover).setY(w.rain)
    uniforms.climateShift.value.set(w.waterShift ?? 0, w.iceShift ?? 0)
  }
  function update(frame, view) {
    const { seed, opening } = frame.fractures
    if (previous !== seed) {
      previous = seed
      const tree = birchAnatomy(seed)
      for (const field in tree) uniforms[field].value.fromArray(tree[field])
    }
    uniforms.exposure.value.set(frame.weather.snowCover, frame.weather.rain, opening?.fraction ?? 1)
    uniforms.climateShift.value.set(0, 0)
    uniforms.history.value.set(frame.birchExposure?.sun ?? 0, frame.birchExposure?.wet ?? 0)
    const scale = scales[view.mode]
    if (scale) {
      const { min, max, colors } = scale
      uniforms.scaleParams.value.set(min, 1 / (max - min), colors.length - 1)
      uniforms.legend.value.forEach((v, i) => v.set(colors[Math.min(i, colors.length - 1)]))
    } else uniforms.scaleParams.value.set(0, 0, 0)
    const section = uniforms.section.value
    if (view.cut === 'x') section.set(1, 0, 0, view.depth * 250 - 125)
    else if (view.cut === 'y') section.set(0, 1, 0, view.depth * 65)
    else if (view.cut === 'z') section.set(0, 0, 1, view.depth * 120 - 60)
    else section.set(0, 0, 0, 1000)
  }
  function dispose() {
    shader.dispose()
    if (--users === 0) {
      tile.dispose()
      tile = null
    }
  }
  return { shader, update, setWeather, dispose }
}
