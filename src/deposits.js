import * as T from 'three'
import { createGrit } from './grit.js'
import { createBed, PITCH, WIDTH, DEPTH } from './depositBed.js'
import { sectionLayer, bedLimits, depositProfile } from './depositSection.js'

// Sub-millimetre mineral grains. Filtered mip levels average them out
// at long distance instead of making them flicker with camera movement.
function grainTexture() {
  const width = 256
  const data = new Uint8Array(width * width * 4)
  let s = 7027
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    data[i] = s >>> 24
  }
  const tex = new T.DataTexture(data, width, width)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
// The granular surface is lit and shadowed in the same scene as the specimen.
// Its edge dissolves into soil at sub-grain depth instead of a hard outline.
function looseLayer(terrain, contact) {
  const material = new T.MeshStandardMaterial({ roughness: 0.985, metalness: 0 })
  const mineral = grainTexture()
  const organic = { value: false },
    concrete = { value: false },
    oxide = { value: false },
    coating = { value: new T.Vector2() },
    meadow = { value: 0 },
    base = { value: new T.Vector3() }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      clayWeather: coating,
      birchBed: organic,
      concreteBed: concrete,
      rustBed: oxide,
      meadowBed: meadow,
      mineralBase: base,
      soilNoise: { value: terrain },
      mineral: { value: mineral },
      contactMap: { value: contact },
    })
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
     attribute vec3 amounts;
     attribute vec4 profile;
     varying vec4 vProfile;
     varying vec3 vLocal;
     varying vec3 vDeposit;
   `,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
     vDeposit=amounts;
     vProfile=profile;
     vLocal=position;
     // Keep the solid's own cut surface in front of coplanar soil.
   `,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
     if(profile.w>0.) gl_Position.z+=.00000095*gl_Position.w;
   `,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
     uniform sampler2D soilNoise;
     uniform sampler2D mineral;
     uniform sampler2D contactMap;
     uniform vec2 clayWeather;
     uniform bool birchBed;
     uniform bool concreteBed;
     uniform bool rustBed;
     uniform float meadowBed;
     uniform vec3 mineralBase;
     varying vec3 vDeposit;
     varying vec3 vLocal;
     varying vec4 vProfile;
   `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
     float loose=vProfile.z;
     float soil=vProfile.x;
     float age=vProfile.y;
     float depth=dot(vDeposit,vec3(1.));
     bool section=vProfile.w>0.;
     float below=max(0.,vProfile.w);
     vec2 vPoint=vLocal.xz;
     if(section || abs(normalize(cross(dFdx(vLocal),dFdy(vLocal))).y)<.62) {
       vec3 face=abs(cross(dFdx(vLocal),dFdy(vLocal)));
       if(face.x>face.y && face.x>=face.z) vPoint=vLocal.zy;
       else if(face.z>face.y) vPoint=vLocal.xy;
     }
     vec4 colour=texture2D(soilNoise,vPoint*.0041);
     vec4 coarse=texture2D(soilNoise,vPoint*.0137+colour.r*.014);
     vec4 sand=texture2D(soilNoise,vPoint*.0211);
     vec4 dust=texture2D(soilNoise,vPoint*.0443+coarse.g*.02);
     vec4 grains=texture2D(mineral,vPoint*.0105+coarse.b*.014);
     // Strands of wood flour, stretched predominantly along the X grain.
     vec2 fineUV = birchBed ? vPoint*vec2(.0023,.016)+coarse.gb*.013
                            : vPoint*.0248+grains.rb*.002;
     vec4 fine=texture2D(mineral,fineUV);
     vec3 share=vDeposit/max(.001,depth);
     float patchiness=colour.b*.37+coarse.g*.38+sand.g*.25;
     float speck=clamp(sand.a*.4+dust.b*.6+(dust.a-.5)*.85,0.,1.);
     // Differing grain sizes leave a ragged advancing edge and mottled
     // patches of mineral soil through the thinnest part of the powder.
     float thin=loose*(.36+patchiness*1.1)-(.1+1.42*coarse.g*coarse.g+.43*speck+.65*grains.b+.42*colour.g);
     float shade=.39+.87*patchiness+.81*(speck-.5);
     float powder=clamp(share.z+share.y*.28+.55*(colour.g-.5),0.,1.);
     vec3 clay;
     float stainAlpha=1.;
     if(rustBed){
       // The pigment penetrates the soil. Concentration controls colour
       // independently of the small relief of a loose oxide layer.
       float pool=.32*colour.r+.17*colour.g+.23*coarse.r+.12*coarse.g+.08*grains.g+.08*dust.r;
       float loading=1.-exp(-1.65*(depth+soil*.32));
       float islands=smoothstep(.31,.67,pool+.17*loading-.14);
       thin=depth+soil*.32-.003-.012*speck-.018*coarse.b*coarse.b;
       stainAlpha=(.035+.82*islands)*(.36+.64*loading)*(1.-exp(-4.8*max(0.,thin)));
       float orange=smoothstep(.4,.96,.29*grains.b+.31*pool+.44*share.z+.12*speck);
       vec3 brown=mix(vec3(.057,.023,.012),vec3(.31,.065,.016),.25+.64*patchiness);
       vec3 ochre=mix(vec3(.31,.057,.007),vec3(.68,.182,.027),smoothstep(.28,.83,pool));
       clay=mix(brown,ochre,orange);
       float scale=smoothstep(.28,.92,share.x+.33*coarse.g+.34*grains.b);
       clay=mix(clay,vec3(.067,.031,.019),scale*.91);
       clay*=max(.25,.58*shade+.42*colour.g)*clamp(.27+.77*dust.a+.64*fine.g,.32,1.56);
     } else if(concreteBed){
       clay=mix(vec3(.16,.155,.145),vec3(.54,.51,.46),powder);
       clay*=max(.15,shade)*clamp(.24+.78*grains.r+.69*fine.r,.24,1.71);
       clay*=.63+.8*colour.r;
       clay+=vec3(.21,.2,.17)*smoothstep(.72,.93,grains.g);
     } else if(birchBed){
       thin=loose*(.72+patchiness*.9)-(.065+.46*coarse.g*coarse.g+.34*speck+.32*grains.b);
       float decay=clamp(.14+powder*.69+coarse.g*.58-.22*colour.g+.34*age,0.,1.);
       clay=mix(vec3(.47,.321,.176),vec3(.146,.107,.079),decay);
       clay=mix(clay,vec3(.33,.29,.234),smoothstep(.51,.91,colour.r)*.61);
       clay*=max(.22,shade)*clamp(.26+.78*grains.r+.69*fine.r,.28,1.7);
       clay+=vec3(.27,.20,.116)*smoothstep(.69,.94,fine.g)*(.34+.93*share.y);
     } else {
       clay=mix(vec3(.29,.06,.021),vec3(.59,.19,.076),powder);
       clay=mix(clay,vec3(.68,.35,.16),smoothstep(.76,.98,speck)*.53);
       clay*=max(.15,shade)*(.48+.79*colour.r+.38*(coarse.b-.5));
       clay*=clamp(1.+1.06*(grains.r-.5)+1.4*(fine.r-.5),.19,1.9);
       clay+=vec3(.24,.17,.08)*smoothstep(.72,.93,grains.g);
     }
     float coverage=rustBed ? 1.-exp(-5.4*max(0.,thin)) : smoothstep(.15,birchBed?2.45:4.7,thin);
     float damp=clamp(clayWeather.x*(.72+coarse.r*.48),0.,1.);
     vec3 under=mineralBase*(.64+coarse.r*.51);
     float mixed=smoothstep(.04,1.35,soil);
     float debris=smoothstep(.03,1.5,loose);
     vec3 earth=under*clamp(.24+.81*grains.b+.64*fine.g,.25,1.68);
     if(birchBed){
       // Dark wet, decomposed fibres remain in the soil after the chips rot.
       earth=mix(earth,vec3(.066,.035,.014)*(.54+grains.b*.82+coarse.r*.23),mixed);
       earth+=vec3(.12,.07,.029)*smoothstep(.7,.95,fine.b)*mixed;
     } else if(rustBed) {
       earth=mix(earth,vec3(.21,.055,.009)*(.41+fine.g+coarse.g*.22),.76*mixed);
     } else {
       earth=mix(earth,clay*.68,.18*mixed);
       // A thin mineral film in turf shows the underlying litter through
       // it. Keep thicker banks granular and leave the section readable.
       if(!section) {
         float film=1.-smoothstep(.2,8.,loose);
         float aged=clamp(.24+1.23*age,0.,1.);
         float speckles=smoothstep(.22,.82,.39*colour.b+.4*coarse.g+.3*grains.g);
         float cover=film*meadowBed*aged;
         vec3 litter=mix(vec3(.051,.035,.017),vec3(.084,.106,.019),speckles);
         earth=mix(earth,litter*(.45+.84*shade),.78*cover);
         coverage*=1.-cover*(.45+.38*speckles);
         thin-=film*aged*(.2+.63*speck);
       }
     }
     clay=mix(earth,clay,(rustBed?.22+.78*coverage:.15+.85*coverage)*debris);
     if(!section){
       float colonies=smoothstep(.41,.78,.62*patchiness+.22*colour.b+.29*speck);
       float green=colonies*meadowBed*smoothstep(.25,.9,age)*(.34+.56*mixed);
       vec3 moss=mix(vec3(.026,.043,.009),vec3(.149,.21,.035),fine.g);
       clay=mix(clay,moss*(.45+grains.g*.84),green);
       // Mixed material keeps its own relief and occludes the ground.
       thin=max(thin,soil-.04-.15*speck);
       if(rustBed)stainAlpha=max(stainAlpha,smoothstep(.09,1.3,soil+loose));
     }else{
       float lower=smoothstep(-.32,.48,below-loose+.32*(speck-.5));
       float bedding=sin(.94*vLocal.y+3.*coarse.b+2.*dust.g);
       clay=mix(clay,earth,lower)*(.81+.09*bedding+.27*grains.b);
       clay+=vec3(.088,.064,.043)*smoothstep(.7,.9,grains.g)*share.x;
       thin=soil+loose-.015;
       stainAlpha=1.;
     }
     clay*=mix(vec3(1.),birchBed?vec3(.46,.395,.335):vec3(.42,.34,.29),damp);
     float snow=section?0.:smoothstep(.10,.59,clayWeather.y+(colour.b-.5)*.21);
     clay=mix(clay,vec3(.79,.86,.96)*(.87+coarse.r*.18),snow);
     if(rustBed)diffuseColor.a=stainAlpha*(1.-snow);
     float occlusion=section ? 0. : textureLod(contactMap,vLocal.xz/800.+.5,1.4).r;
     diffuseColor.rgb=clay*(1.-occlusion*.46);
     vec2 jitter=.5*vec2(dust.a+sand.b-1.,dust.b+sand.a-1.)+grains.ba+fine.ga-1.;
     float relief=rustBed ? .31+.43*share.y : .65+.34*share.y;
     normal=normalize(normal+mat3(viewMatrix)*vec3(jitter.x,0.,jitter.y)*relief*(1.-snow));
     roughnessFactor=mix(.985,.74,damp);
     if(thin<0. || stainAlpha<.009) discard;
    `,
      )
  }
  // Show the actual ground, moss and pebbles through gaps in the stain.
  // Keep the original opaque earth layer for ceramic and wood.
  const glaze = new T.MeshStandardMaterial({ roughness: 0.985, transparent: true, depthWrite: false })
  glaze.onBeforeCompile = material.onBeforeCompile
  return { material, coating, mineral, base, organic, oxide, glaze, concrete, meadow }
}

export function createDeposits(parent, terrain, contact) {
  let bed, fallback
  const group = new T.Group()
  group.name = 'Кирпичная осыпь'
  parent.add(group)
  const geometry = new T.PlaneGeometry((WIDTH - 1) * PITCH, (DEPTH - 1) * PITCH, WIDTH - 1, DEPTH - 1)
  geometry.rotateX(-Math.PI / 2)
  const position = geometry.attributes.position
  const amounts = new T.BufferAttribute(new Float32Array(WIDTH * DEPTH * 3), 3)
  geometry.setAttribute('amounts', amounts)
  const profile = new T.BufferAttribute(new Float32Array(WIDTH * DEPTH * 4), 4)
  geometry.setAttribute('profile', profile)
  for (const a of [amounts, position, geometry.attributes.normal, profile]) a.setUsage(T.DynamicDrawUsage)
  const { material, coating, mineral, base, organic, oxide, glaze, concrete, meadow } = looseLayer(
    terrain,
    contact,
  )
  const skin = new T.Mesh(geometry, material)
  skin.name = 'Слой измельчённой керамики'
  skin.receiveShadow = true
  skin.frustumCulled = false
  skin.raycast = () => {}
  group.add(skin)
  const grit = createGrit(group, coating)
  let last = null,
    lastCut,
    lastDepth,
    cutFace,
    limit
  let retainedWater = 0
  function setWeather(w) {
    // The sediment and both instanced grain layers share this one uniform.
    const moisture = w.water ?? retainedWater
    coating.value.set(Math.min(1, w.rain * 0.84 + 0.46 * Math.max(0, (moisture - 0.12) * 1.8)), w.snowCover)
  }
  function update(frame, view, config) {
    const s = frame.sediment
    const kind = frame.material ?? config.material
    const birch = kind === 'birch',
      steel = kind === 'steel'
    if (organic.value !== birch || oxide.value !== steel || concrete.value !== (kind === 'concrete')) {
      concrete.value = kind === 'concrete'
      organic.value = birch
      oxide.value = steel
      group.name = concrete.value
        ? 'Бетонная осыпь'
        : steel
          ? 'Продукты коррозии'
          : birch
            ? 'Остатки берёзы'
            : 'Кирпичная осыпь'
      skin.name = concrete.value
        ? 'Цементная пыль'
        : steel
          ? 'Ржавый след'
          : birch
            ? 'Слой древесной трухи'
            : 'Слой измельчённой керамики'
      skin.material = steel ? glaze : material
      grit.setWood(birch, steel, concrete.value)
      last = null
    }
    group.visible = !!(
      s &&
      view.mode === 'natural' &&
      s.totals.chips + s.totals.grit + s.totals.fines + (frame.depositBed ? (s.totals.soil ?? 0) : 0) > 1e-6
    )
    retainedWater = frame.stats.water
    setWeather(frame.weather)
    if (
      !group.visible ||
      (last === s &&
        lastCut === view.cut &&
        lastDepth === view.depth &&
        (!frame.depositBed || frame.depositBed === bed))
    )
      return
    if (frame.depositBed) bed = frame.depositBed
    else {
      bed = fallback ??= createBed()
      if (last !== s) bed.rebuild(frame, birch, steel)
    }
    last = s
    lastCut = view.cut
    lastDepth = view.depth
    limit = bedLimits(view)
    meadow.value = Number(config.ground === 'grass' || (config.id === 'tropics' && config.ground === 'soil'))
    if (config.ground === 'sand') base.value.set(0.61, 0.43, 0.2)
    else if (config.ground === 'stone') base.value.set(0.2, 0.17, 0.14)
    else base.value.set(0.089, 0.048, 0.019)
    depositProfile(geometry, bed, limit)
    if (view.cut === 'x' || view.cut === 'z') cutFace ??= sectionLayer(group, material)
    cutFace?.update(bed, limit)
    grit.update(frame, bed, birch, steel, limit)
  }
  function dispose() {
    grit.dispose()
    cutFace?.dispose()
    geometry.dispose()
    material.dispose()
    glaze.dispose()
    mineral.dispose()
    group.removeFromParent()
  }
  return {
    update,
    setWeather,
    dispose,
    prime(renderer, camera, scene) {
      // The sediment first appears in the middle of playback. Compile the
      // hidden materials alongside the initial scene with the same lights.
      renderer.compile(group, camera, scene)
    },
    height: (x, z) =>
      group.visible && x <= limit[0] && z <= limit[2] ? Math.min(limit[1], bed.height(x, z)) : 0,
  }
}
