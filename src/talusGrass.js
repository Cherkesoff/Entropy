import { groundHeight } from './masonryGround.js'
import { talusTop } from './talusSurface.js'

// Fixed pioneer sites across the clearing left by the existing meadow. Each
// has a different establishment threshold. Scrubbing back over a collapse
// therefore restores exactly the same shoots, including their orientation.
export const shootCount = 550
const smooth = (lo, hi, x) => {
  const u = Math.max(0, Math.min(1, (x - lo) / (hi - lo)))
  return u * u * (3 - 2 * u)
}

export function recolonize(mesh, impact) {
  let state = 4907
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const sites = Array.from({ length: shootCount }, () => {
    const x = (rand() - 0.5) * 1040,
      z = (rand() - 0.5) * 500
    const a = rand() * Math.PI * 2
    const patch = 0.81 + 0.14 * Math.sin(x * 0.014 + z * 0.006) + 0.16 * Math.cos(z * 0.033 - x * 0.019)
    return {
      x,
      z,
      patch,
      sine: Math.sin(a),
      cosine: Math.cos(a),
      threshold: 0.015 + rand() * 0.92,
      size: 0.39 + 1.24 * rand() ** 1.7,
      width: 0.59 + rand() * 0.81,
      leanX: (rand() - 0.5) * 0.48,
      leanZ: (rand() - 0.5) * 0.48,
    }
  })
  const matrices = mesh.instanceMatrix
  const sample = {}
  let top
  return (frame, config, view) => {
    mesh.count = 0
    const grid = frame.masonry?.ground
    const s = grid?.sediment
    const solo = !frame.masonry && frame.depositBed
    const plaster = frame.material === 'plastered'
    const meadow = config.ground === 'grass' || (config.id === 'tropics' && config.ground === 'soil')
    if (
      !meadow ||
      (!solo && (!s || (frame.material !== 'wall' && !plaster))) ||
      view.mode !== 'natural' ||
      view.cut !== 'none'
    )
      return
    const climate = smooth(45, 490, config.rain) * smooth(2, 15, config.max)
    if (!climate) return
    // Sample the drawing surface, including old deposits over buried solids.
    // The collision surface alone doesn't include the cover on top of them.
    const scale = solo || plaster ? 0.26 : (frame.shards?.[0]?.matrixWorld.elements[0] ?? 0.24)
    if (!solo && top?.length !== grid.base.length) top = new Float32Array(grid.base.length)
    const layer = !solo && {
      nx: grid.nx,
      nz: grid.nz,
      width: grid.width,
      depth: grid.depth,
      heights: talusTop(grid, top),
    }
    const age = !solo && { ...layer, heights: s.soil },
      grit = !solo && { ...layer, heights: s.coarse },
      solid = !solo && { ...layer, heights: s.obstacle },
      cover = !solo && { ...layer, heights: s.depth },
      trapped = !solo && s.trapped && { ...layer, heights: s.trapped }
    const a = matrices.array
    for (const site of sites) {
      const { x, z, threshold } = site
      const px = x * scale,
        pz = z * scale
      if (solo) solo.sample(px, pz, sample)
      // The transport model includes incorporated material in soil cover
      // even when all loose grains have been mixed into the old mound.
      const u = plaster ? px : x,
        v = plaster ? pz : z
      const maturity = smooth(0.1, 0.85, solo ? (sample.age ?? 0) : groundHeight(age, u, v))
      if (!maturity) continue
      // Fresh rubble has no soil. Even on old deposits a thin coating
      // over exposed brick offers too little rooting depth.
      const roots = solo
        ? smooth(0.03, 1.9, sample.soil ?? 0)
        : groundHeight(solid, u, v) > 1
          ? smooth(10, 38, groundHeight(cover, u, v) - (trapped ? groundHeight(trapped, u, v) : 0))
          : 1
      const obstruction = solo
        ? sample.chips / (sample.chips + sample.grit + sample.fines + 0.01)
        : groundHeight(grit, u, v)
      const fertility = 1 - 0.54 * obstruction * (1 - 0.8 * maturity)
      const growth = smooth(threshold, threshold + 0.2, site.patch * maturity * climate * roots * fertility)
      if (growth < 0.015) continue
      const py = solo ? sample.height : groundHeight(layer, u, v) * (plaster ? 1 : scale)
      // Also reject elevated masonry, which is absent from the soil grid.
      if (impact(px, pz) > py + 1.1) continue
      // Avoid leaning a full shoot into the neighbouring standing block.
      if (
        solo &&
        (impact(px - 3, pz) > py + 2 ||
          impact(px + 3, pz) > py + 2 ||
          impact(px, pz - 3) > py + 2 ||
          impact(px, pz + 3) > py + 2)
      )
        continue
      const h = site.size * growth * (0.53 + 0.47 * maturity),
        w = site.width * Math.sqrt(growth)
      const j = mesh.count++ * 16
      a[j] = a[j + 10] = site.cosine * w
      a[j + 2] = -(a[j + 8] = site.sine * w)
      a[j + 4] = site.leanX * h
      a[j + 5] = h
      a[j + 6] = site.leanZ * h
      a[j + 12] = px
      a[j + 13] = py - 0.14
      a[j + 14] = pz
      a[j + 15] = 1
    }
    if (mesh.count) matrices.needsUpdate = true
  }
}
