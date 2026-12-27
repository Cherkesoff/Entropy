// Mesoscopic aggregates on the 5 mm cell lattice. These labels describe
// material topology only. No interface is designated to fail at generation.
const X = 50,
  Y = 13,
  Z = 24,
  XY = X * Y,
  N = XY * Z
const MIN = 12,
  MAX = 420,
  CACHE_SIZE = 6
const cache = new Map()

function randomSource(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let v = Math.imul(state ^ (state >>> 15), state | 1)
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61)
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296
  }
}

function tessellate(random, wood) {
  const count = 226 + Math.floor(72 * random())
  // A random stretch and shear give a single positive definite metric shared
  // by all sites. Sample the resulting power diagram with subcell roughness.
  // Compress the longitudinal metric for wood. Sites then capture long
  // neighbouring fibre bundles without prescribing a separation path.
  const sx = (0.88 + 0.24 * random()) * (wood ? 0.31 : 1),
    sy = (0.88 + 0.24 * random()) * (wood ? 1.74 : 1),
    sz = 1 / (sx * sy)
  const xy = 0.26 * (random() - 0.5),
    xz = 0.26 * (random() - 0.5),
    yz = 0.26 * (random() - 0.5)
  const jitter = (0.12 + 0.24 * random()) * (wood ? 0.42 : 1)
  const px = new Float32Array(N),
    py = new Float32Array(N),
    pz = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const x = (i % X) + 0.5,
      y = (Math.floor(i / X) % Y) + 0.5,
      z = Math.floor(i / XY) + 0.5
    px[i] = sx * x + xy * y + xz * z + jitter * (random() - 0.5)
    py[i] = sy * y + yz * z + jitter * (random() - 0.5)
    pz[i] = sz * z + jitter * (random() - 0.5)
  }
  const labels = new Uint16Array(N),
    distance = new Float32Array(N).fill(Infinity)
  // Restrict each site to a conservative box around a 5-cell metric ball.
  // The triangular transform lets us bound each extent including jitter.
  const radius = 5,
    margin = radius + jitter * 0.5 + 0.001
  const reachZ = margin / sz
  const reachY = (margin + Math.abs(yz) * reachZ) / sy
  const reachX = (margin + Math.abs(xy) * reachY + Math.abs(xz) * reachZ) / sx
  const sites = [],
    weights = []
  for (let id = 0; id < count; id++) {
    let x, y, z, vx, vy, vz, near
    // Reject almost coincident nuclei, allowing natural size dispersion.
    do {
      x = random() * X
      y = random() * Y
      z = random() * Z
      vx = sx * x + xy * y + xz * z
      vy = sy * y + yz * z
      vz = sz * z
      near = false
      for (let j = 0; j < sites.length; j += 3) {
        if ((vx - sites[j]) ** 2 + (vy - sites[j + 1]) ** 2 + (vz - sites[j + 2]) ** 2 < 4) {
          near = true
          break
        }
      }
    } while (near)
    sites.push(vx, vy, vz)
    const weight = 3.2 * (random() - 0.5)
    weights.push(weight)
    const x0 = Math.max(0, Math.floor(x - reachX)),
      x1 = Math.min(X, Math.ceil(x + reachX))
    const y0 = Math.max(0, Math.floor(y - reachY)),
      y1 = Math.min(Y, Math.ceil(y + reachY))
    const z0 = Math.max(0, Math.floor(z - reachZ)),
      z1 = Math.min(Z, Math.ceil(z + reachZ))
    for (let k = z0; k < z1; k++) {
      for (let j = y0; j < y1; j++) {
        const row = k * XY + j * X
        for (let i = row + x0; i < row + x1; i++) {
          const dx = px[i] - vx,
            dy = py[i] - vy,
            dz = pz[i] - vz
          const d = dx * dx + dy * dy + dz * dz - weight
          if (d < distance[i]) {
            distance[i] = d
            labels[i] = id
          }
        }
      }
    }
  }
  // A site outside that box has power distance >= radius² - max(weight).
  // Recheck the few ambiguous cells against every site in original order.
  for (let i = 0; i < N; i++) {
    if (distance[i] < radius * radius - 1.601) continue
    distance[i] = Infinity
    for (let id = 0; id < count; id++) {
      const dx = px[i] - sites[3 * id],
        dy = py[i] - sites[3 * id + 1],
        dz = pz[i] - sites[3 * id + 2]
      const d = dx * dx + dy * dy + dz * dz - weights[id]
      if (d < distance[i]) {
        distance[i] = d
        labels[i] = id
      }
    }
  }
  return labels
}

// Rounding an oblique boundary onto a voxel grid may leave a disconnected
// tip. Keep connected regions of at least MIN cells, then let all retained
// grains expand simultaneously by faces into the unassigned cells.
function connected(labels) {
  const pattern = new Uint16Array(N),
    seen = new Uint8Array(N),
    queue = new Uint16Array(N)
  let tail = 0,
    count = 0
  function visit(i, from, grow) {
    if (grow) {
      if (pattern[i]) return
      pattern[i] = pattern[from]
    } else {
      if (seen[i] || labels[i] !== labels[from]) return
      seen[i] = 1
    }
    queue[tail++] = i
  }
  function traverse(start, grow) {
    for (let j = start; j < tail; j++) {
      const i = queue[j],
        x = i % X,
        y = Math.floor(i / X) % Y
      if (x > 0) visit(i - 1, i, grow)
      if (x < X - 1) visit(i + 1, i, grow)
      if (y > 0) visit(i - X, i, grow)
      if (y < Y - 1) visit(i + X, i, grow)
      if (i >= XY) visit(i - XY, i, grow)
      if (i < N - XY) visit(i + XY, i, grow)
    }
  }
  for (let i = 0; i < N; i++) {
    if (seen[i]) continue
    const start = tail
    queue[tail++] = i
    seen[i] = 1
    traverse(start, false)
    if (tail - start < MIN) tail = start
    else {
      count++
      for (let j = start; j < tail; j++) pattern[queue[j]] = count
    }
  }
  if (count < 180 || count > 320) return null
  if (tail < N) traverse(0, true)
  const sizes = new Uint16Array(count)
  for (let i = 0; i < N; i++) {
    const id = --pattern[i]
    if (++sizes[id] > MAX) return null
  }
  return { pattern, sizes }
}

function topology({ pattern, sizes }) {
  const centers = Array.from(sizes, () => [0, 0, 0])
  const edges = [],
    byPair = new Map()
  function face(i, j, axis) {
    const from = pattern[i],
      to = pattern[j]
    if (from === to) return
    const a = Math.min(from, to),
      b = Math.max(from, to)
    const key = a * sizes.length + b
    let edge = byPair.get(key)
    if (!edge) {
      edge = { a, b, faces: [] }
      byPair.set(key, edge)
      edges.push(edge)
    }
    edge.faces.push(3 * i + axis)
  }
  for (let i = 0; i < N; i++) {
    const x = i % X,
      y = Math.floor(i / X) % Y,
      z = Math.floor(i / XY)
    const c = centers[pattern[i]]
    c[0] += 5 * x - 122.5
    c[1] += 5 * y + 2.5
    c[2] += 5 * z - 57.5
    if (x < X - 1) face(i, i + 1, 0)
    if (y < Y - 1) face(i, i + X, 1)
    if (z < Z - 1) face(i, i + XY, 2)
  }
  for (let id = 0; id < centers.length; id++)
    for (let axis = 0; axis < 3; axis++) centers[id][axis] /= sizes[id]
  return { pattern, centers, sizes, edges }
}

// Shared, read-only geometry. Bond strengths and damage belong to each run.
export function grainStructure(seed = 0, material = 'brick') {
  const wood = material === 'birch'
  const cast = material === 'concrete'
  const key = cast ? 'concrete-' + seed : wood ? 'birch-' + seed : seed >>> 0
  let result = cache.get(key)
  if (result) cache.delete(key)
  else {
    const random = randomSource(cast ? seed ^ 0x53c94e8 : wood ? seed ^ 0x73c2a : seed)
    let regions
    // Reject a rare outlier size by drawing another deterministic realization.
    do regions = connected(tessellate(random, wood))
    while (!regions)
    result = topology(regions)
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value)
  }
  cache.set(key, result)
  return result
}
