import { hash, smooth } from './masonryBlocks.js'
import { groundHeight } from './masonryGround.js'

// The support height under a buried brick can be far below its cover.
// Plants, raindrops and the visible skin need the latter. The solver only
// includes an obstacle in this field when the top carries sediment.
export function talusTop(grid, dst = new Float32Array(grid.base.length)) {
  const { base, sediment } = grid
  const { depth, obstacle } = sediment
  for (let i = 0; i < base.length; i++) {
    dst[i] = base[i] + depth[i] + (depth[i] > 0 ? obstacle[i] : 0)
  }
  return dst
}

const unlimited = [Infinity, Infinity, Infinity]
let surface = new Float32Array(0)

// The same top-right to bottom-left triangles as the collision field.
// For a vertical section we insert an interpolated column/row at the exact
// cut rather than stepping between grid lines while the slider moves.
export function drawTalus(out, grid, stats, seed, limit = unlimited, worldSections = false) {
  const { base, nx, nz, width, depth: span, sediment } = grid
  const { depth, clay, soil, coarse, obstacle, trapped, mixedDepth } = sediment
  const sx = width / (nx - 1),
    sz = span / (nz - 1)
  const xmax = Math.min(width / 2, limit[0]),
    zmax = Math.min(span / 2, limit[2])
  const cols = Math.min(nx, Math.ceil((xmax + width / 2) / sx) + 1),
    rows = Math.min(nz, Math.ceil((zmax + span / 2) / sz) + 1)
  if (cols < 2 || rows < 2 || limit[1] <= 0) return
  if (surface.length !== base.length) surface = new Float32Array(base.length)
  const h = talusTop(grid, surface)
  const at = (u, v) => u + v * nx
  const X = (u) => Math.min(xmax, sx * u - width / 2)
  const Z = (v) => Math.min(zmax, sz * v - span / 2)
  const xFrac = cols - 1 - (xmax + width / 2) / sx
  const zFrac = rows - 1 - (zmax + span / 2) / sz
  function sample(a, u, v) {
    const p = at(u, v)
    if (u === cols - 1 && xFrac > 0) return a[p] + (a[p - 1] - a[p]) * xFrac
    if (v === rows - 1 && zFrac > 0) return a[p] + (a[p - nx] - a[p]) * zFrac
    return a[p]
  }
  function exposed(u, v) {
    const top = sample(h, u, v)
    if (top <= limit[1]) return top
    const above = sample(obstacle, u, v)
    if (above > 0) {
      const under = sample(base, u, v) + (trapped ? sample(trapped, u, v) : 0)
      if (limit[1] < under + above) return Math.min(under, limit[1])
    }
    return limit[1]
  }
  // Kind 4 is the upper surface and 5 the exposed section. Attributes
  // carry coarse share (mixed soil thickness in a section), depth below
  // the surface, ceramic share, column thickness and soil maturity.
  function vertex(u, v, y, dx, dy, dz, kind) {
    const x = X(u),
      z = Z(v)
    const solid = sample(obstacle, u, v)
    const lock = solid > 0 && trapped ? sample(trapped, u, v) : 0
    const lower = solid > 0 && y <= sample(base, u, v) + lock
    const below = sample(h, u, v) - y - (lower ? solid : 0),
      loose = sample(depth, u, v) - (kind === 4 && !lower ? lock : 0),
      mixed = mixedDepth ? sample(mixedDepth, u, v) : 0
    const mature = Math.max(sample(soil, u, v), smooth(mixed / 2) * (1 - smooth(loose / 8)))
    out.vertex(
      x,
      y,
      z,
      dx,
      dy,
      dz,
      x,
      y,
      z,
      stats.water,
      stats.ice,
      kind === 5 || below > 0 ? mixed : sample(coarse, u, v),
      below,
      kind,
      sample(clay, u, v),
      loose,
      mature,
      -1,
    )
  }
  const first = out.count
  for (let v = 0; v < rows; v++) {
    for (let u = 0; u < cols; u++) {
      const a = Math.max(0, u - 1),
        b = Math.min(u + 1, cols - 1),
        c = Math.max(0, v - 1),
        d = Math.min(v + 1, rows - 1)
      const y = exposed(u, v)
      const plane = y === limit[1]
      const dx = plane ? 0 : (exposed(a, v) - exposed(b, v)) / (X(b) - X(a))
      const dz = plane ? 0 : (exposed(u, c) - exposed(u, d)) / (Z(d) - Z(c))
      vertex(u, v, y, dx, 1, dz, 4)
      if (!u || !v) continue
      const i = at(u, v)
      if (Math.max(h[i], h[i - 1], h[i - nx], h[i - nx - 1]) < 0.05) continue
      const p = first + u + v * cols
      out.quad(p - cols, p, p - 1, p - cols - 1, false, -1)
    }
  }
  // Close the vertical cut. If an intact block carries loose material,
  // retain both sediment bands, leaving the volume of the brick open.
  function curtain(acrossX, end, lower) {
    const length = acrossX ? cols : rows
    const fixed = end ? (acrossX ? rows : cols) - 1 : 0
    const sign = end ? 1 : -1
    let previous = false
    for (let k = 0; k < length; k++) {
      const u = acrossX ? k : fixed,
        v = acrossX ? fixed : k
      let low = 0,
        high = exposed(u, v)
      // The collision envelope of a rotated fragment overestimates its
      // section and would punch triangular holes through the cut. Where
      // actual caps exist their depth masks the soil at pixel resolution.
      const solid = worldSections ? 0 : sample(obstacle, u, v)
      const under = sample(base, u, v) + (trapped ? sample(trapped, u, v) : 0)
      if (lower) high = solid > 0 ? Math.min(high, under) : 0
      else if (solid > 0) low = Math.min(high, under + solid)
      const first = out.count
      const kind = end && limit[acrossX ? 2 : 0] < Infinity ? 5 : 4
      for (let j = 0; j < 2; j++)
        vertex(u, v, j ? high : low, acrossX ? 0 : sign, 0, acrossX ? sign : 0, kind)
      const valid = high - low > 0.05
      if (k && (previous || valid)) out.quad(first - 2, first - 1, first + 1, first, end !== acrossX, -1)
      previous = valid
    }
  }
  for (const axis of [true, false]) {
    curtain(axis, false, false)
    curtain(axis, true, false)
    if (limit[axis ? 2 : 0] < Infinity) curtain(axis, true, true)
  }
  surfaceGrit(out, grid, h, stats, seed, sx, sz, xmax, zmax, limit[1])
}

// Open bevels embedded in the upper few mm represent exposed grains of
// the same bed. No additional solids, contact heights or mass are created.
// Coordinates and choices belong to a grid site and survive a rewind.
function surfaceGrit(out, grid, h, stats, seed, sx, sz, xmax, zmax, ymax) {
  const { nx, nz, width, sediment } = grid
  const { clay, depth, coarse, soil, trapped, obstacle } = sediment
  const pitch = Math.min(sx, sz)
  const relief = { ...grid, heights: h }
  const exposed = (i) => depth[i] - (obstacle[i] > 0 && trapped ? trapped[i] : 0)
  for (let v = 0; v < nz - 1; v++)
    for (let u = 0; u < nx - 1; u++) {
      const i = u + nx * v
      if (Math.max(depth[i], depth[i + 1], depth[i + nx], depth[i + nx + 1]) < 0.6) continue
      for (let side = 0; side < 2; side++) {
        const k = seed ^ Math.imul(i * 2 + side + 1, 0x59d2cf)
        const p = side ? i + nx + 1 : i,
          s = side ? -1 : 1
        let a = hash(k + 3),
          b = hash(k + 4)
        if (a + b > 1) {
          a = 1 - a
          b = 1 - b
        }
        const d = 1 - a - b
        const thick = exposed(p) * d + exposed(p + s) * a + exposed(p + nx * s) * b
        const fraction = coarse[p] * d + coarse[p + s] * a + coarse[p + nx * s] * b
        const age = soil[p] * d + soil[p + s] * a + soil[p + nx * s] * b
        const exposure = (0.42 + 0.82 * fraction) * (1 - 0.67 * age)
        const show = smooth((exposure * smooth(thick / 13) - hash(k + 8)) / 0.18)
        if (!show) continue
        const radius =
          Math.min(thick * 0.74, pitch * (0.147 + (0.54 + 0.84 * fraction) * hash(k + 1) ** 3.14)) * show
        if (radius < 0.88) continue
        const dx = (h[p + s] - h[p]) / (sx * s),
          dz = (h[p + nx * s] - h[p]) / (sz * s)
        if (dx * dx + dz * dz > 1.8) continue
        const x = (u + side + s * a) * sx - width / 2,
          z = (v + side + s * b) * sz - grid.depth / 2,
          y = h[p] + dx * (sx * s * a) + dz * (sz * s * b)
        if (x + radius * 1.6 > xmax || z + radius * 1.6 > zmax || y + radius * 3 > ymax) continue
        const blend = clay[p] * d + clay[p + s] * a + clay[p + nx * s] * b
        const fired = hash(k + 10) < blend
        const angle = 6.283185 * hash(k + 2)
        const cos = Math.cos(angle),
          sin = Math.sin(angle),
          sides = 3 + Math.floor(3.2 * hash(k + 11))
        const tone = hash(k + 5),
          aspect = 0.34 + 0.65 * hash(k + 6),
          rise = 0.19 + 0.61 * hash(k + 7),
          phase = hash(k + 12)
        const first = out.count
        for (let j = 0; j < sides; j++) {
          const theta = ((j + phase + 0.36 * (hash(k + 20 + j) - 0.5)) * 6.283185) / sides
          const length = 0.74 + 0.61 * hash(k + 28 + j)
          const xx = length * Math.cos(theta),
            zz = length * Math.sin(theta) * aspect
          const rx = cos * xx - sin * zz,
            rz = sin * xx + cos * zz
          for (let top = 0; top <= 1; top++) {
            const scale = top ? 0.21 + 0.52 * hash(k + 36 + j) : 1
            const ax = rx * radius * scale,
              az = rz * radius * scale
            const ay = radius * (top ? rise * (0.33 + 0.98 * hash(k + 44 + j)) : -0.19)
            const px = x + ax,
              pz = z + az
            // Larger flake rims can cross a triangle edge. Embed those
            // corners in the local bed instead of extending its tangent.
            const plane = y + ax * dx + az * dz
            const foot = !top && radius > 0.25 * pitch ? Math.min(plane, groundHeight(relief, px, pz)) : plane
            const py = Math.max(0, foot + ay)
            const sideLight = top ? 0.29 : 1.27
            out.vertex(
              px,
              py,
              pz,
              rx * sideLight - dx,
              1,
              rz * sideLight - dz,
              px,
              py,
              pz,
              stats.water,
              stats.ice,
              fraction,
              top,
              6,
              +fired,
              tone,
              age,
              -1,
            )
          }
        }
        for (let j = 0; j < 2 * sides; j += 2) {
          const lo = first + j,
            next = first + ((j + 2) % (2 * sides))
          out.quad(lo, lo + 1, next + 1, next, true, -1)
        }
        if (out.used + (sides - 2) * 3 > out.index.length) out.grow()
        for (let j = 1; j < sides - 1; j++) {
          out.lookup[out.used / 3] = -1
          out.index[out.used++] = first + 1
          out.index[out.used++] = first + 2 * j + 3
          out.index[out.used++] = first + 2 * j + 1
        }
      }
    }
}
