import * as T from 'three'

// A tile of fractured mineral grains, fine sand and entrained air. Distinct
// channels store stone coverage, albedo, mineral type and air voids. The
// solver supplies the actual 3D aggregate distribution and interface zones.
export function stoneAtlas() {
  const size = 512,
    rgba = new Uint8Array(size * size * 4)
  let state = 915679
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const pixel = (x, y) => 4 * ((x & (size - 1)) + size * (y & (size - 1)))
  for (let n = 0; n < 10000; n++) {
    const x = rand() * size,
      y = rand() * size,
      bubble = n >= 6100
    const radius = bubble
      ? 0.65 + 5.9 * rand() ** 5
      : n < 750
        ? 5 + 20 * rand() ** 2
        : 1.3 + 4.3 * rand() ** 2
    if (!bubble && rgba[pixel(x, y)] > 0) continue
    const a = rand() * Math.PI,
      c = Math.cos(a),
      s = Math.sin(a),
      ratio = bubble ? 0.76 + 0.24 * rand() : 0.46 + 0.53 * rand()
    const shade = 32 + 205 * rand(),
      mineral = 255 * rand(),
      cut = rand() * 0.28
    const reach = radius * 1.14 + 1
    for (let j = Math.floor(y - reach); j <= y + reach; j++)
      for (let i = Math.floor(x - reach); i <= x + reach; i++) {
        const u = ((i - x) * c + (j - y) * s) / radius,
          v = ((j - y) * c - (i - x) * s) / (ratio * radius)
        const idx = pixel(i, j)
        const d = bubble
          ? Math.hypot(u, v)
          : Math.max(
              0.92 * Math.hypot(u, v),
              0.74 * u + 0.94 * v - cut,
              -0.92 * u + 0.44 * v + 0.15,
              -0.93 * v + 0.15 * u,
              1.14 * u - 0.46 * v,
            )
        if (d > 1.17) continue
        const mask = Math.min(1, Math.max(0, 0.5 + radius * (1 - d) + rand() * 0.42 - 0.21))
        if (bubble) {
          if (!rgba[idx]) rgba[idx + 3] = Math.max(rgba[idx + 3], 255 * mask * (1 - 0.37 * d))
        } else if (!rgba[idx]) {
          rgba[idx] = 255 * mask
          rgba[idx + 1] = Math.min(255, Math.max(0, shade + 9 * u + 15 * v + rand() * 19 - 10))
          rgba[idx + 2] = mineral
        }
      }
  }
  const tex = new T.DataTexture(rgba, size, size)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.generateMipmaps = true
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.anisotropy = 2
  tex.needsUpdate = true
  return tex
}

export const concreteHelpers = `
uniform sampler2D stones;
uniform vec3 atlasOffset;
vec4 stoneField(vec3 p,vec3 w){
  return texture2D(stones,p.zy)*w.x + texture2D(stones,p.xz)*w.y + texture2D(stones,p.xy)*w.z;
}
`
export const concreteColor = `
  vec3 unitN=normalize(localN);
  vec3 w=unitN*unitN;
  w*=w;
  w/=max(.001,dot(w,vec3(1.)));
  vec3 p=localPos+atlasOffset;
  vec4 cloud=projectGrain(p/vec3(228.,162.,203.),w);
  vec4 grit=projectGrain((p+cloud.r*2.7)/69.,w);
  vec4 fine=projectGrain(p/21.,w);
  vec4 rock=stoneField((p+.46*grit.rgb+.13*fine.rgb)/141.,w);
  float surface=smoothstep(.03,1.1,section.w-dot(section.xyz,localPos));
  float spall=1.-smoothstep(.0,2.1,fractureData.x);
  float age=condition.b;
  float aggregate=smoothstep(.18,.8,seams.y+.47*(grit.r-.5));
  float interfaceZone=clamp(seams.z,0.,1.);
  float washed=smoothstep(.09,.74,age*(.73+.54*interfaceZone)+.37*(cloud.r-.5)+.19*(grit.g-.5));
  float chipped=max(1.-surface,max(spall,washed));
  float stone=rock.r*mix(.085+.08*cloud.r,.98,chipped)*(.5+.5*aggregate);
  float heart=smoothstep(.51,.68,seams.y+.34*(grit.r-.5)+.15*(fine.b-.5))*chipped;
  float pits=clamp(rock.a*1.25+.75*max(.0,.45-grit.g)+.63*max(.0,.41-fine.b),0.,1.)*(1.-.72*heart);
  float tone=clamp(.52+.56*(cloud.r-.5)+.25*(cloud.g-.5)+.32*(grit.r-.5),0.,1.);
  float dust=surface*smoothstep(.4,.8,age)*powderCover;
  vec3 paste=mix(vec3(.274,.268,.243),vec3(.58,.57,.53),tone);
  float casting=.52+.48*texture2D(grain,vec2(p.x*.008+p.z*.009,p.y*.14+.1*cloud.g)).r;
  paste*=.86+.16*casting+.27*(grit.g-.5)+.45*(fine.g-.5)+.2*(fine.a-.5);
  vec3 gravel=mix(vec3(.057,.062,.067),vec3(.69,.65,.56),rock.g);
  gravel=mix(gravel,gravel*vec3(1.19,.86,.62),smoothstep(.74,.97,rock.b));
  gravel*=.81+.37*fine.r;
  vec3 cement=mix(paste,mix(vec3(.095,.092,.084),vec3(.53,.56,.58),cloud.r)*(.62+.66*grit.b),heart);
  cement=mix(cement,gravel,stone);
  cement*=1.-.24*interfaceZone*chipped*(1.-aggregate);
  cement*=1.-.83*pits;
  cement*=1.-.23*age*surface;
  cement*=.82+.18*smoothstep(0.,13.,localPos.y);
  float edge=clamp(fractureData.y,0.,1.);
  float aa=min(.068,fwidth(edge)*.29);
  float crack=smoothstep(.68-aa,.9+aa,edge+.13*(fine.r-.5)+.09*(grit.g-.5))*
     smoothstep(.3,2.45,fractureData.x)*surface*(1.-.44*aggregate);
  cement*=1.-.48*crack;
  cement=mix(cement,vec3(.374,.351,.31),.35*dust);
  float sat=clamp(condition.r+climateShift.x,0.,1.);
  float ice=clamp(condition.g+climateShift.y,0.,sat);
  float wet=clamp((sat-ice-.09)*1.25+.49*exposure.y*surface,0.,1.);
  float snow=smoothstep(.24,.74,1.6*exposure.x+.32*(cloud.r-.5)+.18*(grit.g-.5))*surface*
       smoothstep(.38,.86,unitN.y+.37*(cloud.g-.5));
  cement*=mix(vec3(1.),vec3(.40,.42,.43),wet);
  cement=mix(cement,vec3(.42,.51,.63),surface*smoothstep(.08,.72,ice)*.63);
  cement=mix(cement,vec3(.83,.88,.95)*(.91+.17*fine.r),snow);
  diffuseColor.rgb=cement;
  roughnessFactor=mix(.91,.39,wet*(1.-snow));
  float bump=.32*(grit.g-.5)+.155*(fine.g-.5)+.33*(cloud.r-.5)-.28*pits-.14*crack
    +surface*(.25*stone+.41*heart-.18*interfaceZone)*washed;
  normal=textureNormal(-vViewPosition,normal,bump*(1.-.76*snow)*(1.-.31*wet));
`
