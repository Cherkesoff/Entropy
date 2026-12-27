import { groundHeight } from './masonryGround.js'

// Rapier uses one triangle field for the whole dynamic episode. Fit a new
// field to the *initial* occupied volume before releasing any bonds. The
// visual sediment may bury a side, but cannot appear underneath and jack
// up the entire stack. Only the contact surface is fitted here.
export function contactGround(grid, stride, bodies) {
  const { width, depth } = grid
  const nx = Math.ceil((grid.nx - 1) / stride) + 1,
    nz = Math.ceil((grid.nz - 1) / stride) + 1
  const heights = new Float32Array(nx * nz)
  const dx = width / (nx - 1),
    dz = depth / (nz - 1)
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++)
      heights[z * nx + x] = groundHeight(grid, dx * x - width / 2, dz * z - depth / 2)
  if (bodies) {
    // Limit a triangle by its barycentric height at a point on a support
    // polygon. Lower only the part above the solid. No upward projection
    // of a rigid body, no change to the inventory or the deposit mesh.
    function seat(x, y, z) {
      if (y >= grid.amplitude) return
      const u = x / dx + (nx - 1) / 2,
        w = z / dz + (nz - 1) / 2
      if (u < 0 || w < 0 || u >= nx - 1 || w >= nz - 1) return
      const i = u | 0,
        j = w | 0,
        a = u - i,
        b = w - j,
        p = j * nx + i
      const first = a + b <= 1
      const k = first ? p : p + nx + 1
      const r = p + 1,
        s = p + nx
      const rk = first ? 1 - a - b : a + b - 1,
        rr = first ? a : 1 - b,
        rs = first ? b : 1 - a
      const level = Math.max(0, y)
      const excess = heights[k] * rk + heights[r] * rr + heights[s] * rs - level
      if (excess < 0.03) return
      const hk = Math.max(0, heights[k] - level),
        hr = Math.max(0, heights[r] - level),
        hs = Math.max(0, heights[s] - level)
      const share = Math.min(1, excess / (hk * rk + hr * rr + hs * rs))
      heights[k] -= share * hk
      heights[r] -= share * hr
      heights[s] -= share * hs
    }
    for (const body of bodies) {
      if (!body.points?.length) continue
      const pos = body.rb.translation()
      if (pos.y * 1000 > grid.amplitude + Math.hypot(...body.meta.size)) continue
      const { x, y, z, w } = body.rb.rotation()
      const m00 = 1 - 2 * (y * y + z * z),
        m01 = 2 * (x * y - z * w),
        m02 = 2 * (x * z + y * w)
      const m10 = 2 * (x * y + z * w),
        m11 = 1 - 2 * (x * x + z * z),
        m12 = 2 * (y * z - x * w)
      const m20 = 2 * (x * z - y * w),
        m21 = 2 * (y * z + x * w),
        m22 = 1 - 2 * (x * x + y * y)
      for (const col of body.cols) {
        const triangles = col.indices()
        if (!triangles?.length) continue
        const p = col.vertices()
        for (let i = 0; i < p.length; i += 3) {
          const a = p[i],
            b = p[i + 1],
            c = p[i + 2]
          p[i] = 1000 * (pos.x + m00 * a + m01 * b + m02 * c)
          p[i + 1] = 1000 * (pos.y + m10 * a + m11 * b + m12 * c)
          p[i + 2] = 1000 * (pos.z + m20 * a + m21 * b + m22 * c)
          seat(p[i], p[i + 1], p[i + 2])
        }
        // Sample faces too. A tall interior cell can be missed by testing
        // just the corners of a long flat brick.
        for (let i = 0; i < triangles.length; i += 3) {
          const a = 3 * triangles[i],
            b = 3 * triangles[i + 1],
            c = 3 * triangles[i + 2]
          if (Math.min(p[a + 1], p[b + 1], p[c + 1]) > grid.amplitude) continue
          const length = (s, t) => Math.max(Math.abs(p[s] - p[t]) / dx, Math.abs(p[s + 2] - p[t + 2]) / dz)
          const steps = Math.ceil(2 * Math.max(length(a, b), length(a, c), length(b, c)))
          if (steps <= 1) continue
          for (let j = 0; j <= steps; j++)
            for (let k = 0; k <= steps - j; k++) {
              const l = steps - j - k
              seat(
                (l * p[a] + j * p[b] + k * p[c]) / steps,
                (l * p[a + 1] + j * p[b + 1] + k * p[c + 1]) / steps,
                (l * p[a + 2] + j * p[b + 2] + k * p[c + 2]) / steps,
              )
            }
        }
      }
    }
  }
  const columnMajor = new Float32Array(heights.length)
  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) columnMajor[x * nz + z] = heights[z * nx + x] * 0.001
  return { nx, nz, width, depth, heights, columnMajor }
}
