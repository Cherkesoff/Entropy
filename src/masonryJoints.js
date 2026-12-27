import { hash, sat, smooth } from './masonryBlocks.js'

// The section plane can remove either neighbour. Sample its original skin,
// never treat the inspection cut as a loss of support. Only XYZ is needed.
const scratch = {
  count: 0,
  position: new Float32Array(0),
  limit: [Infinity, Infinity, Infinity],
  vertex(x, y, z) {
    const p = this.count++ * 3
    if (p >= this.position.length) {
      const next = new Float32Array(Math.max(24576, this.position.length * 2))
      next.set(this.position)
      this.position = next
    }
    this.position[p] = x
    this.position[p + 1] = y
    this.position[p + 2] = z
  },
  quad() {},
}
export function contactBuffer() {
  scratch.count = 0
  return scratch
}

// Intersect a line along the joint normal with one triangle of the actual
// weathered brick. Coordinates are world mm. A missing contact is not a
// fictitious plane at the brick's original height.
function hit(p, a, b, c, h, u, v, x, y) {
  const ax = p[a + u],
    ay = p[a + v]
  const dx = p[b + u] - ax,
    dy = p[b + v] - ay,
    ex = p[c + u] - ax,
    ey = p[c + v] - ay
  const area = dx * ey - dy * ex
  if (Math.abs(area) < 1e-6) return NaN
  const s = ((x - ax) * ey - (y - ay) * ex) / area
  const t = (dx * (y - ay) - dy * (x - ax)) / area
  if (s < -0.00001 || t < -0.00001 || s + t > 1.00001) return NaN
  return p[a + h] + s * (p[b + h] - p[a + h]) + t * (p[c + h] - p[a + h])
}
function cell(x, h, r, n) {
  return Math.max(0, Math.min(n - 1, Math.floor(1 + (n - 2) * (0.5 + x / (h - 2 * r)))))
}
// The mesher associates each exposed cell edge with the pair of triangles
// spanning it. Use a short neighbourhood search since the displaced surface
// and body tilt can move the ray through the neighbouring projection.
function skinContact(skin, h, high, along, z) {
  const u = 1 - h,
    v = 2,
    x0 = skin.center[u],
    z0 = skin.center[2]
  const p = skin.out.position,
    index = skin.triangles
  const nu = skin.size[h],
    nv = skin.size[2],
    stride = nu + 2
  const col = clamp(Math.floor(1 + nu * 0.5 + (along - x0) * skin.spacing[h]), 1, nu)
  const row = clamp(Math.floor(1 + nv * 0.5 + (z - z0) * skin.spacing[2]), 1, nv)
  const map = skin.maps[h],
    start = skin.first
  for (let n = 0; n < 9; n++) {
    const i = col + neighbours[2 * n],
      j = row + neighbours[2 * n + 1]
    if (i < 1 || i > nu || j < 1 || j > nv) continue
    const t = map[2 * (i + j * stride) + high] - 1
    if (t < 0) continue
    const a = 3 * (start + index[t]),
      b = 3 * (start + index[t + 1])
    const c = 3 * (start + index[t + 2]),
      d = 3 * (start + index[t + 5])
    const f = hit(p, a, b, c, h, u, v, along, z)
    if (Number.isFinite(f)) return f
    const g = hit(p, a, c, d, h, u, v, along, z)
    if (Number.isFinite(g)) return g
  }
  return NaN
}
function contact(body, axis, high, along, z) {
  const f = body.faces[axis * 2 + high]
  const { first, nu, nv, bevel } = f
  const p = f.out.position
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3
  const x = axis ? z : along,
    y = axis ? along : z
  const ix = cell(x - (axis ? body.z : body.y), body.size[u], bevel, nu)
  const iy = cell(y - (axis ? body.x : body.z), body.size[v], bevel, nv)
  // Chips and tilt may move the point into the next grid square.
  for (let n = 0; n < 9; n++) {
    const i = ix + neighbours[2 * n],
      j = iy + neighbours[2 * n + 1]
    if (i < 0 || i >= nu || j < 0 || j >= nv) continue
    const a = 3 * (first + j * (nu + 1) + i),
      b = a + 3,
      c = b + 3 * (nu + 1),
      d = c - 3
    const value = hit(p, a, b, c, axis, u, v, x, y)
    if (Number.isFinite(value)) return value
    const other = hit(p, a, c, d, axis, u, v, x, y)
    if (Number.isFinite(other)) return other
  }
  return NaN
}
const neighbours = [0, 0, 1, 0, -1, 0, 0, 1, 0, -1, -1, -1, 1, -1, -1, 1, 1, 1]
const nxBed = 13,
  nxHead = 7,
  nz = 9
const capacity = (Math.max(nxBed, nxHead) + 1) * (nz + 1)
const slots = new Int32Array(capacity)
const visible = new Uint8Array(capacity)
const fillet = new Int32Array(capacity)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const live = (b) => (b?.skin || b?.faces) && !b.part && !b.missing && b.e.loss < 0.998
const low = (b, i) => b.skin?.min[i] ?? (i === 0 ? b.x : i === 1 ? b.y : b.z) - 0.5 * b.size[i]
const high = (b, i) => b.skin?.max[i] ?? (i === 0 ? b.x : i === 1 ? b.y : b.z) + 0.5 * b.size[i]

// A short mortar run bounded by the faces of one pair of bricks.
// The face opposite gravity is allowed to break away from the top unit;
// any remaining material sits on the bearing unit underneath.
function run(out, body, lower, upper, left, right, joinLeft, joinRight, limit, mode, seed, retained) {
  if (!live(lower) || !live(upper) || retained < 0.002) return
  const { e, i: id } = body
  const vertical = e.vertical
  const h = vertical ? 0 : 1,
    u = 1 - h
  const loss = vertical ? e.loss : e.localLoss
  const age = sat(e.damage),
    open = 1 - retained
  const wear = sat(0.44 * loss + 0.39 * age + 0.17 * (1 - e.adhesion) + 0.56 * open)
  const drop = e.drop || 0
  const alo = low(lower, u),
    ahi = high(lower, u)
  const blo = low(upper, u),
    bhi = high(upper, u)
  // Bedding can meet a perpendicular 10 mm joint at its midline. Do
  // not keep stretching it if its neighbouring body starts sliding.
  const bridgeLeft = joinLeft ? 5 : 0,
    bridgeRight = joinRight ? 5 : 0
  left = Math.max(left, alo - bridgeLeft, blo - bridgeLeft)
  right = Math.min(right, ahi + bridgeRight, bhi + bridgeRight)
  const cap = limit[u] - (vertical ? drop : 0)
  const end = limit[h] - (vertical ? 0 : drop)
  if (Math.min(right, cap) - left < 0.6 || loss >= 0.998) return
  const zlo = Math.max(low(lower, 2), low(upper, 2))
  const zhi = Math.min(high(lower, 2), high(upper, 2))
  const zmid = (zlo + zhi) * 0.5
  const half = Math.min((zhi - zlo) * 0.5 - 3.1, (e.sz - 7.5) * 0.5 * (1 - loss))
  if (half < 0.35 || limit[2] < zmid - 1.6 * half) return
  const nx = vertical ? nxHead : nxBed,
    stride = nx + 1
  const value = e[mode] ?? 0
  const tone = 0.36 + 0.19 * hash(body.key + 8)
  const length = right - left
  const embed = 0.26
  const breaks = Math.min(length * 0.24, wear * 11 + open * 12)
  const slope = Math.min(half * 0.56, 0.75 + wear * 9 + open * 7)
  const faceH = vertical ? e.sx : e.sy - 2 * loss
  const gapLimit = faceH + 3.7
  slots.fill(-1, 0, stride * (nz + 1))
  for (let j = 0; j <= nz; j++) {
    const alongSeed = seed + 1291 * j
    const v = j / nz
    // A continuous fresh T-junction has no end face sticking out between
    // the two headers. A newly exposed end has its own fracture profile.
    const insetA = joinLeft ? 0 : breaks * (0.31 + 0.78 * hash(alongSeed + 52))
    const insetB = joinRight ? 0 : breaks * (0.33 + 0.73 * hash(alongSeed + 929))
    const x0 = left + insetA,
      x1 = Math.min(cap, right - insetB)
    if (x1 - x0 < 0.24) continue
    for (let i = 0; i <= nx; i++) {
      const n = j * stride + i,
        key = seed + 2909 * i
      const x = x0 + (x1 - x0) * (i / nx)
      const flank = (i === 0 && !joinLeft) || (i === nx && !joinRight) ? 1 : 0
      const r0 = hash(key + 101) - 0.39 + flank * 0.46
      const r1 = hash(key + 218) - 0.39 + flank * 0.56
      const back = Math.max(zlo + 1.4, zmid - half + slope * r0)
      const front = Math.min(zhi - 1.4, zmid + half - slope * r1, limit[2])
      if (front - back < 0.45) continue
      const z = back + (front - back) * v
      // Only a surviving perpendicular head joint can fill the short
      // interval past a corner. Never extend across a missing neighbour.
      const lo = touch(lower, h, 1, x, z, alo, ahi),
        hi = touch(upper, h, 0, x, z, blo, bhi)
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi || lo > end) continue
      const gap = hi - lo
      const rough = hash(alongSeed + 2909 * i) - 0.5
      const edge = flank || j === 0 || j === nz
      const crumble = wear * (0.55 + rough) * (0.38 + open + (edge ? 0.78 : 0.12))
      const pull = smooth((gap - gapLimit + 0.8 + crumble * 3) / 3.2)
      if (vertical && pull > 0.95) continue
      const thickness = gap + (Math.min(gap, faceH) * (0.6 + 0.42 * rough) - gap) * pull
      const lowerFace = lo - embed
      const upperFace = Math.min(end, lo + Math.max(0.15, thickness - 0.95 * crumble) + embed)
      if (upperFace - lowerFace < 0.15) continue
      slots[n] = out.count
      for (let side = 0; side < 2; side++) {
        const d = side ? upperFace : lowerFace,
          sign = side ? 1 : -1
        const worldX = vertical ? d : x,
          worldY = vertical ? x : d
        const grain = 0.24 * (hash(key + 391 * j + side) - 0.5)
        out.vertex(
          worldX,
          worldY,
          z,
          vertical ? sign : grain,
          vertical ? grain : sign,
          grain * 0.67,
          worldX,
          worldY + drop,
          z,
          e.water,
          e.ice,
          age,
          value,
          1,
          tone,
          e.loss,
          0.84 + rough * 0.09,
          id,
        )
      }
    }
  }
  // Close the sides of each connected patch, including internal cavities.
  visible.fill(0, 0, stride * (nz + 1))
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const n = j * stride + i
      visible[n] = +(
        slots[n] >= 0 &&
        slots[n + 1] >= 0 &&
        slots[n + stride] >= 0 &&
        slots[n + stride + 1] >= 0
      )
    }
  fillet.fill(-1)
  // Recess the middle of the exposed lip. The two edges that follow the
  // brick faces stay in place, including the cut face of a section.
  function middle(n) {
    if (fillet[n] !== -1) return fillet[n]
    const corner = slots[n],
      p = out.position,
      k = corner * 3
    let a = (p[k] + p[k + 3]) * 0.5,
      b = (p[k + 1] + p[k + 4]) * 0.5,
      z = (p[k + 2] + p[k + 5]) * 0.5
    const row = (n / stride) | 0,
      col = n % stride
    const notch = (0.33 + 1.55 * wear) * (0.45 + hash(seed + n * 1103))
    if (!row) z += Math.min(0.25 * half, notch)
    if (row === nz && z < limit[2] - 0.01) z -= Math.min(0.25 * half, notch)
    z = Math.min(z, limit[2])
    const dx = Math.min(length * 0.08, notch) * (!col && !joinLeft ? 1 : col === nx && !joinRight ? -1 : 0)
    if (vertical) b = Math.min(cap, b + dx)
    else a = Math.min(cap, a + dx)
    const idx = out.count
    out.vertex(a, b, z, 0, 0, 1, a, b + drop, z, e.water, e.ice, age, value, 1, tone, e.loss, 0.78, id)
    fillet[n] = idx
    return idx
  }
  function edge(i, j) {
    const a = slots[i],
      b = slots[j]
    const r = middle(i),
      s = middle(j)
    out.edge(a, b, s, r, vertical, id)
    out.edge(r, s, b + 1, a + 1, vertical, id)
  }
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const n = j * stride + i
      if (!visible[n]) continue
      const a = slots[n],
        b = slots[n + 1],
        c = slots[n + stride + 1],
        d = slots[n + stride]
      out.quad(a, b, c, d, !vertical, id)
      out.quad(a + 1, b + 1, c + 1, d + 1, vertical, id)
      if (!j || !visible[n - stride]) edge(n, n + 1)
      if (!i || !visible[n - 1]) edge(n + stride, n)
      if (!visible[n + 1]) edge(n + 1, n + 1 + stride)
      if (!visible[n + stride]) edge(n + 1 + stride, n + stride)
    }
}
function touch(brick, h, high, x, z, left, right) {
  // The bedding paste fills small recesses around the original bevel.
  // Sample just inside that radius at a T junction, rather than deleting
  // a complete grid strip when its last vertex lands on a rounded corner.
  const radius = brick.skin ? 3.2 : brick.faces[h * 2 + high].bevel
  const margin = Math.min((right - left) * 0.35, radius + 0.85)
  if (brick.skin) {
    const s = brick.skin,
      lip = Math.min((s.max[2] - s.min[2]) * 0.34, radius + 0.6)
    return skinContact(
      s,
      h,
      high,
      clamp(x, left + margin, right - margin),
      clamp(z, s.min[2] + lip, s.max[2] - lip),
    )
  }
  const dz = Math.max(0.1, brick.size[2] * 0.5 - radius - 0.6)
  return contact(
    brick,
    h,
    high,
    clamp(x, left + margin, right - margin),
    clamp(z, brick.z - dz, brick.z + dz),
  )
}
export function drawMortar(out, poses, m, limit, view) {
  const heads = new Set()
  for (const e of m.elements) if (e.vertical && e.loss < 0.45) heads.add(e.owners[0])
  for (const e of m.elements) {
    if (e.kind !== 'mortar' || e.loss >= 0.998) continue
    const body = poses[e.id],
      a = poses[e.owners[0]]
    if (e.vertical) {
      const b = poses[e.owners[1]],
        height = e.sy * Math.cbrt(1 - e.loss)
      run(
        out,
        body,
        a,
        b,
        body.y - height * 0.5,
        body.y + height * 0.5,
        false,
        false,
        limit,
        view.mode,
        body.key,
        e.retainedSpan,
      )
      continue
    }
    for (const s of a.e.contacts) {
      if (!s.retainedSpan) continue
      const lower = poses[s.id]
      const x0 = Math.max(low(a, 0), low(lower, 0))
      const x1 = Math.min(high(a, 0), high(lower, 0))
      const joinA = s.mortarLo < x0 - 2 && heads.has((low(a, 0) > low(lower, 0) ? a.i : lower.i) - 1)
      const joinB = s.mortarHi > x1 + 2 && heads.has(high(a, 0) < high(lower, 0) ? a.i : lower.i)
      run(
        out,
        body,
        lower,
        a,
        s.mortarLo,
        s.mortarHi,
        joinA,
        joinB,
        limit,
        view.mode,
        body.key + Math.imul(5237, s.id),
        s.retainedSpan,
      )
    }
  }
}
