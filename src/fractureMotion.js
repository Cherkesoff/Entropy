import { Vector3, Quaternion } from 'three'
import { fractureEvents, fractureMap, supportLoss } from './fractureEvents.js'
import { createBed } from './depositBed.js'
import { sedimentState } from './sediment.js'
import { massInventory } from './materialLayer.js'

// Coordinates are millimetres. Keys are local to the original sample, so a
// fragment can split again without losing its water, pore or fracture fields.
const V = Vector3,
  Q = Quaternion,
  up = new V(0, 1, 0)
const G = 9810,
  HZ = 240,
  STEPS = 144,
  dt = 1 / HZ
const N = 50 * 13 * 24,
  R = 2.45
const x = new Float32Array(N),
  y = new Float32Array(N),
  z = new Float32Array(N)
const intact = new Uint16Array(N)
for (let i = 0; i < N; i++) {
  x[i] = 5 * (i % 50) - 122.5
  y[i] = 5 * (((i / 50) | 0) % 13) + 2.5
  z[i] = 5 * ((i / 650) | 0) - 57.5
}

const pose = () => ({ q: new Q(), p: new V() })
function copy(a) {
  return { q: a.q.clone(), p: a.p.clone(), seat: a.seat ?? 0 }
}
function interpolate(track, s) {
  const at = Math.min(STEPS, Math.max(0, s * STEPS))
  const i = Math.floor(at),
    out = copy(track[i])
  if (i < STEPS) {
    out.p.lerp(track[i + 1].p, at - i)
    out.q.slerp(track[i + 1].q, at - i)
  }
  return out
}

// A cut through the display never changes support. Measure the floor against
// the entire surviving cell cloud before clipping it for the renderer.
function restOnSoil(poses, frame, ids) {
  const floor = poses.map((a) => a && new V(0, 1, 0).applyQuaternion(a.q.clone().invert()))
  const bottom = new Float32Array(poses.length).fill(1e6)
  const lost = frame.fields.loss
  for (let i = 0; i < N; i++) {
    if (lost[i] >= 0.5) continue
    const j = ids[i],
      n = floor[j]
    if (!n) continue
    const h = x[i] * n.x + y[i] * n.y + z[i] * n.z - R
    if (h < bottom[j]) bottom[j] = h
  }
  poses.forEach((a, i) => {
    if (a && bottom[i] < 1e5) a.p.y = (a.seat ?? 0) - bottom[i]
  })
}

// Support points of the eroded convex hull, sampled in a fixed set of
// directions. Projected inertia uses all surviving cells, not the hull box.
const directions = []
for (let u = -2; u <= 2; u++)
  for (let v = -2; v <= 2; v++)
    for (let w = -2; w <= 2; w++) {
      if (Math.max(Math.abs(u), Math.abs(v), Math.abs(w)) === 2) directions.push(new V(u, v, w))
    }
function fragment(frame, ids, id, start, subset = null) {
  const pos = new V(),
    which = []
  for (let j = 0; j < (subset ? subset.length : N); j++) {
    const i = subset ? subset[j] : j
    if (ids[i] === id && frame.fields.loss[i] < 0.5) {
      pos.x += x[i]
      pos.y += y[i]
      pos.z += z[i]
      which.push(i)
    }
  }
  if (!which.length) return null
  pos.multiplyScalar(1 / which.length)
  const extremes = new Set()
  for (const n of directions) {
    let best = -Infinity,
      selected = -1
    for (let j = 0; j < which.length; j++) {
      const i = which[j],
        d = x[i] * n.x + y[i] * n.y + z[i] * n.z
      if (d > best) {
        best = d
        selected = i
      }
    }
    extremes.add(selected)
  }
  let squared = 0
  for (const i of which) squared += (x[i] - pos.x) ** 2 + (y[i] - pos.y) ** 2 + (z[i] - pos.z) ** 2
  // Inverse mean principal inertia per unit mass, with a cell's own inertia.
  const invI = 1 / ((2 * squared) / (3 * which.length) + 25 / 6)
  const center = pos.clone().applyQuaternion(start.q).add(start.p)
  return {
    id,
    which,
    mass: which.length,
    local: pos,
    center,
    releaseY: center.y,
    q: start.q.clone(),
    v: new V(),
    omega: new V(),
    invI,
    points: Array.from(extremes, (i) => new V(x[i], y[i], z[i]).sub(pos)),
    track: [copy(start)],
  }
}
function record(b) {
  b.track.push({ q: b.q.clone(), p: b.local.clone().applyQuaternion(b.q).negate().add(b.center) })
}
const contact = new V(),
  dir = new V(),
  tangent = new V(),
  arm = new V(),
  relative = new V()
function impulse(b, d, J) {
  b.v.addScaledVector(d, J)
  b.omega.addScaledVector(arm.crossVectors(contact, d), J * b.invI)
}
// The line of gravity must intersect the support polygon. Project the live
// floor cells around the centre of mass: a gap greater than a half-turn
// means all supports lie on one side and gravity can tip the fragment.
function supported(b, skin = 0.1, seat = 0, bed = null) {
  const angles = []
  const world = new V()
  const height = up.clone().applyQuaternion(b.q.clone().invert())
  const limit = R + skin + seat - b.center.y + height.dot(b.local)
  for (const i of b.which) {
    const gap = x[i] * height.x + y[i] * height.y + z[i] * height.z - limit
    if (gap > 0 && !bed) continue
    world.set(x[i], y[i], z[i]).sub(b.local).applyQuaternion(b.q)
    if (gap > 0 && (world.y > R || gap + seat > bed.support(b.center.x + world.x, b.center.z + world.z)))
      continue
    if (world.x ** 2 + world.z ** 2 < 1) return true
    angles.push(Math.atan2(world.z, world.x))
  }
  if (angles.length < 2) return false
  angles.sort((a, b) => a - b)
  for (let i = 1; i < angles.length; i++) if (angles[i] - angles[i - 1] > Math.PI + 1e-8) return false
  return angles[0] + Math.PI <= angles.at(-1) + 1e-8
}

function resolve(b, normal, offset, mu, bounce) {
  dir.copy(normal).applyQuaternion(b.q.clone().invert())
  let d = Infinity
  for (const point of b.points) d = Math.min(d, point.dot(dir))
  const gap = b.center.dot(normal) - offset + d - R
  if (gap > 0.01) return false
  if (gap < 0) b.center.addScaledVector(normal, -gap)
  // Resolve the contact patch, not a single arbitrary corner of a flat base.
  for (const point of b.points) {
    if (point.dot(dir) > d + 0.15) continue
    contact.copy(point).applyQuaternion(b.q).addScaledVector(normal, -R)
    relative.crossVectors(b.omega, contact).add(b.v)
    const vn = relative.dot(normal)
    if (vn >= 0) continue
    const J =
      (-vn * (vn < -120 ? 1 + bounce : 1)) / (1 + b.invI * arm.crossVectors(contact, normal).lengthSq())
    impulse(b, normal, J)
    tangent.copy(relative).addScaledVector(normal, -vn)
    const speed = tangent.length()
    if (speed > 1e-4) {
      tangent.divideScalar(speed)
      impulse(
        b,
        tangent,
        -Math.min(mu * J, speed / (1 + b.invI * arm.crossVectors(contact, tangent).lengthSq())),
      )
    }
  }
  return true
}
const friction = { grass: 0.54, soil: 0.49, stone: 0.35, sand: 0.62 }
function stationary(b) {
  b.fixed = true
  const rest = b.track[0]
  b.track = Array(STEPS + 1).fill(rest)
}
// A tangent plane across the whole specimen can launch a shard from a
// distant peak. Use the actual deepest contact and a local Coulomb impulse.
const foot = new V(),
  normalAtFoot = new V()
function terrainContact(b, bed, mu, bounce) {
  let gap = Infinity,
    x = 0,
    z = 0
  for (const point of b.points) {
    foot.copy(point).applyQuaternion(b.q)
    const u = b.center.x + foot.x,
      v = b.center.z + foot.z
    const d = b.center.y + foot.y - R - bed.support(u, v)
    if (d < gap) {
      gap = d
      x = u
      z = v
      contact.copy(foot)
    }
  }
  if (gap > 0.02) return false
  // Loose grains beside a partially buried face yield. A contact projection
  // cannot supply potential energy to a fragment released from rest.
  if (gap < 0) b.center.y = Math.min(b.releaseY, b.center.y - gap)
  const n = normalAtFoot.set(
    bed.support(x - 5, z) - bed.support(x + 5, z),
    10,
    bed.support(x, z - 5) - bed.support(x, z + 5),
  )
  n.x = Math.max(-7, Math.min(7, n.x))
  n.z = Math.max(-7, Math.min(7, n.z))
  n.normalize()
  contact.y -= R
  relative.crossVectors(b.omega, contact).add(b.v)
  const vn = relative.dot(n)
  if (vn < 0) {
    const J = (-vn * (vn < -120 ? 1 + bounce : 1)) / (1 + b.invI * arm.crossVectors(contact, n).lengthSq())
    impulse(b, n, J)
    tangent.copy(relative).addScaledVector(n, -vn)
    const speed = tangent.length()
    if (speed > 1e-4) {
      tangent.divideScalar(speed)
      impulse(
        b,
        tangent,
        -Math.min(mu * J, speed / (1 + b.invI * arm.crossVectors(contact, tangent).lengthSq())),
      )
    }
  }
  return true
}
function integrate(b, plane, ground, bed) {
  const spin = new Q(),
    axis = new V()
  const mu = friction[ground] ?? 0.5
  const e = ground === 'stone' ? 0.12 : 0.04
  let rested = 0
  for (let i = 0; i < STEPS; i++) {
    b.v.y -= G * dt
    b.center.addScaledVector(b.v, dt)
    const speed = b.omega.length()
    if (speed > 0.0001)
      b.q.premultiply(spin.setFromAxisAngle(axis.copy(b.omega).normalize(), speed * dt)).normalize()
    let floor = false
    for (let j = 0; j < 5; j++) {
      if (plane && b.center.y > plane.edge) resolve(b, plane.n, plane.d, 0.23, 0)
      floor = (bed ? terrainContact(b, bed, mu, e) : resolve(b, up, 0, mu, e)) || floor
    }
    // Sampled contact directions can miss a long fibre at an oblique
    // angle. Test the hard datum against every surviving cell.
    {
      // If the trial rotation itself would have to jack the body up off
      // the hard floor, retain the last admissible orientation.
      dir.copy(up).applyQuaternion(b.q.clone().invert())
      let minimum = -Infinity
      const base = R + b.local.dot(dir)
      for (const j of b.which)
        minimum = Math.max(minimum, base - (x[j] * dir.x + y[j] * dir.y + z[j] * dir.z))
      if (minimum > b.releaseY + 1e-5) {
        while (b.track.length <= STEPS) b.track.push(copy(b.track.at(-1)))
        break
      }
      if (b.center.y < minimum) {
        b.v.y = Math.max(0, b.v.y)
        floor = true
      }
      b.center.y = Math.max(minimum, Math.min(b.releaseY, b.center.y))
    }
    b.omega.multiplyScalar(floor ? 0.78 : 0.994)
    if (floor) {
      plane = null
      // Dissipation in the bedding. Sleep after low translational and rolling
      // energies persist, so gravity cannot re-excite a resting contact.
      const speed2 = b.v.lengthSq() + b.omega.lengthSq() / b.invI
      if (speed2 < 100 ** 2) {
        b.v.multiplyScalar(0.65)
        b.omega.multiplyScalar(0.68)
        rested++
      } else rested = 0
    } else rested = 0
    record(b)
    if (rested >= 6 && (supported(b, 1.5) || rested >= 24)) {
      while (b.track.length <= STEPS) b.track.push(copy(b.track.at(-1)))
      break
    }
  }
}
// A projected convex support envelope stops sliding pieces pushing through
// previously separated neighbours. Oblique axes distinguish corner spalls.
// Correct parallel to the bed: gravity already accounts for the vertical axis.
const axes = []
for (let i = 0; i < 16; i++) {
  const t = (i * Math.PI) / 16
  for (const slope of i % 2 ? [0] : [-0.8, 0, 0.8]) axes.push(new V(Math.cos(t), slope, Math.sin(t)))
}
const advance = 6
function envelopes(b, at) {
  const t = b.track[at],
    min = b.lo,
    max = b.hi,
    c = b.world
  c.copy(b.local).applyQuaternion(t.q).add(t.p)
  const inv = t.q.clone().invert()
  for (let i = 0; i < axes.length; i++) {
    const axis = axes[i]
    dir.copy(axis).applyQuaternion(inv)
    let smallest = Infinity,
      largest = -Infinity
    for (let j = 0; j < b.points.length; j++) {
      const d = b.points[j].dot(dir)
      if (d < smallest) smallest = d
      if (d > largest) largest = d
    }
    const origin = c.dot(axis),
      pad = R * axis.length()
    min[i] = origin + smallest - pad
    max[i] = origin + largest + pad
  }
}
// A zig-zag fracture can leave two perfectly complementary pieces whose
// convex hulls overlap. Don't push those hulls apart by their full depth.
// Check surviving cell centres in the neighbour's own material frame.
function penetrates(a, b, tick, ids, loss) {
  const src = a.track[tick],
    dst = b.track[tick]
  const inv = dst.q.clone().invert()
  const q = inv.clone().multiply(src.q)
  const shift = src.p.clone().add(a.shift).sub(dst.p).sub(b.shift).applyQuaternion(inv)
  for (let k = 0; k < a.which.length; k++) {
    const i = a.which[k]
    dir.set(x[i], y[i], z[i]).applyQuaternion(q).add(shift)
    if (dir.x < -125 || dir.x >= 125 || dir.y < 0 || dir.y >= 65 || dir.z < -60 || dir.z >= 60) continue
    const j = Math.floor(dir.x / 5 + 25) + 50 * Math.floor(dir.y / 5) + 650 * Math.floor(dir.z / 5 + 12)
    if (ids[j] === b.id && loss[j] < 0.5) return true
  }
  return false
}
function pushNeighbours(frame, ids, poses, a, b) {
  const bodies = [a, b]
  // Restrict contact checks to the occupied horizontal sweep of each
  // falling body. Old chips are static and need no pairwise resolution.
  const sweeps = []
  for (const moving of bodies) {
    if (moving.fixed) continue
    let minX = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxZ = -Infinity
    for (let i = 0; i <= STEPS; i += advance) {
      const state = moving.track[i]
      for (const point of moving.points) {
        dir.copy(point).add(moving.local).applyQuaternion(state.q).add(state.p)
        minX = Math.min(minX, dir.x)
        maxX = Math.max(maxX, dir.x)
        minZ = Math.min(minZ, dir.z)
        maxZ = Math.max(maxZ, dir.z)
      }
    }
    sweeps.push([minX - 10, minZ - 10, maxX + 10, maxZ + 10])
  }
  const near = []
  for (let i = 0; i < N; i++) {
    const other = ids[i]
    if (other === a.id || other === b.id || frame.fields.loss[i] >= 0.5) continue
    const pose = poses[other]
    if (!pose) continue
    dir.set(x[i], y[i], z[i]).applyQuaternion(pose.q).add(pose.p)
    for (const bounds of sweeps) {
      if (dir.x >= bounds[0] && dir.x <= bounds[2] && dir.z >= bounds[1] && dir.z <= bounds[3]) {
        ;(near[other] ??= []).push(i)
        break
      }
    }
  }
  poses.forEach((start, id) => {
    if (!near[id]) return
    const other = fragment(frame, ids, id, start, near[id])
    if (!other) return
    stationary(other)
    bodies.push(other)
  })

  for (const body of bodies) {
    body.world = new V()
    body.shift = new V()
    body.prev = new V()
    body.lo = new Float32Array(axes.length)
    body.hi = new Float32Array(axes.length)
  }
  for (let tick = advance; tick <= STEPS; tick += advance) {
    for (const body of bodies) {
      if (!body.fixed || tick === advance) envelopes(body, tick)
      body.prev.copy(body.shift)
    }
    // Complementary faces initially fit more closely than their convex hulls.
    const release = Math.min(1, tick / 36)
    for (let iter = 0; iter < 5; iter++) {
      let separated = true
      for (let i = 0; i < Math.min(2, bodies.length - 1); i++)
        for (let j = i + 1; j < bodies.length; j++) {
          const s = bodies[i],
            t = bodies[j]
          if (s.fixed && t.fixed) continue
          if (i === 0 && j === 1 && tick < 18) continue
          let best = Infinity,
            side = 1,
            axis
          for (let k = 0; k < axes.length; k++) {
            const n = axes[k]
            const d = n.x * (t.shift.x - s.shift.x) + n.z * (t.shift.z - s.shift.z)
            const forward = s.hi[k] - t.lo[k] - d,
              backward = t.hi[k] - s.lo[k] + d
            if (forward < best) {
              best = forward
              axis = n
              side = 1
            }
            if (backward < best) {
              best = backward
              axis = n
              side = -1
            }
            if (best < -0.7) break
          }
          const slack = (1 - release) * (i === 0 && j === 1 ? 20 : 7)
          let depth = best + 0.65 - slack
          if (depth < 0.02) continue
          // A convex envelope alone may span an empty gap or a concavity.
          // Only correct a real overlap. Settled pieces resist through the bed.
          const small = s.mass < t.mass ? s : t,
            large = small === s ? t : s
          if (!penetrates(small, large, tick, ids, frame.fields.loss)) continue
          depth = Math.min(depth, 1.25)
          separated = false
          const share = s.fixed ? 0 : t.fixed ? 1 : t.mass / (t.mass + s.mass)
          const dx = axis.x * side * depth,
            dz = axis.z * side * depth
          s.shift.x -= share * dx
          s.shift.z -= share * dz
          t.shift.x += (1 - share) * dx
          t.shift.z += (1 - share) * dz
        }
      if (separated) break
    }
    for (const body of bodies) {
      if (body.fixed) continue
      for (let k = 1; k <= advance; k++) {
        const point = body.track[tick - advance + k].p
        point.addScaledVector(body.prev, 1 - k / advance).addScaledVector(body.shift, k / advance)
      }
    }
  }
  return bodies
}
function breakApart(run, event, frame, poses, getBed) {
  const f = event,
    base = poses[f.parent] ?? pose()
  const ids = event.ids
  const a = fragment(frame, ids, f.parent, base),
    b = fragment(frame, ids, f.child, base)
  if (!a || !b) {
    poses[f.child] = copy(base)
    return []
  }
  // Loss of cohesion supplies no prescribed translational or angular impulse.
  // Both pieces start exactly at the parent pose. Static friction and normal
  // reactions balance gravity independently on each supported piece.
  const stableA = supported(a, 0.1, base.seat ?? 0),
    stableB = supported(b, 0.1, base.seat ?? 0)
  if (stableA && stableB) {
    poses[f.child] = copy(base)
    return []
  }
  const ground = run.at(Math.max(0, event.years - 1e-10)).config.ground
  const bed = getBed()
  // Erosion can leave the lower faces embedded in the bank. Include those
  // contacts before deciding whether gravity can tip either new body.
  const heldA = stableA || (bed && supported(a, 0.1, 0, bed))
  const heldB = stableB || (bed && supported(b, 0.1, 0, bed))
  if (heldA && heldB) {
    poses[f.child] = copy(base)
    return []
  }
  const normal = new V(...f.normal).applyQuaternion(base.q)
  for (const part of [a, b]) {
    const stable = part === a ? heldA : heldB
    if (stable) {
      stationary(part)
      continue
    }
    // A sloping fracture can guide a falling piece until it clears the edge.
    // The plane touches its initial support point with zero penetration.
    const n = normal.clone().multiplyScalar(part === a ? -1 : 1)
    let plane = null
    if ((heldA || heldB) && n.y > 0.03 && n.y < 0.98) {
      const local = n.clone().applyQuaternion(part.q.clone().invert())
      const d = part.center.dot(n) + Math.min(...part.points.map((p) => p.dot(local))) - R
      const edge = part.center.y - Math.min(20, 1.2 / Math.sqrt(part.invI))
      plane = { n, d, edge }
    }
    integrate(part, plane, ground, bed)
  }
  const bodies = pushNeighbours(frame, ids, poses, a, b)
  for (const body of bodies) {
    const a = (poses[body.id] = copy(body.track[STEPS]))
    if (bed && !body.fixed) {
      // The centre-to-centre neighbour correction can move the footing.
      // Resample it once at the final planar location before putting it to sleep.
      let bottom = Infinity,
        groundGap = Infinity
      for (const i of body.which) {
        foot.set(x[i], y[i], z[i]).applyQuaternion(a.q).add(a.p)
        const h = foot.y - R
        bottom = Math.min(bottom, h)
        groundGap = Math.min(groundGap, h - bed.support(foot.x, foot.z))
      }
      // Horizontal separation may put a flank inside the bank. Only settle
      // into a void here. The next bed rebuild displaces encroaching grains.
      a.seat = Math.max(0, bottom - Math.max(0, groundGap))
      a.p.y += a.seat - bottom
    }
  }
  return bodies.filter((body) => !body.fixed).map(({ id, track }) => ({ id, track }))
}

// Each split only changes its parent and new child. Retain the two final
// transforms with the short trajectory, rather than copying all old bodies
// on every event. The history is immutable until a climate edit replaces it.
const cache = new WeakMap()
const release = { fields: { loss: new Uint8Array(N) } }
// An eroded cell drops from the last rigid pose it actually occupied.
// Later breaks and replay motion must not drag old deposits across the soil.
function recordOrigins(origins, loss, ids, poses) {
  for (let i = 0; i < N; i++) {
    if (loss[i] < 0.5 || Number.isFinite(origins[i * 2])) continue
    const body = poses[ids[i]]
    dir.set(x[i], y[i], z[i]).applyQuaternion(body.q).add(body.p)
    origins[i * 2] = dir.x
    origins[i * 2 + 1] = dir.z
  }
}
function extend(run, events, clips, poses, i, origins) {
  const ev = events[i]
  supportLoss(run, i, release.fields.loss)
  const previous = i ? events[i - 1].ids : intact
  restOnSoil(poses, release, previous)
  recordOrigins(origins, release.fields.loss, previous, poses)
  const initial = copy(poses[ev.parent])
  let tracks = []
  if (ev.visible)
    tracks = breakApart(run, ev, release, poses, () => {
      const h = historyFor(run)
      let lost = 0
      for (const n of release.fields.loss) lost += n
      if (!lost) return null
      // Sample the immutable erosion history at fracture events, never at
      // arbitrary animation ticks. Reuse a bed while the stock barely changes.
      const segment = run.at(ev.years)
      if (!h.bed || h.segment !== segment || lost - h.lost > 0.025 * N || ev.years > h.time * 1.35) {
        const snap = {
          material: run.material,
          years: ev.years,
          fields: release.fields,
          stats: { loss: lost / N },
          ground: segment.config.ground,
          fractures: { seed: run.seed, origins, ids: previous, poses },
        }
        snap.sediment = sedimentState(run, snap)
        h.bed ??= createBed()
        h.bed.rebuild(snap)
        h.segment = segment
        h.lost = lost
        h.time = ev.years
      }
      return h.bed
    })
  else poses[ev.child] = copy(initial)
  clips.push({ tracks, initial, parent: copy(poses[ev.parent]), child: copy(poses[ev.child]) })
}
function historyFor(run) {
  let history = cache.get(run.history)
  if (!history) {
    history = { clips: [], tip: [pose()], origins: new Float32Array(2 * N).fill(NaN) }
    cache.set(run.history, history)
  }
  return history
}
// Warm one future event per idle slice. A direct seek always computes any
// missing poses immediately, with exactly the same history and algorithm.
export function warmFracture(run, until) {
  if (run.material === 'steel') return false
  const events = fractureEvents(run),
    { clips, tip, origins } = historyFor(run)
  if (clips.length === events.length || events[clips.length].years > until) return false
  extend(run, events, clips, tip, clips.length, origins)
  return true
}
function clearance(a, ids, loss, id) {
  const n = new V(0, 1, 0).applyQuaternion(a.q.clone().invert())
  let h = Infinity
  for (let i = 0; i < N; i++)
    if (ids[i] === id && loss[i] < 0.5) h = Math.min(h, x[i] * n.x + y[i] * n.y + z[i] * n.z - R)
  return Number.isFinite(h) ? h + a.p.y : 0
}
// Only the displacement between the integrated endpoint and its final
// support is a settlement correction. The origin of the rigid transform
// also moves as the piece rotates around its centre of mass.
function settleReplay(a, dy, ids, loss, id) {
  a.p.y += dy
  const gap = clearance(a, ids, loss, id)
  if (gap < 0) a.p.y -= gap
  return Math.max(0, gap)
}
// Display and measurement share the full-resolution height field. A fragment
// already resting on the ground can be buried by fresh material. Only loss
// of the previous support may lower its footing between fracture events.
export function updateDeposits(run, frame, bed = createBed(), previous = null) {
  if (frame.masonry) return
  const { poses, ids, lifts, rest } = frame.fractures
  const reuse =
    previous?.depositBed &&
    previous.history === run.history &&
    previous.years === frame.years &&
    previous.fractures.mask === frame.fractures.mask
  frame.sediment ??= reuse ? previous.sediment : sedimentState(run, frame)
  frame.ground ??= run.at(frame.years).config.ground
  if (reuse) bed = previous.depositBed
  else bed.rebuild(frame)
  frame.depositBed = bed
  frame.stats.rubble = massInventory(frame, bed)
  const landed = rest ?? poses
  if (frame.material === 'steel' || !landed.some((a) => a.seat > 0)) return
  const limit = new Float32Array(poses.length)
  for (let i = 0; i < N; i++) {
    const id = ids[i],
      a = landed[id]
    if (!a?.seat || frame.fields.loss[i] >= 0.5) continue
    foot.set(x[i], y[i], z[i]).applyQuaternion(a.q).add(a.p)
    limit[id] = Math.max(limit[id], bed.support(foot.x, foot.z) + R - foot.y + a.seat)
  }
  for (let id = 0; id < poses.length; id++) {
    const a = landed[id]
    if (a?.seat > limit[id]) {
      const drop = a.seat - limit[id]
      a.p.y -= drop
      a.seat = limit[id]
      if (a === poses[id]) lifts[id] = a.seat
      else if (frame.fractures.settling > 0) {
        lifts[id] = settleReplay(poses[id], -drop * frame.fractures.settling, ids, frame.fields.loss, id)
      }
    }
  }
}
export function fractureState(run, frame, replay = null) {
  if (run.material === 'steel') {
    const body = pose()
    // Keep a cut in its uncut frame of reference, above the receding base.
    body.p.y = -Math.min(...frame.fields.depths[2])
    return { ...fractureMap(run, frame, 0), mask: 0, poses: [body], lifts: [0], active: false, opening: null }
  }
  const events = fractureEvents(run),
    { clips, tip, origins } = historyFor(run)
  const poses = [pose()]
  let active = null
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    if (
      ev.years > frame.years ||
      // Simultaneous splits are separate timeline markers. Even at 100%
      // the selected replay must not include the next marker's motion.
      (replay && ev.years === replay.years && ev.fault > replay.fault)
    )
      break
    if (!clips[i]) extend(run, events, clips, tip, i, origins)
    const clip = clips[i]
    poses[ev.parent] = clip.parent
    poses[ev.child] = clip.child
    if (replay && ev.fault === replay.fault && ev.years === replay.years) active = clip
  }
  // No bit mask: a single ceramic specimen can develop hundreds of cracks.
  const count = poses.length - 1,
    fields = fractureMap(run, frame, count)
  for (let i = 0; i < poses.length; i++) poses[i] = copy(poses[i])
  restOnSoil(poses, frame, fields.ids)
  if (frame.stats.loss) recordOrigins(origins, frame.fields.loss, fields.ids, poses)
  const lifts = new Float32Array(poses.length)
  for (let i = 0; i < poses.length; i++) lifts[i] = poses[i].seat ?? 0
  const rest = active && replay.fraction < 1 ? poses.slice() : null
  const progress = rest ? Math.max(0, (replay.fraction - 0.84) / 0.16) : 0
  const settling = progress * progress * (3 - 2 * progress)
  if (active && replay.fraction < 1) {
    const u = Math.max(0, replay.fraction)
    if (!u) {
      const ev = events[replay.fault]
      poses[ev.parent] = copy(active.initial)
      poses[ev.child] = copy(active.initial)
      lifts[ev.parent] = lifts[ev.child] = active.initial.seat ?? 0
    }
    for (const { id, track } of active.tracks) {
      const instant = interpolate(track, u)
      const dy = (poses[id].p.y - track[STEPS].p.y) * settling
      poses[id] = instant
      lifts[id] = settleReplay(instant, dy, fields.ids, frame.fields.loss, id)
    }
  }
  return {
    mask: count,
    poses,
    rest,
    settling,
    lifts,
    origins,
    ...fields,
    active: !!active,
    opening: active ? replay : null,
  }
}
