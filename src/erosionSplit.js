import { shapeOf } from './erosionShape.js'

// Face-connected ceramic regions. Each cell has one owner even if the
// surviving body splits again. A weak plane is evaluated in material space,
// independently of camera, calendar increments and the current mesh LOD.
export function cellVolume(e) {
  const f = e.erosion
  return (e.sx * e.sy * e.sz) / f.solid.length
}
const cache = new Map()
function topology(nx, ny, nz) {
  const k = nx + '/' + ny + '/' + nz
  if (cache.has(k)) return cache.get(k)
  const n = nx * ny * nz
  const coords = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)]
  for (let i = 0; i < n; i++) {
    coords[0][i] = i % nx
    coords[1][i] = Math.floor(i / nx) % ny
    coords[2][i] = Math.floor(i / (nx * ny))
  }
  const t = {
    coords,
    steps: [1, nx, nx * ny],
    dims: [nx, ny, nz],
    all: Uint16Array.from({ length: n }, (_, i) => i),
  }
  cache.set(k, t)
  return t
}
const sat = (x) => Math.min(1, Math.max(0, x))

function disconnected(solid, mask, whole, grid, min) {
  const n = solid.length,
    queue = new Uint16Array(n)
  let largest = null,
    mass = 0,
    total = 0
  for (const start of whole) {
    if (mask[start] !== 1 || solid[start] < 0.065) continue
    let size = 0,
      count = 1
    mask[start] = 2
    queue[0] = start
    for (let j = 0; j < count; j++) {
      const i = queue[j]
      size += solid[i]
      for (let d = 0; d < 3; d++) {
        const s = grid.steps[d],
          x = grid.coords[d][i]
        let u = i - s
        if (x > 0 && mask[u] === 1 && solid[u] >= 0.065) {
          queue[count++] = u
          mask[u] = 2
        }
        u = i + s
        if (x + 1 < grid.dims[d] && mask[u] === 1 && solid[u] >= 0.065) {
          queue[count++] = u
          mask[u] = 2
        }
      }
    }
    total += size
    if (size > mass) {
      largest = queue.slice(0, count)
      mass = size
    }
  }
  if (mass < min || total - mass < min) return null
  for (const i of largest) mask[i] = 3
  const rest = whole.filter((i) => mask[i] !== 3)
  return [largest, rest]
}

// Work per unit fracture area is a scenario parameter. The bonded area,
// chemistry and residual cross-section belong to this particular fragment.
export function weakest(e, meta, hit = null) {
  const f = e.erosion
  if (!f || meta.part > 16382) return null
  const { solid, damage, nx, ny, nz } = f
  const grid = topology(nx, ny, nz),
    cells = meta.cells ?? grid.all
  const weight = shapeOf(e, cells).volume / cellVolume(e)
  // Below a few centimetres the remaining aggregate belongs to the loose
  // granular fraction. Only a load-bearing section releases a new rigid body.
  const min = hit ? Math.max(14, solid.length * 0.079) : Math.max(15, solid.length * 0.105)
  if (weight < 2 * min || cells.length < 2 * min) return null
  const mask = new Uint8Array(solid.length)
  for (const i of cells) mask[i] = 1
  if (!hit) {
    const detached = disconnected(solid, mask, cells, grid, Math.max(5, min * 0.26))
    if (detached) return { groups: detached, reason: 'separation', area: 0, fractureWork: 0 }
  }
  let winner,
    best = Infinity
  const pitch = [e.sx / nx, e.sy / ny, e.sz / nz]
  for (let d = 0; d < 3; d++) {
    const L = grid.dims[d],
      step = grid.steps[d],
      coord = grid.coords[d]
    const plane = new Float64Array(L),
      strength = new Float64Array(L),
      mass = new Float64Array(L)
    for (const i of cells) {
      const x = coord[i]
      mass[x] += solid[i]
      if (x === L - 1 || !mask[i + step]) continue
      const a = Math.min(solid[i], solid[i + step])
      if (!a) continue
      const residual = 1 - 0.5 * (damage[i] + damage[i + step])
      plane[x] += a
      strength[x] += a * (0.09 + 0.91 * residual * residual)
    }
    let left = 0
    for (let j = 0; j < L - 1; j++) {
      left += mass[j]
      const small = Math.min(left, weight - left)
      if (small < min || !plane[j]) continue
      const area = (plane[j] * cellVolume(e)) / pitch[d]
      const bonded = strength[j] / plane[j]
      const shrink = plane[j] / (solid.length / L)
      const balance = (4 * left * (weight - left)) / (weight * weight)
      const location = (j + 1 - L * 0.5) * pitch[d]
      // Scenario estimate near 0.10 N/mm for fresh solid brick. Each bond
      // in the load path loses capacity with moisture and local damage.
      const work = area * 1e-6 * 105 * (1 - 0.32 * e.water) * (0.28 + 0.72 * bonded)
      let score
      if (hit) {
        const gap = Math.abs(location - hit[d])
        score = (work * (1 + gap / Math.max(24, meta.size[d] * 0.42))) / (0.68 + 0.32 * balance)
      } else {
        // A broad section of intact material must not shed an entire half
        // just because some superficial cells have decayed. Compare the
        // remaining ligament with the smaller volume that loads it.
        const section = plane[j] / Math.pow(small, 2 / 3)
        const weakness = bonded * section * (0.66 + 0.34 * shrink)
        const threshold = 0.057 + 0.032 * e.water + 0.019 * e.ice
        if (weakness >= threshold || (shrink > 0.66 && e.loss < 0.32)) continue
        score = weakness / (0.54 + 0.46 * balance)
      }
      if (score < best) {
        best = score
        winner = { d, j, area, fractureWork: work, reason: hit ? 'impact' : 'weather', score }
      }
    }
  }
  if (!winner) return null
  const axis = grid.coords[winner.d],
    j = winner.j
  winner.groups = [cells.filter((i) => axis[i] <= j), cells.filter((i) => axis[i] > j)]
  return winner
}
