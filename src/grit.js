import * as THREE from 'three'

// These are visible grains at the surface of an already accounted bed. They
// are a relief detail, not an additional reservoir in the mass balance.
const sat = (x) => Math.max(0, Math.min(1, x))
function ease(x) {
  const u = sat(x)
  return u * u * (3 - 2 * u)
}
function randomSource(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

// Axes in units of the long diameter. The underside tapers to a point below
// the bed. The coarser flakes have a stepped side and an offset broken crown.
function particleGeometry(flake, steel = false) {
  // Thin, curled oxide scales. Their lifted lips catch the light; the
  // older, dark oxide at the centre stays lower and close to the ground.
  const rim = flake
    ? [
        [-0.5, 0.36, -0.07],
        [-0.39, 0.21, -0.32],
        [0.24, 0.31, -0.4],
        [0.44, 0.13, -0.21],
        [0.35, 0.39, 0.22],
        [0.08, 0.28, 0.41],
        [-0.28, 0.05, 0.36],
      ]
    : [
        [-0.47, -0.04, -0.03],
        [-0.05, 0.03, -0.43],
        [0.49, -0.09, -0.06],
        [0.11, 0.06, 0.46],
      ]
  const top = flake ? [-0.07, 0.08, 0.12] : [-0.05, 0.48, 0.1]
  const bottom = [0, -0.45, 0]
  const geometry = new THREE.BufferGeometry()
  const xyz = [],
    shades = []
  function face(a, b, c, value) {
    for (const p of [a, b, c]) {
      xyz.push(...p)
      const shade = value * (0.84 + 0.35 * p[1])
      if (steel && flake) {
        const rimLight = p === top ? 0.46 : p === bottom ? 0.18 : 1.12
        shades.push(shade * rimLight, shade * rimLight * rimLight, shade * rimLight)
      } else shades.push(shade, shade, shade)
    }
  }
  if (flake && !steel) {
    // Five broad shoulders and a chipped, off-centre crown avoid a pointed
    // pyramid on every pebble. Keep the existing 14 triangles per instance.
    const base = [
      [-0.49, -0.07, -0.15],
      [-0.01, 0.02, -0.48],
      [0.46, 0.08, -0.18],
      [0.32, -0.07, 0.36],
      [-0.26, 0.04, 0.43],
    ]
    const a = [-0.32, 0.32, -0.07],
      b = [0.17, 0.41, -0.22],
      c = [0.07, 0.27, 0.31]
    for (let i = 0; i < 5; i++) face(bottom, base[i], base[(i + 1) % 5], 0.77)
    face(a, base[1], base[0], 0.97)
    face(a, b, base[1], 1.03)
    face(b, base[2], base[1], 0.91)
    face(b, base[3], base[2], 0.99)
    face(b, c, base[3], 1.01)
    face(c, base[4], base[3], 0.94)
    face(c, a, base[4], 0.99)
    face(a, base[0], base[4], 0.95)
    face(a, c, b, 1.08)
  } else
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i],
        b = rim[(i + 1) % rim.length]
      face(top, b, a, i === 1 ? 1.24 : i === 4 ? 0.88 : 1.06)
      face(bottom, a, b, 0.8)
    }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3))
  geometry.computeVertexNormals()
  const normals = geometry.attributes.normal
  const normal = new THREE.Vector3()
  for (let i = 0; i < normals.count; i++) {
    normal.fromBufferAttribute(normals, i)
    // Keep the chipped planes legible while softening the silhouette.
    normal.x += (steel ? 0.55 : 1.94) * xyz[3 * i]
    normal.y += (steel ? 0.16 : 0.38) + (steel ? 0.48 : 1.5) * xyz[3 * i + 1]
    normal.z += (steel ? 0.55 : 1.94) * xyz[3 * i + 2]
    normal.normalize()
    normals.setXYZ(i, normal.x, normal.y, normal.z)
  }
  return geometry
}

// A twisted, triangular sliver with two splintered ends, or a finer spindle
// of matted fibres. Exactly the same face budget as the two ceramic meshes.
function woodGeometry(flake) {
  const xyz = [],
    shades = []
  function face(a, b, c, tone) {
    for (const point of [a, b, c]) {
      xyz.push(...point)
      const shade = tone * (0.82 + 0.36 * point[1])
      shades.push(shade, shade, shade)
    }
  }
  if (flake) {
    const tip = [
      [-0.44, -0.07, -0.11],
      [-0.51, 0.17, -0.23],
      [-0.32, 0.14, 0.19],
    ]
    const belly = [
      [0.08, -0.44, -0.05],
      [-0.03, 0.37, -0.41],
      [0.07, 0.19, 0.45],
    ]
    const end = [
      [0.39, -0.02, 0.21],
      [0.32, 0.15, -0.17],
      [0.49, 0.35, 0.25],
    ]
    face(tip[0], tip[2], tip[1], 0.76)
    face(end[0], end[1], end[2], 0.88)
    for (const [a, b] of [
      [tip, belly],
      [belly, end],
    ]) {
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3
        face(a[i], a[j], b[i], i === 1 ? 1.17 : 0.93)
        face(a[j], b[j], b[i], i === 1 ? 1.11 : 0.83)
      }
    }
  } else {
    const rim = [
      [0.06, -0.38, 0],
      [0.12, -0.07, -0.43],
      [-0.09, 0.45, 0.06],
      [0.03, 0.01, 0.41],
    ]
    for (let i = 0; i < 4; i++) {
      const a = rim[i],
        b = rim[(i + 1) % 4]
      face([-0.5, 0.13, 0.1], b, a, 1.03)
      face([0.49, 0.07, -0.1], a, b, 0.93)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3))
  g.computeVertexNormals()
  return g
}

// Instance transforms and dry colours only change with the sediment snapshot.
// The same exposure values as the underlying bed are applied in the vertex
// shader, so a winter snapshot can thaw without re-emitting every grain.
function grainMaterial(birch, coating, mineral = false) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: birch ? 0x0d0a07 : 0x120803 })
  mat.customProgramCacheKey = () =>
    birch ? 'birch-loose-fibres' : mineral ? 'mineral-grains' : 'ceramic-loose-grains'
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.grainWeather = coating
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec2 grainWeather;
        attribute vec2 grainState;
      `,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float burial = smoothstep(.08,.72,grainWeather.y-.22*grainState.x);
        transformed *= 1.-burial;
        transformed.y -= .075*burial;
        vColor.rgb *= 1.-vec3(.46,.53,.57)*grainWeather.x;
        vColor.rgb = mix(vColor.rgb,color.rgb*vec3(.84,.89,.96),burial);
        vColor.rgb *= 1.-vec3(.43,.31,.09)*grainState.y*(1.-burial);
      `,
      )
    if (mineral) {
      // Vary the exposed crown per site. Duplicated edge vertices always
      // move together. No per-frame random numbers or extra draw calls.
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 mineralPoint;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 variety=fract(grainState.x*vec3(53.71,21.18,13.43))-.5;
          float crown=smoothstep(-.1,.42,position.y);
          transformed.xz*=1.+crown*variety.xy*.57;
          transformed.y+=crown*dot(position.xz,variety.yz)*.5;
          transformed.xz+=position.y*variety.zx*.41;
          mineralPoint=position*vec3(13.,10.,15.)+variety*7.;
        `,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 mineralPoint;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // Warp the sampling grid to avoid a checkerboard on broad facets.
          float visibleGrain=1.-smoothstep(.6,1.9,length(fwidth(mineralPoint)));
          vec3 p=mineralPoint*2.7+.51*sin(mineralPoint.yzx*3.1);
          vec3 h=fract(floor(p)*vec3(.1031,.103,.0973));
          h+=dot(h,h.yzx+33.33);
          diffuseColor.rgb*=1.+.36*visibleGrain*(fract((h.x+h.y)*h.z)-.5);
        `,
        )
    }
    if (!birch) return
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 fiberCoord;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nfiberCoord=position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 fiberCoord;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float strand = fiberCoord.z * 26. + fiberCoord.y * 11. + abs(fiberCoord.x)*2.5;
        float detail = 1.-smoothstep(.7,3.8,fwidth(strand));
        diffuseColor.rgb *= 1.+detail*(.19*sin(strand)+.09*sin(2.4*strand));
      `,
      )
  }
  return mat
}

// All randomness belongs to the specimen. Position, azimuth, colour and
// emergence threshold are fixed even across seeks, forks and disappearing beds.
function scatter(nx, nz, flake, seed, birch, steel, concrete) {
  const rand = randomSource(seed ^ (flake ? 0x121231b : 0x86d49ca1))
  const sites = new Float32Array(nx * nz * 12)
  for (let i = 0; i < nx * nz; i++) {
    const k = i * 12
    sites[k] = (((i % nx) + rand() * 1.32 - 0.16) / nx - 0.5) * 326
    sites[k + 1] = ((((i / nx) | 0) + rand() * 1.32 - 0.16) / nz - 0.5) * 190
    // Long freshly split fibres retain a bias along the X grain. The rest
    // are scattered in the soil with no preferred azimuth.
    const yaw =
      birch && flake && rand() < 0.56
        ? (rand() - 0.5) * 1.25 + (rand() < 0.5 ? Math.PI : 0)
        : rand() * Math.PI * 2
    sites[k + 2] = Math.cos(yaw)
    sites[k + 3] = Math.sin(yaw)
    sites[k + 4] = rand() * 0.83
    sites[k + 5] = rand() ** 1.28
    sites[k + 6] = 0.54 + 0.46 * rand()
    sites[k + 7] = (flake ? 0.54 : 0.69) + 0.4 * rand()
    const hue = rand(),
      light = 0.42 + 0.69 * rand()
    if (steel) {
      // Rust ranges from nearly black scale to a fresh ochre powder.
      const pigment = flake ? hue ** 1.8 : Math.sqrt(hue)
      sites[k + 6] = 0.43 + 0.56 * rand()
      sites[k + 7] = flake ? 0.07 + 0.19 * rand() : 0.34 + 0.42 * rand()
      sites[k + 8] = light * (0.079 + 0.82 * pigment)
      sites[k + 9] = light * (0.027 + 0.21 * pigment * pigment)
      sites[k + 10] = light * (0.012 + 0.022 * pigment)
    } else if (concrete) {
      // Cement paste dusts the exposed aggregate. Keep the dark granite
      // and pale grains in a narrower range than polished rock.
      const luminance = (0.55 + 0.55 * light) * (0.137 + 0.33 * hue)
      sites[k + 8] = luminance * (0.97 + 0.12 * hue)
      sites[k + 9] = luminance
      sites[k + 10] = luminance * (0.82 + 0.23 * rand())
    } else if (birch) {
      const fresh = flake ? Math.sqrt(hue) : hue * 0.76
      sites[k + 6] = flake ? 0.086 + 0.24 * rand() : 0.09 + 0.64 * rand() ** 2
      sites[k + 7] = flake ? 0.07 + 0.17 * rand() : 0.12 + 0.54 * rand()
      sites[k + 8] = light * (0.18 + 0.68 * fresh)
      sites[k + 9] = light * (0.114 + 0.47 * fresh)
      sites[k + 10] = light * (0.064 + 0.25 * fresh)
    } else {
      const quartz = !flake && rand() < 0.064
      sites[k + 8] = light * (quartz ? 0.69 : 0.35 + 0.28 * hue)
      sites[k + 9] = light * (quartz ? 0.37 : 0.084 + 0.111 * hue)
      sites[k + 10] = light * (quartz ? 0.17 : 0.033 + 0.043 * hue)
    }
    sites[k + 11] = rand()
  }
  return sites
}

function layer(group, flake, coating) {
  const nx = flake ? 52 : 84,
    nz = flake ? 29 : 46
  const geometry = particleGeometry(flake)
  const material = grainMaterial(false, coating, true)
  const grainState = new THREE.InstancedBufferAttribute(new Float32Array(nx * nz * 2), 2)
  grainState.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('grainState', grainState)
  const mesh = new THREE.InstancedMesh(geometry, material, nx * nz)
  mesh.name = flake ? 'Глиняная крошка' : 'Песчинки'
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(nx * nz * 3), 3)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.visible = false
  // Surface decoration has no separate material cells for the probe.
  mesh.raycast = () => {}
  group.add(mesh)
  let sites,
    key,
    splinters,
    fibers,
    scale,
    oxide,
    birch = false,
    concrete = false,
    steel = false
  const sample = {}

  function setMaterial(useWood, useSteel, useConcrete = false) {
    if (birch === useWood && steel === useSteel && concrete === useConcrete) return
    concrete = useConcrete
    birch = useWood
    steel = useSteel
    sites = null
    mesh.geometry = steel
      ? (scale ??= particleGeometry(flake, true))
      : birch
        ? (splinters ??= woodGeometry(flake))
        : geometry
    mesh.geometry.setAttribute('grainState', grainState)
    mesh.material = birch
      ? (fibers ??= grainMaterial(true, coating))
      : steel
        ? (oxide ??= grainMaterial(false, coating))
        : material
    mesh.name = concrete
      ? flake
        ? 'Щебень'
        : 'Песчинки'
      : steel
        ? flake
          ? 'Чешуйки оксидов'
          : 'Частицы ржавчины'
        : birch
          ? flake
            ? 'Берёзовые щепки'
            : 'Волокна и труха'
          : flake
            ? 'Глиняная крошка'
            : 'Песчинки'
  }

  function update(seed, bed, limit) {
    const mineral = !birch && !steel
    if (!sites || seed !== key) {
      key = seed
      sites = scatter(nx, nz, flake, seed, birch, steel, concrete)
    }
    const m = mesh.instanceMatrix.array,
      c = mesh.instanceColor.array
    let active = 0
    for (let k = 0; k < sites.length; k += 12) {
      const x = sites[k],
        z = sites[k + 1]
      bed.sample(x, z, sample)
      const { height, chips, grit, fines, soil = 0, age = 0 } = sample
      const mobile = Math.max(0, height - soil)
      if (!(mobile > 0)) continue
      // Local amounts are mm. Fine dust buries coarser material gradually.
      // A dust-only bed still has a few sub-millimetre clumps.
      const mass = flake ? chips : steel ? grit : grit + 0.15 * chips + (birch ? 0.18 : 0.052) * fines
      const amount = steel
        ? mass / (mass + (flake ? 0.076 : 0.037))
        : flake
          ? mass / (mass + 0.36 + 0.05 * fines)
          : mass / (mass + 0.19)
      const fraction = chips / (chips + grit + fines + 0.01)
      const exposure = mineral && flake ? amount * (0.6 + 0.4 * fraction) : amount
      const presence = ease((exposure - sites[k + 4]) / (mineral ? 0.23 : 0.17))
      if (!presence) continue
      const clod = (grit + 0.25 * chips) / (grit + 0.25 * chips + 0.1 * fines + 0.08)
      const diameter = steel
        ? (flake ? 1.5 + 4.7 * sites[k + 5] : 0.23 + 1.09 * sites[k + 5]) * (0.55 + 0.45 * amount)
        : birch
          ? flake
            ? (4.1 + 16.8 * sites[k + 5]) * (0.6 + 0.4 * amount)
            : 0.66 + (1.49 + 3.17 * clod) * sites[k + 5]
          : flake
            ? (1.28 + (concrete ? 6.65 : 5.25) * sites[k + 5] ** 1.64) * (0.68 + 0.32 * amount)
            : 0.41 + (0.49 + 1.21 * clod) * sites[k + 5]
      // Intact, coarser aggregate stands proud of fine cement. The longer
      // splinters and curled oxide flakes remain tied to their own layers.
      const span = concrete && flake ? diameter * (0.94 + fraction * 0.29 * sites[k + 11]) : diameter
      const d = span * presence * ease(mobile / ((steel ? 0.042 : birch ? 0.074 : 0.16) * span))
      if (d < 0.045) continue
      if (limit && (x + d > limit[0] || height + d > limit[1] || z + d > limit[2])) continue
      const width = (mineral ? 0.37 + 0.6 * ((sites[k + 6] - 0.54) / 0.46) : sites[k + 6]) * d,
        rise = (mineral ? 0.21 + 0.54 * ((sites[k + 7] - (flake ? 0.54 : 0.69)) / 0.4) : sites[k + 7]) * d
      const cos = sites[k + 2],
        sin = sites[k + 3]
      let gx = 0,
        gz = 0
      let seat = 0.075 * rise
      if (mineral) {
        // Fit a tangent over the actual footprint instead of a one-sided
        // derivative. Bury more of a chip where its downhill lip overhangs.
        const r = Math.max(0.6, d * 0.38)
        const left = bed.height(x - r, z),
          right = bed.height(x + r, z)
        const back = bed.height(x, z - r),
          front = bed.height(x, z + r)
        gx = Math.max(-1, Math.min(1, (right - left) / (2 * r)))
        gz = Math.max(-1, Math.min(1, (front - back) / (2 * r)))
        const lip = Math.max(0, height - 0.5 * Math.min(left + right, back + front))
        seat = rise * (-0.087 + 0.14 * sites[k + 11]) - Math.min(0.15 * rise, 0.49 * lip)
      } else if (flake && d > 1.5) {
        // Blend in slope sampling as a chip grows. The central tip remains
        // buried, and the long axis follows a neighbouring bed tangent.
        const weight = ease((d - 1.5) / 0.9)
        gx = weight * Math.max(-1, Math.min(1, bed.height(x + 1, z) - height))
        gz = weight * Math.max(-1, Math.min(1, bed.height(x, z + 1) - height))
      }
      const invN = 1 / Math.sqrt(1 + gx * gx + gz * gz)
      const ty = gx * cos - gz * sin,
        invT = 1 / Math.sqrt(1 + ty * ty)
      const a = active * 16
      m[a] = cos * d * invT
      m[a + 1] = ty * d * invT
      m[a + 2] = -sin * d * invT
      m[a + 4] = -gx * rise * invN
      m[a + 5] = rise * invN
      m[a + 6] = -gz * rise * invN
      const side = width * invN * invT
      m[a + 8] = (sin - ty * gz) * side
      m[a + 9] = (sin * gx + cos * gz) * side
      m[a + 10] = (cos + ty * gx) * side
      m[a + 12] = x
      m[a + 13] = height + seat
      m[a + 14] = z
      m[a + 15] = 1
      const j = active * 3
      const base = (0.88 + 0.12 * presence) * (1 - age * (birch ? 0.39 : steel ? 0.19 : 0.14))
      c[j] = sites[k + 8] * base
      c[j + 1] = sites[k + 9] * base
      c[j + 2] = sites[k + 10] * base
      grainState.array[active * 2] = sites[k + 11]
      grainState.array[active * 2 + 1] = birch ? sat((grit * 0.43 + fines) / height + 0.43 * age) : 0
      active++
    }
    mesh.count = active
    mesh.visible = active > 0
    if (active) {
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor, grainState]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0, active * attr.itemSize)
        attr.needsUpdate = true
      }
    }
  }
  function dispose() {
    group.remove(mesh)
    mesh.dispose()
    geometry.dispose()
    material.dispose()
    oxide?.dispose()
    splinters?.dispose()
    fibers?.dispose()
    scale?.dispose()
  }
  return { mesh, update, setMaterial, dispose }
}

export function createGrit(group, sharedCoating) {
  const coating = sharedCoating ?? { value: new THREE.Vector2() }
  const layers = [layer(group, true, coating), layer(group, false, coating)]
  function update(frame, bed, birch = frame.material === 'birch', steel = frame.material === 'steel', limit) {
    const total = frame.sediment?.totals
    if (!sharedCoating) {
      const rain = frame.weather?.rain || 0
      const wet = sat(rain * 0.84 + 0.46 * sat(((frame.stats?.water || 0) - 0.12) * 1.8))
      coating.value.set(wet, sat(frame.weather?.snowCover || 0))
    }
    for (const layer of layers) {
      layer.setMaterial(birch, steel, frame.material === 'concrete')
      if (!total || total.chips + total.grit + total.fines <= 0) {
        layer.mesh.visible = false
        layer.mesh.count = 0
      } else layer.update(frame.fractures.seed, bed, limit)
    }
  }
  return {
    update,
    setWood(birch, steel = false, concrete = false) {
      for (const layer of layers) layer.setMaterial(birch, steel, concrete)
    },
    dispose() {
      for (const layer of layers) layer.dispose()
    },
  }
}
