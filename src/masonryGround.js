import { cellBoxes, shapeOf } from './erosionShape.js'
import { bearingPatches } from './jointLoss.js'

const W = 83,
  D = 53,
  PITCH = 16.5
const halfX = (W - 1) / 2,
  halfZ = (D - 1) / 2
const sat = (x) => Math.max(0, Math.min(1, x))
const smooth = (x) => sat(x) ** 2 * (3 - 2 * sat(x))
const patterns = new Map()
const soils = {
  grass: { relief: 11, pressure: 0.26, tint: -4 },
  soil: { relief: 16, pressure: 0.19, tint: -1 },
  sand: { relief: 19, pressure: 0.16, tint: -2 },
  stone: { relief: 0.38, pressure: 1.8, tint: -3 },
}

function pattern(seed) {
  if (patterns.has(seed)) return patterns.get(seed)
  const data = new Float32Array(W * D)
  const a = seed * 0.0173,
    b = seed * 0.0437
  for (let j = 0; j < D; j++)
    for (let i = 0; i < W; i++) {
      const x = i - halfX,
        z = j - halfZ
      const basin =
        0.19 * Math.sin(x * 0.21 + a + 0.29 * z) +
        0.15 * Math.cos(z * 0.36 - b - 0.118 * x) +
        0.08 * Math.sin(0.65 * x + 0.53 * z + 4 * a)
      const detail = 0.033 * Math.cos(0.9 * x - 0.875 * z + b)
      const margin = 1 - Math.max(Math.abs(x / halfX), Math.abs(z / halfZ))
      const strip = smooth((0.71 - Math.abs(z) / halfZ + 0.11 * Math.sin(x * 0.23 + b)) * 2.7)
      // The undisturbed infinite ground remains the zero plane. Pockets of
      // lower support are relative to the raised soil, never below that plane.
      data[i + W * j] = smooth(margin / 0.25) * strip * Math.max(0, 0.52 + basin + detail)
    }
  if (patterns.size >= 8) patterns.delete(patterns.keys().next().value)
  patterns.set(seed, data)
  return data
}

export function terrain(m) {
  return m?.ground?.heights ? m.ground : null
}

// Same triangle diagonal as the drawn surface and the Rapier height grid.
export function groundHeight(grid, x, z) {
  if (!grid) return 0
  const { width, depth, nx, nz, heights } = grid
  const u = (x / width + 0.5) * (nx - 1),
    v = (z / depth + 0.5) * (nz - 1)
  if (u < 0 || v < 0 || u > nx - 1 || v > nz - 1) return 0
  const ix = Math.min(nx - 2, Math.floor(u)),
    iz = Math.min(nz - 2, Math.floor(v))
  const p = ix + nx * iz,
    fx = u - ix,
    fz = v - iz
  if (fx + fz <= 1) return heights[p] * (1 - fx - fz) + heights[p + 1] * fx + heights[p + nx] * fz
  return heights[p + nx + 1] * (fx + fz - 1) + heights[p + nx] * (1 - fx) + heights[p + 1] * (1 - fz)
}

function surface(elements, config) {
  const soil = soils[config.ground] || soils.grass
  let load = 0,
    count = 0
  for (const e of elements) {
    if (e.kind !== 'brick' || e.row) continue
    load += e.exposure || 0
    count++
  }
  const amplitude = soil.relief * (1 - Math.exp((-1.9 * load) / Math.max(1, count)))
  const map = pattern(config.seed ?? 307197)
  const heights = new Float32Array(map.length)
  for (let i = 0; i < heights.length; i++) heights[i] = map[i] * amplitude
  return {
    width: PITCH * (W - 1),
    depth: PITCH * (D - 1),
    nx: W,
    nz: D,
    heights,
    amplitude,
    tint: soil.tint,
    pressure: soil.pressure,
  }
}

// A fixed support datum is fitted to the surviving contact patches. The
// slope comes from their area-weighted first moments. Raise the datum to
// the highest actual support to avoid penetrating a hill or the lower course.
function supportPlane(b, grid, result) {
  const shape = shapeOf(b)
  const bed = b.bed >= 0 ? result[b.bed] : null
  const thickness = bed ? bed.sy * (1 - sat(bed.localLoss)) : 0
  let hardTop = -Infinity
  let weight = 0,
    X = 0,
    Z = 0,
    H = 0,
    XX = 0,
    XH = 0,
    ZZ = 0,
    ZH = 0
  let n = 0
  function point(x, z, bottom, surface, area) {
    const h = surface - bottom
    x -= b.x
    z -= b.z
    weight += area
    X += x * area
    Z += z * area
    H += h * area
    XX += x * x * area
    ZZ += z * z * area
    XH += h * x * area
    ZH += h * z * area
    if (n + 5 > points.length) {
      const next = new Float64Array(points.length * 2)
      next.set(points)
      points = next
    }
    points[n++] = x
    points[n++] = z
    points[n++] = bottom
    points[n++] = surface
    points[n++] = area
  }
  if (!bed) {
    const { nx, ny, nz, solid } = b.erosion
    const cells = cellBoxes(b)
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++) {
        for (let y = 0; y < ny; y++) {
          const i = x + nx * (y + ny * z),
            j = 6 * i
          if (solid[i] <= 0.015) continue
          const cx = b.x + cells[j],
            cz = b.z + cells[j + 2]
          const dx = cells[j + 3],
            dz = cells[j + 5]
          const low = cells[j + 1] - cells[j + 4]
          point(cx, cz, low, groundHeight(grid, cx, cz), dx * dz * 4)
          for (const a of [-1, 1])
            for (const d of [-1, 1]) {
              const u = cx + a * dx,
                v = cz + d * dz
              point(u, v, low, groundHeight(grid, u, v), 0)
            }
          break
        }
      }
  } else {
    for (const s of b.contacts) {
      const lower = result[s.id]
      if (lower.fall > 0 || lower.loss >= 0.998) continue
      const sx = Math.sin(lower.tiltZ) * Math.cos(lower.tilt)
      const sz = -Math.sin(lower.tilt),
        sy = Math.cos(lower.tiltZ) * Math.cos(lower.tilt)
      const bounds = shapeOf(lower)
      const high =
        lower.y -
        lower.drop +
        sy * bounds.max[1] +
        sx * (sx < 0 ? bounds.min[0] : bounds.max[0]) +
        sz * (sz < 0 ? bounds.min[2] : bounds.max[2])
      hardTop = Math.max(hardTop, high)
      bearingPatches(s, b, lower, (x, z, area, bottom, top) => {
        const y = lower.y - lower.drop + top * sy + (x - lower.x) * sx + (z - lower.z) * sz
        point(x, z, bottom, y + thickness, area)
      })
    }
  }
  if (!n || !weight) {
    // At the release instant a zero-area support has just failed. Preserve
    // the last available course height for the start of rigid-body motion.
    let support = 0
    if (bed) {
      // Released neighbours do not remain in their former slots. A unit
      // awaiting release starts in its last course, never above that course.
      support = Number.isFinite(hardTop)
        ? Math.max(hardTop, Math.min(b.y + shape.min[1], hardTop + thickness))
        : b.y + shape.min[1]
      bed.drop = bed.y - support + thickness / 2
    }
    b.drop = b.y - support + shape.min[1]
    b.tiltZ = b.tilt = 0
    if (!bed) b.groundBearing = 0
    return
  }
  const slope = (x, xx, xh) =>
    Math.max(-0.063, Math.min(0.063, (xh - (x * H) / weight) / Math.max(0.1, xx - (x * x) / weight)))
  b.tiltZ = slope(X, XX, XH)
  b.tilt = -slope(Z, ZZ, ZH)
  let rise = 0
  if (bed) {
    // The highest support at one end and the highest corner of a tilted
    // course need not coincide. Summing both at each storey makes a wall
    // grow as its mortar deteriorates. Limit pitch/roll to the space
    // actually available in this joint; the bedding can compress locally.
    const lean = (Math.abs(b.tiltZ) * b.sx) / 2 + (Math.abs(b.tilt) * b.sz) / 2
    const clearance = Math.max(0, b.y + shape.min[1] - hardTop)
    const fraction = lean > 0 ? Math.min(1, clearance / (2 * lean)) : 1
    b.tiltZ *= fraction
    b.tilt *= fraction
    rise = lean * fraction
  }
  const sx = Math.sin(b.tiltZ) * Math.cos(b.tilt)
  const sy = Math.cos(b.tiltZ) * Math.cos(b.tilt)
  const sz = -Math.sin(b.tilt)
  let origin = -Infinity
  for (let j = 0; j < n; j += 5) {
    const h = points[j + 3] - points[j] * sx - points[j + 1] * sz - points[j + 2] * sy
    origin = Math.max(origin, h)
  }
  if (bed) {
    // The remaining ceramic is incompressible. Differential settlement
    // consumes the mortar thickness before a course can be forced upward.
    const hard = hardTop - shape.min[1] * sy + rise
    origin = Math.max(hard, Math.min(origin, b.y - rise))
  }
  b.drop = b.y - origin
  if (!bed) {
    // Soil yields slightly at the high points. Estimate the surface in
    // contact from near-touching columns instead of the bounding rectangle.
    const compliance = grid?.tint === -3 ? 0.35 : 2.8
    let area = 0
    for (let j = 0; j < n; j += 5) {
      if (!points[j + 4]) continue
      const gap = origin + points[j] * sx + points[j + 1] * sz + points[j + 2] * sy - points[j + 3]
      area += points[j + 4] * (1 - smooth(gap / compliance))
    }
    b.groundBearing = Math.min(b.sx * b.sz, area)
  }
  if (bed) bed.drop = bed.y - (b.y - b.drop + shape.min[1] - thickness / 2)
}

let points = new Float64Array(4096)

export function settleSupports(layout, result, config) {
  const grid = layout.wall
    ? surface(result, config)
    : {
        nx: W,
        nz: D,
        width: (W - 1) * 6,
        depth: (D - 1) * 6,
        heights: new Float32Array(W * D),
        tint: (soils[config.ground] ?? soils.grass).tint,
        amplitude: 0,
      }
  for (let i = 0; i < layout.brickCount; i++) {
    const b = result[i]
    if (b.erosion) supportPlane(b, grid, result)
    else {
      b.drop = b.sy / 2 + shapeOf(b).min[1]
      b.tiltZ = b.tilt = 0
    }
    if (!b.row && grid) b.groundPressure = grid.pressure
  }
  for (let i = layout.brickCount; i < result.length; i++) {
    const joint = result[i]
    if (joint.vertical) joint.drop = (result[joint.owners[0]].drop + result[joint.owners[1]].drop) / 2
  }
  return grid
}
