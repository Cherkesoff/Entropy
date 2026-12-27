import { ShapeUtils, Vector2 } from 'three'

// Clip the actual displaced skin against a plane in the scene. The new
// vertices stay in material coordinates for the wetness field and probe.
// The same immutable skin is reused for every position of the slider.
export function wallSection(row, body, axis, limit) {
  if (!row.used) return null
  const { positions: p, normals: n, triangles: idx, used } = row
  const m = body.m.elements,
    o = body.offset
  const world = (a, v, j) =>
    m[a + 12] + m[a] * (v[j] - o[0]) + m[a + 4] * (v[j + 1] - o[1]) + m[a + 8] * (v[j + 2] - o[2])
  const distance = new Float64Array(used)
  let inside = 0
  for (let i = 0; i < used; i++) {
    const d = world(axis, p, 3 * i) - limit
    // Break ties consistently at vertices exactly on the plane.
    distance[i] = Math.abs(d) < 1e-8 ? 1e-8 : d
    if (distance[i] < 0) inside++
  }
  if (!inside) return null
  if (inside === used) return row
  const positions = [],
    normals = [],
    triangles = [],
    flags = []
  const keep = new Int32Array(used),
    shared = new Map(),
    next = new Map()
  function vertex(a, b, t) {
    const id = flags.length
    for (let j = 0; j < 3; j++) {
      positions.push(p[3 * a + j] * (1 - t) + p[3 * b + j] * t)
      normals.push(n[3 * a + j] * (1 - t) + n[3 * b + j] * t)
    }
    flags.push(row.flags?.[t < 0.5 ? a : b] ?? 0)
    if (row.provenance) row.provenance.push(a, b, t)
    return id
  }
  function cross(a, b) {
    const key = Math.min(a, b) * used + Math.max(a, b)
    let id = shared.get(key)
    if (id == null) {
      id = vertex(a, b, distance[a] / (distance[a] - distance[b]))
      shared.set(key, id)
    }
    return id
  }
  const poly = new Int32Array(4)
  for (let j = 0; j < row.count; j += 3) {
    let a = idx[j + 2],
      count = 0,
      from,
      to
    for (let k = j; k < j + 3; k++) {
      const b = idx[k]
      if (distance[a] < 0 !== distance[b] < 0) {
        const id = cross(a, b)
        if (distance[b] < 0) from = id
        else to = id
        poly[count++] = id
      }
      if (distance[b] < 0) {
        if (!keep[b]) keep[b] = vertex(b, b, 0) + 1
        poly[count++] = keep[b] - 1
      }
      a = b
    }
    if (from != null) next.set(from, to)
    if (count >= 3) triangles.push(poly[0], poly[1], poly[2])
    if (count === 4) triangles.push(poly[0], poly[2], poly[3])
  }
  // Follow the directed triangle seams. Project in cyclic coordinate
  // order so the triangulated cut always faces the positive world axis.
  const loops = []
  for (const start of next.keys()) {
    let id = start
    const ring = []
    while (next.has(id)) {
      const j = 3 * id
      const a = world((axis + 1) % 3, positions, j)
      const b = world((axis + 2) % 3, positions, j)
      const point = new Vector2(a, b)
      point.index = id
      ring.push(point)
      const following = next.get(id)
      next.delete(id)
      id = following
    }
    const area = Math.abs(ShapeUtils.area(ring))
    if (id === start && ring.length >= 3 && area > 1e-7) loops.push({ ring, area, holes: [] })
  }
  // A cavity crossing the plane must stay open. Each odd nesting depth
  // belongs to the nearest enclosing piece; islands remain independent.
  loops.sort((a, b) => b.area - a.area)
  for (let i = 0; i < loops.length; i++) {
    const child = loops[i]
    child.level = 0
    for (let j = i - 1; j >= 0; j--) {
      const candidate = loops[j]
      if (!contains(candidate.ring, child.ring[0])) continue
      child.level = candidate.level + 1
      if (child.level % 2) candidate.holes.push(child.ring)
      break
    }
  }
  for (const { ring, holes, level } of loops) {
    if (level % 2) continue
    const faces = ShapeUtils.triangulateShape(ring, holes)
    const base = flags.length
    for (const list of [ring, ...holes])
      for (const point of list) {
        const j = point.index * 3
        positions.push(positions[j], positions[j + 1], positions[j + 2])
        normals.push(m[axis], m[axis + 4], m[axis + 8])
        flags.push(1)
        const src = row.provenance
        if (src) src.push(src[j], src[j + 1], src[j + 2])
      }
    for (const [a, b, c] of faces) triangles.push(base + a, base + b, base + c)
  }
  return { positions, normals, triangles, flags, used: flags.length, count: triangles.length }
}

function contains(ring, p) {
  let hit = false,
    a = ring[ring.length - 1]
  for (const b of ring) {
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y)) hit = !hit
    a = b
  }
  return hit
}
