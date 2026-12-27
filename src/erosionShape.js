// Material coordinates in mm, centred on the original brick. Positions of
// the surviving cells never scale about the centre of the original box.
const cache = new WeakMap()
const empty = () => ({
  min: [0, 0, 0],
  max: [0, 0, 0],
  size: [0, 0, 0],
  offset: [0, 0, 0],
  volume: 0,
  frac: 0,
  inertia: [0, 0, 0],
})

function blocks(e) {
  const field = e.erosion
  const cached = cache.get(field)
  if (cached) return cached
  const { nx, ny, nz, solid } = field,
    n = solid.length,
    xy = nx * ny
  const dx = e.sx / nx,
    dy = e.sy / ny,
    dz = e.sz / nz
  const box = new Float32Array(n * 6)
  let sum = 0
  for (let i = 0, k = 0; i < n; i++, k += 6) {
    const s = solid[i]
    if (!(s > 0)) continue
    sum += s
    const x = i % nx,
      y = Math.floor(i / nx) % ny,
      z = Math.floor(i / xy)
    const tx = (x + 0.5) * dx - e.sx * 0.5,
      ty = (y + 0.5) * dy - e.sy * 0.5,
      tz = (z + 0.5) * dz - e.sz * 0.5
    let hx = dx / 2,
      hy = dy / 2,
      hz = dz / 2,
      ox = 0,
      oy = 0,
      oz = 0
    // A partial boundary cell retreats towards its more intact neighbours.
    // Allocate the removed volume among its exposed axes. No retreat is
    // introduced at an internal cutting plane.
    if (s < 0.999999) {
      const gx = (x + 1 < nx ? solid[i + 1] : 0) - (x ? solid[i - 1] : 0)
      const gy = (y + 1 < ny ? solid[i + nx] : 0) - (y ? solid[i - nx] : 0)
      const gz = (z + 1 < nz ? solid[i + xy] : 0) - (z ? solid[i - xy] : 0)
      const ax = Math.abs(gx),
        ay = Math.abs(gy),
        az = Math.abs(gz),
        l = ax + ay + az
      if (l > 0.001) {
        hx *= s ** (ax / l)
        hy *= s ** (ay / l)
        hz *= s ** (az / l)
        ox = Math.sign(gx) * (dx / 2 - hx)
        oy = Math.sign(gy) * (dy / 2 - hy)
        oz = Math.sign(gz) * (dz / 2 - hz)
      } else {
        // Isolated remnants have no preferred surviving face.
        hx *= Math.sqrt(s)
        hz *= Math.sqrt(s)
      }
    }
    box[k] = tx + ox
    box[k + 1] = ty + oy
    box[k + 2] = tz + oz
    box[k + 3] = hx
    box[k + 4] = hy
    box[k + 5] = hz
  }
  const data = { box, sum, volume: dx * dy * dz, parts: new WeakMap() }
  cache.set(field, data)
  return data
}

export function cellBoxes(e) {
  return blocks(e).box
}

export function shapeOf(e, cells = null) {
  if (!e.erosion) {
    const f = Math.cbrt(Math.max(0, 1 - e.loss)),
      size = [e.sx * f, e.sy * f, e.sz * f]
    return {
      size,
      offset: [0, 0, 0],
      volume: size[0] * size[1] * size[2],
      min: size.map((x) => -0.5 * x),
      max: size.map((x) => 0.5 * x),
      frac: 1,
    }
  }
  const data = blocks(e),
    { box, sum, volume } = data
  if (!sum) return empty()
  const cached = cells ? data.parts.get(cells) : data.full
  if (cached) return cached
  const { solid } = e.erosion
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  const offset = [0, 0, 0],
    moment = [0, 0, 0]
  let mass = 0
  const n = cells ? cells.length : solid.length
  for (let j = 0; j < n; j++) {
    const i = cells ? cells[j] : j,
      s = solid[i]
    if (!(s > 0)) continue
    mass += s
    for (let d = 0; d < 3; d++) {
      const p = box[i * 6 + d],
        h = box[i * 6 + d + 3]
      offset[d] += s * p
      moment[d] += s * (p * p + (h * h) / 3)
      if (s > 0.015) {
        min[d] = Math.min(min[d], p - h)
        max[d] = Math.max(max[d], p + h)
      }
    }
  }
  if (mass <= 0) return empty()
  for (let d = 0; d < 3; d++) {
    offset[d] /= mass
    moment[d] = Math.max(0.001, moment[d] / mass - offset[d] ** 2)
    if (!Number.isFinite(min[d])) {
      min[d] = offset[d]
      max[d] = offset[d]
    }
  }
  const inertia = [moment[1] + moment[2], moment[0] + moment[2], moment[0] + moment[1]]
  const result = {
    min,
    max,
    size: max.map((p, d) => p - min[d]),
    offset,
    volume: mass * volume,
    frac: mass / sum,
    inertia,
  }
  if (cells) data.parts.set(cells, result)
  else data.full = result
  return result
}

// Convex hull of the surviving cells. For each octant omit a corner
// only if a neighbouring cell has an equal or further support in all
// three signed coordinates. A thin exposed ledge remains a collider.
function hull(e, cells, centre, start, end) {
  const { solid, nx, ny } = e.erosion,
    box = cellBoxes(e)
  const n = cells ? cells.length : solid.length
  const alive = new Uint8Array(solid.length)
  const points = new Float32Array(24 * n)
  let length = 0
  for (let j = 0; j < n; j++) {
    const i = cells ? cells[j] : j
    if (solid[i] >= 0.055 && i % nx >= start && i % nx < end) alive[i] = 1
  }
  // Inset by the radius of the rounded hull skin.
  function extreme(i, d, s) {
    const h = box[6 * i + 3 + d]
    return box[6 * i + d] + s * (h - Math.min(0.35, 0.5 * h))
  }
  function covers(k, x, y, z, dx, dy, dz) {
    return (
      alive[k] &&
      dx * (extreme(k, 0, dx) - x) >= 0 &&
      dy * (extreme(k, 1, dy) - y) >= 0 &&
      dz * (extreme(k, 2, dz) - z) >= 0
    )
  }
  for (let j = 0; j < n; j++) {
    const i = cells ? cells[j] : j
    if (!alive[i]) continue
    for (let dx = -1; dx <= 1; dx += 2)
      for (let dy = -1; dy <= 1; dy += 2)
        for (let dz = -1; dz <= 1; dz += 2) {
          const x = extreme(i, 0, dx),
            y = extreme(i, 1, dy),
            z = extreme(i, 2, dz)
          if (
            covers(i + dx, x, y, z, dx, dy, dz) ||
            covers(i + nx * dy, x, y, z, dx, dy, dz) ||
            covers(i + nx * ny * dz, x, y, z, dx, dy, dz)
          )
            continue
          points[length++] = (x - centre[0]) * 0.001
          points[length++] = (y - centre[1]) * 0.001
          points[length++] = (z - centre[2]) * 0.001
        }
  }
  return length ? points.slice(0, length) : null
}
export function solidsFor(e, cells, shape = shapeOf(e, cells)) {
  const { nx } = e.erosion
  const { size, volume, offset } = shape
  // Subdivide concave stock along the bed instead of bridging a deep
  // underside cavity with the convex hull of the entire brick.
  if (size[0] > 140 && volume < 0.61 * size[0] * size[1] * size[2]) {
    const split = Math.round((offset[0] / e.sx + 0.5) * nx)
    const a = hull(e, cells, offset, 0, split),
      b = hull(e, cells, offset, split, nx)
    if (a && b) return [a, b]
  }
  const whole = hull(e, cells, offset, 0, nx)
  return whole ? [whole] : []
}

// Local projection of the surviving material for an arbitrary body attitude.
// Values are heights in mm relative to the centre of mass.
export function bearingHeights(e, cells, q, offset, foot = null) {
  const [x, y, z, w] = q,
    u = 2 * (x * y + w * z),
    v = 1 - 2 * (x * x + z * z),
    r = 2 * (y * z - w * x)
  const box = cellBoxes(e),
    field = e.erosion.solid
  const n = cells ? cells.length : field.length
  let lo = Infinity,
    hi = -Infinity
  for (let j = 0; j < n; j++) {
    const i = cells ? cells[j] : j
    if (field[i] < 0.055) continue
    const a = 6 * i
    const h = (box[a] - offset[0]) * u + (box[a + 1] - offset[1]) * v + (box[a + 2] - offset[2]) * r
    const d = box[a + 3] * Math.abs(u) + box[a + 4] * Math.abs(v) + box[a + 5] * Math.abs(r)
    if (h - d < lo) {
      lo = h - d
      if (foot) {
        foot.x = box[a] - offset[0] - Math.sign(u) * box[a + 3]
        foot.y = box[a + 1] - offset[1] - Math.sign(v) * box[a + 4]
        foot.z = box[a + 2] - offset[2] - Math.sign(r) * box[a + 5]
      }
    }
    hi = Math.max(hi, h + d)
  }
  return Number.isFinite(lo) ? [lo, hi] : [0, 0]
}
