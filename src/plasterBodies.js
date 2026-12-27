import { hash } from './masonryBlocks.js'

export const panels = ['front', 'back', 'left', 'right', 'top']
// Two tangential axes, normal axis and outward sign.
const axes = [
  [0, 1, 2, 1],
  [0, 1, 2, -1],
  [2, 1, 0, -1],
  [2, 1, 0, 1],
  [0, 2, 1, 1],
]
const layouts = new Map()

// The physics and rendering paths share the irregular reference lattice.
// The coarse cell is the indivisible unit of adhesion. Perturb its boundary
// vertices, never its identity or its correspondence to the probe.
function lattice(coat, seed, wall) {
  const sub = wall ? 2 : 3
  const nu = coat.nx * sub,
    nv = coat.ny * sub,
    pitch = nu + 1
  const count = pitch * (nv + 1)
  const u = new Float32Array(count),
    v = new Float32Array(count)
  const rough = new Float32Array(count),
    sample = new Uint16Array(count)
  const patch = new Uint16Array(nu * nv)
  for (let j = 0, p = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++, p++) {
      const key = seed + Math.imul(p, 0x1af37)
      u[p] = (i + (i && i < nu ? (hash(key + 10) - 0.5) * 0.57 : 0)) / nu
      v[p] = (j + (j && j < nv ? (hash(key + 11) - 0.5) * 0.57 : 0)) / nv
      rough[p] = hash(key + 12) - 0.5
      sample[p] =
        Math.min(coat.nx - 1, Math.floor(u[p] * coat.nx)) +
        coat.nx * Math.min(coat.ny - 1, Math.floor(v[p] * coat.ny))
      if (i < nu && j < nv) patch[j * nu + i] = Math.floor(i / sub) + coat.nx * Math.floor(j / sub)
    }
  }
  return { nu, nv, pitch, u, v, rough, sample, patch }
}

// Andrew's monotone chain on each panel. Its two parallel sections form
// the convex collision envelope. Concavities stay in the rendered mesh.
function contour(vertices, u, v) {
  const points = [...vertices].sort((a, b) => u[a] - u[b] || v[a] - v[b])
  const cross = (a, b, c) => (u[b] - u[a]) * (v[c] - v[a]) - (v[b] - v[a]) * (u[c] - u[a])
  function half(list) {
    const stack = []
    for (const p of list) {
      while (stack.length > 1 && cross(stack.at(-2), stack.at(-1), p) <= 0) stack.pop()
      stack.push(p)
    }
    stack.pop()
    return stack
  }
  return half(points).concat(half(points.reverse()))
}

// At an outer edge of the plastered brick the adjacent sheets share a
// mitre. The inner section follows the substrate and the outer spans grow
// with the perpendicular distance. The wall has a single flush facade.
export function plasterPoint(out, panel, u, v, distance) {
  const [a, b, c, sign] = panel.axes
  const add = panel.wall ? 0 : distance
  out[a] = (panel.size[a] + 2 * add) * (u - 0.5)
  out[b] = b === 1 ? (panel.size[b] + add) * v : (panel.size[b] + 2 * add) * (v - 0.5)
  out[c] = panel.base + sign * distance
  return out
}

function templates(panel, coat) {
  const { pitch, nu, u, v, patch } = panel.grid
  const map = new Map()
  for (let i = 0; i < coat.nx * coat.ny; i++) {
    const id = panel.ids[i]
    let group = map.get(id)
    if (!group) {
      group = { cells: [], vertices: new Set(), u: 0, v: 0 }
      map.set(id, group)
    }
    group.cells.push(i)
    group.u += (i % coat.nx) + 0.5
    group.v += Math.floor(i / coat.nx) + 0.5
  }
  for (let k = 0; k < patch.length; k++) {
    const p = k + Math.floor(k / nu)
    const vertices = map.get(panel.ids[patch[k]]).vertices
    vertices
      .add(p)
      .add(p + 1)
      .add(p + pitch)
      .add(p + pitch + 1)
  }
  const [a, b, c, sign] = panel.axes
  const area = (panel.size[a] * panel.size[b]) / (coat.nx * coat.ny)
  const normal = [0, 0, 0]
  normal[c] = sign
  const bodies = []
  for (const [id, g] of map) {
    const n = g.cells.length
    // Same nominal area and mass measure as in the weathering solver.
    // Surface roughness and the mitred lip do not add material inventory.
    const center = plasterPoint([], panel, g.u / (n * coat.nx), g.v / (n * coat.ny), coat.thickness / 2)
    const hull = contour(g.vertices, u, v)
    const corners = new Float32Array(6 * hull.length)
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    let at = 0
    for (const distance of [0, coat.thickness]) {
      for (const p of hull) {
        const point = plasterPoint([], panel, u[p], v[p], distance)
        for (let j = 0; j < 3; j++) {
          min[j] = Math.min(min[j], point[j])
          max[j] = Math.max(max[j], point[j])
          corners[at++] = point[j] - center[j]
        }
      }
    }
    bodies.push({
      id,
      face: panel.face,
      cells: g.cells,
      center,
      corners,
      normal,
      boxCenter: min.map((v, j) => (v + max[j]) / 2),
      size: min.map((v, j) => max[j] - v),
      volume: area * n * coat.thickness,
    })
  }
  return bodies
}

export function plasterPanel(m, face, coat) {
  const [a, b, c, sign] = axes[face]
  const seed = ((m.seed ?? 307197) ^ Math.imul(face + 1, 16777619)) >>> 0
  const key = [seed, face, m.width, m.height, m.depth, coat.nx, coat.ny, coat.thickness].join('/')
  let panel = layouts.get(key)
  if (panel && coat.groupId && !panel.ids.every((id, i) => coat.groupId[i] === id)) panel = null
  if (panel) {
    layouts.delete(key)
    layouts.set(key, panel)
    return panel
  }
  const wall = m.width > 400,
    size = [m.width, m.height, m.depth]
  const ids =
    coat.groupId?.slice() ?? Uint16Array.from({ length: coat.nx * coat.ny }, (_, i) => face * 8192 + i)
  panel = {
    face: panels[face],
    wall,
    size,
    axes: [a, b, c, sign],
    ids,
    grid: lattice(coat, seed, wall),
    base: (c === 1 ? m.height / 2 : 0) + (sign * size[c]) / 2,
  }
  panel.bodies = templates(panel, coat)
  if (layouts.size >= 24) layouts.delete(layouts.keys().next().value)
  layouts.set(key, panel)
  return panel
}

// All sizes in mm. Corners are unscaled XYZ triples relative to center.
// Only the varying scalar properties are copied; geometry is shared read-only.
export function plasterBodies(m) {
  const out = []
  for (let f = 0; f < panels.length; f++) {
    const coat = m.coats?.[panels[f]] ?? (f === 0 ? m.coat : null)
    if (!coat) continue
    const panel = plasterPanel(m, f, coat)
    for (const body of panel.bodies) {
      const i = body.cells[0]
      const baseId = coat.baseId?.[i] ?? 0
      out.push({
        ...body,
        baseId,
        drop: m.elements?.[baseId]?.drop || 0,
        fallYear: coat.fallYear[i],
        loss: coat.loss[i],
      })
    }
  }
  return out
}
