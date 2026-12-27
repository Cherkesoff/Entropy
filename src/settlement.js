import { cellBoxes, bearingHeights } from './erosionShape.js'
import { brickPose } from './masonryMotion.js'
import { groundHeight } from './masonryGround.js'
import { Vector3, Quaternion } from 'three'

// Before another dynamic solve, weathering only moves an object vertically
// relative to its original material. A measured support is not necessarily
// the only one. Trace a vertical clearance stencil through surviving cells
// to detect second contacts with neighbouring objects and the bed.
const step = 8

function outline(e, p, initial) {
  const [x, y, z, w] = p.q
  const xx = 1 - 2 * (y * y + z * z),
    xy = 2 * (x * y - z * w),
    xz = 2 * (x * z + y * w)
  const yx = 2 * (x * y + z * w),
    yy = 1 - 2 * (x * x + z * z),
    yz = 2 * (y * z - x * w)
  const zx = 2 * (x * z - y * w),
    zy = 2 * (y * z + x * w),
    zz = 1 - 2 * (x * x + y * y)
  const [u, v, r] = initial.offset
  const ox = initial.x - xx * u - xy * v - xz * r
  const oy = initial.y - yx * u - yy * v - yz * r
  const oz = initial.z - zx * u - zy * v - zz * r
  const ref = oy + yx * p.offset[0] + yy * p.offset[1] + yz * p.offset[2]
  const drop = Math.max(0, ref - p.y)
  const cells = cellBoxes(e),
    solid = e.erosion.solid
  const count = p.cells?.length ?? solid.length
  const buf = new Float32Array(count * 6)
  let left = Infinity,
    right = -Infinity,
    near = Infinity,
    far = -Infinity,
    bottom = Infinity,
    cap = -Infinity,
    k = 0
  for (let n = 0; n < count; n++) {
    const i = p.cells ? p.cells[n] : n
    if (solid[i] < 0.055) continue
    const a = 6 * i
    const dx = cells[a],
      dy = cells[a + 1],
      dz = cells[a + 2]
    const hx = cells[a + 3],
      hy = cells[a + 4],
      hz = cells[a + 5]
    const cx = ox + xx * dx + xy * dy + xz * dz,
      cy = oy + yx * dx + yy * dy + yz * dz,
      cz = oz + zx * dx + zy * dy + zz * dz
    const rx = Math.abs(xx) * hx + Math.abs(xy) * hy + Math.abs(xz) * hz
    const ry = Math.abs(yx) * hx + Math.abs(yy) * hy + Math.abs(yz) * hz
    const rz = Math.abs(zx) * hx + Math.abs(zy) * hy + Math.abs(zz) * hz
    // A shared vertical edge has no bearing area; do not weld a stone
    // sliding along its neighbour to that neighbour's top surface.
    left = Math.min(left, (buf[k++] = Math.ceil((cx - rx + 0.001) / step)))
    right = Math.max(right, (buf[k++] = Math.floor((cx + rx - 0.001) / step)))
    near = Math.min(near, (buf[k++] = Math.ceil((cz - rz + 0.001) / step)))
    far = Math.max(far, (buf[k++] = Math.floor((cz + rz - 0.001) / step)))
    bottom = Math.min(bottom, (buf[k++] = cy - ry))
    cap = Math.max(cap, (buf[k++] = cy + ry))
  }
  if (!k || left > right || near > far) return null
  const nx = right - left + 1,
    nz = far - near + 1
  const lo = new Float32Array(nx * nz).fill(Infinity)
  const hi = new Float32Array(nx * nz).fill(-Infinity)
  for (let i = 0; i < k; i += 6) {
    for (let b = buf[i + 2]; b <= buf[i + 3]; b++) {
      const origin = nx * (b - near) - left
      for (let j = origin + buf[i]; j <= origin + buf[i + 1]; j++) {
        lo[j] = Math.min(lo[j], buf[i + 4])
        hi[j] = Math.max(hi[j], buf[i + 5])
      }
    }
  }
  return { p, ref, drop, bottom, cap, lo, hi, left, right, near, far, nx }
}

function supportedDrop(a, b, d) {
  if (b.cap <= a.bottom - d || b.bottom >= a.cap) return d
  const x0 = Math.max(a.left, b.left),
    x1 = Math.min(a.right, b.right)
  const z0 = Math.max(a.near, b.near),
    z1 = Math.min(a.far, b.far)
  if (x0 > x1 || z0 > z1) return d
  for (let z = z0; z <= z1; z++) {
    const row = (z - a.near) * a.nx - a.left,
      rowB = (z - b.near) * b.nx - b.left
    for (let x = x0; x <= x1; x++) {
      const gap = a.lo[row + x] - b.hi[rowB + x]
      if (gap >= d - b.drop) continue
      // Adjacent cell boxes overlap slightly where a skin is tilted.
      // Do not carry two side-by-side, interleaved bodies as a stack.
      if (gap < 0 && (gap < -step || b.lo[rowB + x] >= a.lo[row + x] || b.hi[rowB + x] >= a.hi[row + x]))
        continue
      d = b.drop + Math.max(0, gap)
      if (!d) return 0
    }
  }
  return d
}

// Between solves a partially weathered cell can retreat along a different
// axis as its neighbours disappear. Its volume falls but a local bearing
// face can advance. Probe both materials in the other piece's coordinates,
// restricting the correction to the measured support, never to loose soil.
function indentation(from, into, m, sign) {
  const src = m.elements[from.index],
    dst = m.elements[into.index]
  const points = cellBoxes(src),
    boxes = cellBoxes(dst)
  const { nx, ny, nz, solid } = dst.erosion
  const owned = into.cells ? new Uint8Array(solid.length) : null
  if (owned) for (const i of into.cells) owned[i] = 1
  const inv = new Quaternion().fromArray(into.q).invert()
  const rotation = inv.clone().multiply(new Quaternion().fromArray(from.q))
  const offset = new Vector3(from.x - into.x, from.y - into.y, from.z - into.z).applyQuaternion(inv)
  offset.add(new Vector3().fromArray(into.offset))
  const axis = new Vector3(0, sign, 0).applyQuaternion(inv)
  const p = new Vector3()
  const material = new Vector3().fromArray(from.offset)
  const n = from.cells?.length ?? src.erosion.solid.length
  let correction = 0
  for (let k = 0; k < n; k++) {
    const i = from.cells ? from.cells[k] : k
    if (src.erosion.solid[i] < 0.055) continue
    p.fromArray(points, 6 * i)
      .sub(material)
      .applyQuaternion(rotation)
      .add(offset)
    const x = Math.floor((p.x / dst.sx + 0.5) * nx),
      y = Math.floor((p.y / dst.sy + 0.5) * ny),
      z = Math.floor((p.z / dst.sz + 0.5) * nz)
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue
    const j = x + nx * (y + ny * z)
    if (solid[j] < 0.055 || (owned && !owned[j])) continue
    const a = 6 * j
    let exit = Infinity
    for (let d = 0; d < 3; d++) {
      const delta = p.getComponent(d) - boxes[a + d],
        r = boxes[a + d + 3],
        v = axis.getComponent(d)
      if (Math.abs(delta) >= r) {
        exit = 0
        break
      }
      if (Math.abs(v) > 1e-8) exit = Math.min(exit, (r - Math.sign(v) * delta) / Math.abs(v))
    }
    correction = Math.max(correction, exit)
  }
  return correction
}

function fitBearing(parts, m, fixed) {
  const map = new Map(parts.map((p) => [p.index * 65536 + p.part, p]))
  for (const a of parts.slice().sort((x, y) => x.y - y.y)) {
    // Both ends can bear on the course below. A bonded secondary
    // support may move with the ground independently.
    if (!a.base) continue
    const keys = new Set([a.base.key])
    for (const r of a.base.footprint?.reactions ?? []) keys.add(r.key)
    let h = 0
    for (const key of keys) {
      const b = map.get(key) ?? fixed.get(key)
      if (!b || a.y <= b.y || a.y + a.vertical[0] >= b.y + b.vertical[1]) continue
      h = Math.max(h, indentation(a, b, m, 1), indentation(b, a, m, -1))
    }
    if (h > 0) a.y += h
  }
}

export function restrictSettlement(parts, m, raw) {
  if (!parts.some((p) => p.vertical && Math.abs(p.y - raw.get(p.index * 65536 + p.part).y) > 1e-6)) return
  const pieces = [],
    moved = new Set()
  for (const p of parts) {
    if (!p.vertical) continue
    moved.add(p.index)
    const s = outline(m.elements[p.index], p, raw.get(p.index * 65536 + p.part))
    if (s) pieces.push(s)
  }
  const detached = pieces.slice()
  const fixed = new Map()
  for (let i = 0; i < m.brickCount; i++) {
    const e = m.elements[i]
    if (moved.has(i) || e.fall > 0 || m.released?.[i] || e.loss >= 0.998) continue
    const p = brickPose(e, i, m.seed, true)
    // A fractured lower unit can still carry a course. The bond model
    // has removed it from the joint, but it has not necessarily fallen
    // clear. Sweep the bonded brick down from its original elevation.
    if (e.drop > 0 && e.contacts?.some((c) => moved.has(c.id))) {
      const start = { ...p, y: p.y + e.drop }
      const sweep = outline(e, p, start)
      if (sweep) {
        let travel = e.drop
        for (const b of detached) {
          if (!e.contacts.some((c) => c.id === b.p.index)) continue
          travel = supportedDrop(sweep, b, travel)
        }
        if (travel < e.drop) {
          p.y = start.y - travel
          ;(m.anchors ??= [])[i] = p
        }
      }
    }
    const s = outline(e, p, p)
    if (s) {
      fixed.set(i * 65536, { ...p, index: i, vertical: bearingHeights(e, null, p.q, p.offset) })
      s.drop = 0
      pieces.push(s)
    }
  }
  pieces.sort((a, b) => a.ref - b.ref)
  for (let i = 0; i < pieces.length; i++) {
    const a = pieces[i]
    if (a.drop < 1e-6) continue
    let d = a.drop
    // A tall tilted neighbour can bear a smaller piece on its side even
    // when the neighbour's own centre lies above the descending piece.
    for (const b of pieces) {
      if (b !== a && b.drop < d) d = supportedDrop(a, b, d)
      if (!d) break
    }
    if (d > 0 && m.ground && a.bottom - d < m.ground.amplitude) {
      for (let z = a.near; z <= a.far && d > 0; z++) {
        const row = (z - a.near) * a.nx - a.left
        for (let x = a.left; x <= a.right; x++) {
          const low = a.lo[row + x]
          if (low - d >= m.ground.amplitude) continue
          d = Math.min(d, Math.max(0, low - groundHeight(m.ground, x * step, z * step)))
        }
      }
    }
    if (d < a.drop) {
      a.p.y = a.ref - d
      a.drop = d
    }
  }
  fitBearing(
    parts.filter((p) => p.vertical),
    m,
    fixed,
  )
}
