// Residual unilateral constraints after a dynamics step. Solve in position
// space only. Never feed numerical separation back into impact velocities,
// bond work or restitution.
const zero = { x: 0, y: 0, z: 0 }
const margin = 0.00026
// The last correction against the ceiling can violate the floor again
// if a rotating piece no longer fits. Keep the largest safe fraction of
// the rigid step instead of alternating between two penetrations.
function sweep(a) {
  const b = a.before
  const p = a.rb.translation(),
    q = a.rb.rotation()
  const sign = q.x * b.q.x + q.y * b.q.y + q.z * b.q.z + q.w * b.q.w < 0 ? -1 : 1
  return function trial(t) {
    const u = 1 - t
    const x = b.q.x * u + q.x * t * sign,
      y = b.q.y * u + q.y * t * sign,
      z = b.q.z * u + q.z * t * sign,
      w = b.q.w * u + q.w * t * sign
    const scale = 1 / Math.hypot(x, y, z, w)
    a.rb.setRotation({ x: x * scale, y: y * scale, z: z * scale, w: w * scale }, false)
    a.rb.setTranslation({ x: b.p.x * u + p.x * t, y: b.p.y * u + p.y * t, z: b.p.z * u + p.z * t }, false)
  }
}
function confine(world, a, other = null) {
  if (!a.before?.q || (other && !other.before?.q)) return
  const first = sweep(a),
    second = other && sweep(other)
  const colliders = other ? [...a.cols, ...other.cols] : a.cols
  function trial(t) {
    first(t)
    if (second) second(t)
    world.propagateModifiedBodyPositionsToColliders()
  }
  function depth() {
    let max = 0
    for (const c of colliders)
      world.contactPairsWith(c, (o) => {
        const hit = c.contactCollider(o, 0)
        if (hit) max = Math.max(max, -hit.distance)
      })
    return max
  }
  const end = depth()
  if (end < 0.0015) return
  trial(0)
  const start = depth()
  if (start >= end) {
    trial(1)
    return
  }
  let l = 0,
    h = 1
  const tolerance = Math.max(0.0008, start)
  for (let i = 0; i < 5; i++) {
    const mid = (l + h) * 0.5
    trial(mid)
    if (depth() <= tolerance) l = mid
    else h = mid
  }
  trial(l)
}
export function projection(world, ledger, loose, arrest, floorLimit) {
  const edges = [],
    awake = []
  let count = 0
  function pair(col, other, a) {
    const b = ledger.get(other.handle)
    if (!b || b === a || b.meta.type !== 'brick' || (b.adjust && b.idx < a.idx)) return
    const contact = col.contactCollider(other, 0.0015)
    if (!contact || !Number.isFinite(contact.distance)) return
    const normal = contact.normal1
    if (contact.distance < -margin) arrest(a, b, contact)
    const e = (edges[count++] ??= {})
    e.a = a.adjust
    e.body = a
    e.fixed = !b.adjust
    e.b = b.adjust ?? zero
    e.nx = normal.x
    e.ny = normal.y
    e.nz = normal.z
    e.error = -contact.distance - margin
    e.part = b.adjust ? b.meta.mass / (a.meta.mass + b.meta.mass) : 1
  }
  return function project() {
    awake.length = 0
    count = 0
    for (const a of loose) {
      a.adjust = null
      if (a.meta.type !== 'brick' || a.rb.isSleeping()) continue
      const d = (a.correction ??= { x: 0, y: 0, z: 0 })
      d.x = d.y = d.z = 0
      d.body = a
      d.minimum = undefined
      a.idx = awake.length
      a.adjust = d
      awake.push(a)
    }
    for (const a of awake) {
      for (const col of a.cols) {
        world.contactPairsWith(col, (other) => pair(col, other, a))
      }
    }
    if (!count) return
    let changed = false
    for (let k = 0; k < 6; k++) {
      let moved = false
      for (let j = 0; j < count; j++) {
        const { a, b, nx, ny, nz, error, part } = edges[k & 1 ? count - 1 - j : j]
        const d = error - (b.x - a.x) * nx - (b.y - a.y) * ny - (b.z - a.z) * nz
        if (d <= 0.00004) continue
        const share = part * d
        a.x -= nx * share
        a.y -= ny * share
        a.z -= nz * share
        if (part < 1) {
          b.x += nx * (d - share)
          b.y += ny * (d - share)
          b.z += nz * (d - share)
          // A light sliver cannot yield downward through the hard floor.
          // Transfer that blocked part of the vertical separation to its
          // neighbour before the final floor solve would undo the contact.
          if (floorLimit && Math.abs(ny) > 0.5) {
            const lower = ny > 0 ? a : b
            const upper = ny > 0 ? b : a
            if (lower.y < 0) {
              const min = (lower.minimum ??= floorLimit(lower.body))
              if (lower.y < min) {
                upper.y += min - lower.y
                lower.y = min
              }
            }
          }
        }
        moved = true
      }
      if (!moved) break
      changed = true
    }
    if (!changed) return
    for (const a of awake) {
      const d = a.adjust
      const size = d.x * d.x + d.y * d.y + d.z * d.z
      if (size < 1e-10) continue
      // Resolve an initial overlap gradually rather than moving a light
      // fragment across a whole brick in a single substep.
      const k = Math.min(1, 0.004 / Math.sqrt(size))
      d.x *= k
      d.y *= k
      d.z *= k
      const q = a.rb.translation()
      q.x += d.x
      q.y += d.y
      q.z += d.z
      a.rb.setTranslation(q, false)
    }
    world.propagateModifiedBodyPositionsToColliders()
    for (let i = 0; i < count; i++) {
      const { body, a, b, nx, ny, nz, error, fixed } = edges[i]
      const gap = error - (b.x - a.x) * nx - (b.y - a.y) * ny - (b.z - a.z) * nz
      if (gap < 0.0015) continue
      // When both bodies move, the finite correction budget can leave
      // an unresolved closing step. Backtrack the pair in lockstep.
      if (!fixed) {
        if (gap > 0.003) confine(world, body, b.body)
        continue
      }
      // Only a second opposing stationary face can wedge the moving
      // body. Let single contacts and free collisions resolve normally.
      for (let j = 0; j < count; j++) {
        const other = edges[j]
        if (other.body === body && other.fixed && nx * other.nx + ny * other.ny + nz * other.nz < -0.7) {
          confine(world, body)
          break
        }
      }
    }
  }
}
