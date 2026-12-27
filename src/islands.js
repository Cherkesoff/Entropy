import { Box3, BufferGeometry, DynamicDrawUsage, Sphere, Vector3 } from 'three'

// Erosion can disconnect a surface inside a single rigid-body ID. The
// renderer uses a second position buffer only for those split surfaces.
const topology = new WeakMap()
const corrections = new WeakMap()

export function probeOffset(geometry, vertexIndex) {
  const entry = corrections.get(geometry)
  return entry?.offset[entry.labels[vertexIndex]] ?? 0
}

function release(event) {
  const source = event.target
  const copy = topology.get(source)?.copy
  if (copy) {
    corrections.delete(copy)
    copy.dispose()
  }
  source.removeEventListener('dispose', release)
  topology.delete(source)
}

function root(parent, a) {
  while (parent[a] !== a) {
    parent[a] = parent[parent[a]]
    a = parent[a]
  }
  return a
}

// Only the active index range counts. Surface Nets retains spare capacity
// and updates its attributes in place after each change of shape.
function classify(source, entry, count, start, end) {
  const p = source.attributes.position.array
  const ix = source.index?.array
  const parent = entry.labels
  parent.fill(-1, 0, count)
  let groups = 0
  for (let k = start; k + 2 < end; k += 3) {
    let a = ix ? ix[k] : k
    if (parent[a] === -1) {
      parent[a] = a
      groups++
    } else a = root(parent, a)
    for (let j = k + 1; j <= k + 2; j++) {
      const b = ix ? ix[j] : j
      if (parent[b] === -1) parent[b] = a
      else {
        const other = root(parent, b)
        if (other !== a) {
          parent[other] = a
          groups--
        }
      }
    }
  }
  // Standard Three primitives may duplicate a vertex at a normal/UV seam.
  // Production Surface Nets already supplies shared, indexed vertices.
  if (groups > 1 && (!ix || !source.attributes.tear)) {
    const points = new Map()
    for (let i = 0; i < count; i++) {
      if (parent[i] < 0) continue
      const key = p[3 * i] + '/' + p[3 * i + 1] + '/' + p[3 * i + 2]
      const prior = points.get(key)
      if (prior === undefined) points.set(key, i)
      else {
        const a = root(parent, i),
          b = root(parent, prior)
        if (a !== b) {
          parent[a] = b
          groups--
        }
      }
    }
  }
  if (groups <= 1) {
    for (let i = 0; i < count; i++) if (parent[i] >= 0) parent[i] = 0
    return groups
  }

  // Accumulate oriented volumes about a point on each shell, avoiding
  // cancellation even for submillimetre specks far from the origin.
  const shells = new Map()
  for (let k = start; k + 2 < end; k += 3) {
    const a = ix ? ix[k] : k
    const b = ix ? ix[k + 1] : k + 1
    const c = ix ? ix[k + 2] : k + 2
    const r = root(parent, a)
    let shell = shells.get(r)
    if (!shell) {
      shell = { box: new Box3(), volume: 0, id: 0 }
      shells.set(r, shell)
    }
    const x = p[3 * r],
      y = p[3 * r + 1],
      z = p[3 * r + 2]
    const ax = p[3 * a] - x,
      ay = p[3 * a + 1] - y,
      az = p[3 * a + 2] - z
    const bx = p[3 * b] - x,
      by = p[3 * b + 1] - y,
      bz = p[3 * b + 2] - z
    const cx = p[3 * c] - x,
      cy = p[3 * c + 1] - y,
      cz = p[3 * c + 2] - z
    shell.volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
  }
  const point = new Vector3()
  for (let i = 0; i < count; i++) {
    if (parent[i] < 0) continue
    const r = root(parent, i)
    parent[i] = r
    shells.get(r).box.expandByPoint(point.fromArray(p, 3 * i))
  }
  // Opposite winding within an outer shell denotes a pore. Its vertices
  // follow the smallest enclosing piece, including a detached chip.
  const list = [...shells.values()].sort((a, b) => Math.abs(b.volume) - Math.abs(a.volume))
  const exteriors = []
  for (const shell of list) {
    let host
    if (shell.volume * list[0].volume < 0) {
      for (const outer of exteriors) if (outer.box.containsBox(shell.box)) host = outer
    }
    if (host) shell.id = host.id
    else {
      shell.id = exteriors.length
      exteriors.push(shell)
    }
  }
  for (let i = 0; i < count; i++) if (parent[i] >= 0) parent[i] = shells.get(parent[i]).id
  return exteriors.length
}

function displayGeometry(source, entry) {
  const original = source.attributes.position
  if (entry.copy && entry.copy.attributes.position.count !== original.count) {
    corrections.delete(entry.copy)
    entry.copy.dispose()
    entry.copy = null
  }
  if (!entry.copy) {
    const copy = (entry.copy = new BufferGeometry())
    copy.setAttribute('position', original.clone().setUsage(DynamicDrawUsage))
    copy.boundingBox = new Box3()
    copy.boundingSphere = new Sphere()
    corrections.set(copy, entry)
  }
  const copy = entry.copy
  // Share the live shader attributes. An update of water or ice can then
  // bypass meshing entirely without invalidating the resting coordinates.
  for (const name in source.attributes)
    if (name !== 'position') copy.setAttribute(name, source.attributes[name])
  copy.index = source.index
  copy.groups = source.groups
  copy.userData = source.userData
  copy.setDrawRange(source.drawRange.start, source.drawRange.count)
  return copy
}

export function settleIslands(geometry, pose, lift = 0) {
  const position = geometry.attributes.position,
    index = geometry.index
  const count = geometry.userData.vertexCount ?? position?.count ?? 0
  const start = geometry.drawRange.start
  const end = Math.min(index?.count ?? count, start + geometry.drawRange.count)
  if (!count || end - start < 3) return { geometry, baseY: pose.p.y }
  let entry = topology.get(geometry)
  if (!entry) {
    entry = {
      labels: new Int32Array(count),
      up: new Vector3(),
      offset: new Float64Array(1),
      result: { geometry, baseY: 0 },
    }
    topology.set(geometry, entry)
    geometry.addEventListener('dispose', release)
  }
  const changed =
    entry.position !== position ||
    entry.pVersion !== position.version ||
    entry.index !== index ||
    entry.iVersion !== index?.version ||
    entry.count !== count ||
    entry.start !== start ||
    entry.end !== end
  if (changed) {
    if (entry.labels.length < count) entry.labels = new Int32Array(count)
    const n = classify(geometry, entry, count, start, end)
    if (entry.offset.length !== n) entry.offset = new Float64Array(n)
    entry.position = position
    entry.index = index
    entry.pVersion = position.version
    entry.iVersion = index?.version
    entry.count = count
    entry.start = start
    entry.end = end
    entry.result.geometry = n > 1 ? displayGeometry(geometry, entry) : geometry
  }
  // The world vertical in material coordinates is row 2 of the rotation.
  const { x, y, z, w } = pose.q
  const ux = 2 * (x * y + w * z),
    uy = 1 - 2 * (x * x + z * z),
    uz = 2 * (y * z - w * x)
  const { labels, offset, result, up } = entry
  if (!changed && up.x === ux && up.y === uy && up.z === uz && entry.lift === lift) return result
  up.set(ux, uy, uz)
  entry.lift = lift
  const p = position.array
  offset.fill(Infinity)
  for (let i = 0; i < count; i++) {
    const id = labels[i]
    if (id < 0) continue
    const h = ux * p[3 * i] + uy * p[3 * i + 1] + uz * p[3 * i + 2]
    if (h < offset[id]) offset[id] = h
  }
  result.baseY = lift - offset[0]
  offset[0] = 0
  if (offset.length < 2) return result
  for (let i = 1; i < offset.length; i++) offset[i] = -offset[i] - result.baseY
  const dst = result.geometry,
    out = dst.attributes.position
  const q = out.array,
    box = dst.boundingBox.makeEmpty()
  const point = new Vector3()
  for (let i = 0; i < count; i++) {
    const id = labels[i]
    if (id < 0) continue
    const dy = offset[id]
    q[3 * i] = p[3 * i] + ux * dy
    q[3 * i + 1] = p[3 * i + 1] + uy * dy
    q[3 * i + 2] = p[3 * i + 2] + uz * dy
    box.expandByPoint(point.fromArray(q, 3 * i))
  }
  box.getBoundingSphere(dst.boundingSphere)
  out.clearUpdateRanges()
  out.addUpdateRange(0, 3 * count)
  out.needsUpdate = true
  return result
}
