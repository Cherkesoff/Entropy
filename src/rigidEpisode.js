// All rigid-body quantities are SI. View and material coordinates are mm.
import R from '@dimforge/rapier3d-deterministic-compat'
import { brickPose } from './masonryMotion.js'
import { hash } from './masonryBlocks.js'
import { bodyCode } from './gravityFrame.js'
import { bearingHeights, shapeOf, solidsFor } from './erosionShape.js'
import { cellVolume, weakest } from './erosionSplit.js'
import { groundHeight } from './masonryGround.js'
import { coatDensity } from './wallMass.js'
import { contactGround } from './contactGround.js'
import { projection } from './contactProjection.js'
import { edgeTravel, restTravel } from './edgeTravel.js'
import { carries, supportFootprint } from './supportFootprint.js'

export const YEAR = 365 * 86400
export const HZ = 120
const DT = 1 / HZ
const G = 9.81
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const v = (x = 0, y = 0, z = 0) => ({ x, y, z })
const mm = (p) => [p.x * 1000, p.y * 1000, p.z * 1000]
const delta = (a, b) => v(a.x - b.x, a.y - b.y, a.z - b.z)
const scale = (a, k) => v(a.x * k, a.y * k, a.z * k)
const add = (a, b) => v(a.x + b.x, a.y + b.y, a.z + b.z)
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z
const cross = (a, b) => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
const rot = (q) => ({ x: q[0], y: q[1], z: q[2], w: q[3] })
function rotate(q, d, inverse = false) {
  const u = cross(q, d)
  return add(d, scale(add(scale(u, inverse ? -q.w : q.w), cross(q, u)), 2))
}
function snapshot(s) {
  const p = s.rb.translation(),
    q = s.rb.rotation()
  return { ...s.meta, x: p.x * 1000, y: p.y * 1000, z: p.z * 1000, q: [q.x, q.y, q.z, q.w] }
}
const identity = [0, 0, 0, 1]
const floorType = {
  grass: [0.72, 0.12, 0.43],
  soil: [0.64, 0.1, 0.46],
  stone: [0.55, 0.29, 1],
  sand: [0.84, 0.045, 0.27],
}

// A span is integrated once, down to rest. No predicted landing positions.
// Previously detached bodies are sleeping dynamic colliders, so a new blow
// can move a piece even hundreds of simulated years after it came to rest.
export function simulate(frame, plates, triggers, tracking, previous, options = {}) {
  const m = frame.masonry,
    seed = m.seed,
    wrap = m.width > 400
  const [mu, bounce, hardness] = floorType[frame.ground] ?? floorType.grass
  const world = new R.World(v(0, -G, 0))
  const queue = new R.EventQueue(true)
  world.timestep = DT
  world.lengthUnit = 0.36
  // A low-frequency contact spring can compress several millimetres
  // under six courses of masonry. Resolve the load through the stack
  // inside the same substep, before the next gravitational increment.
  world.numSolverIterations = wrap ? 8 : 6
  if (wrap) {
    world.integrationParameters.numInternalPgsIterations = 2
    world.integrationParameters.contact_natural_frequency = 110
    world.integrationParameters.normalizedAllowedLinearError = 0.0003
  }
  world.integrationParameters.maxCcdSubsteps = 3
  world.createCollider(
    R.ColliderDesc.cuboid(8, 0.15, 8).setTranslation(0, -0.15, 0).setFriction(mu).setRestitution(bounce),
  )
  let footing = null
  const anchors = []
  function installGround() {
    if (!(m.ground?.amplitude > 0)) return
    const stride = m.ground.sediment && m.ground.amplitude > 16 ? 2 : 4
    footing = contactGround(m.ground, stride, wrap ? [...fixed.values(), ...loose, ...sleeping] : null)
    const { nx, nz, columnMajor, width, depth } = footing
    world.createCollider(
      R.ColliderDesc.heightfield(nz - 1, nx - 1, columnMajor, v(width * 0.001, 1, depth * 0.001))
        .setFriction(mu)
        .setRestitution(bounce),
    )
  }
  const ledger = new Map(),
    fixed = new Map(),
    loose = new Set(),
    sleeping = new Set(),
    events = [],
    records = []
  const plateMap = new Map(plates.map((p) => [p.id, p]))
  const pending = new Map(),
    contacts = [],
    split = new Map(),
    lastHit = new Map()
  let t = 0,
    quiet = 0
  function newBody(meta, at, locked = false, asleep = false) {
    const material = meta.type === 'brick'
    const d = locked || asleep ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic()
    d.setTranslation(at.x / 1000, at.y / 1000, at.z / 1000)
      .setRotation(rot(at.q ?? identity))
      .setCanSleep(true)
      .setLinearDamping(material ? 0.19 : 1.55)
      .setAngularDamping(material ? 0.72 : 3.75)
    if (!locked && !asleep) d.setCcdEnabled(true)
    const e = material ? m.elements[meta.index] : null
    const shape = e?.erosion ? shapeOf(e, meta.cells) : null
    const mass = meta.mass
    const rb = world.createRigidBody(d)
    let desc
    let descs, points
    if (shape) {
      points = solidsFor(e, meta.cells, shape)
      descs = points.map((h) => R.ColliderDesc.roundConvexHull(h, 0.00035)).filter(Boolean)
      if (!descs.length)
        descs = [R.ColliderDesc.cuboid(...shape.size.map((x) => Math.max(0.00025, x * 0.00048)))]
    } else if (material) {
      const half = meta.size.map((u) => u * 0.0005)
      const e = m.elements[meta.index]
      const r = Math.min(0.0034 + 0.013 * clamp(e.damage ** 2 + 0.48 * meta.impact), Math.min(...half) * 0.67)
      desc = R.ColliderDesc.roundCuboid(half[0] - r, half[1] - r, half[2] - r, r)
    } else {
      const plate = plateMap.get(meta.id)
      const hull = Float32Array.from(plate.corners, (x) => x * meta.scale * 0.001)
      desc =
        R.ColliderDesc.convexHull(hull) ??
        R.ColliderDesc.cuboid(...meta.size.map((x) => Math.max(0.0005, x * 0.0005)))
    }
    const addCollider = (c) => {
      // Distribute the measured grid mass and inertial moments once over
      // the contact hulls. Their geometric volume would count voids twice.
      if (shape) {
        const share = mass / descs.length
        c.setContactSkin(0.00042)
        c.setMassProperties(
          share,
          v(),
          v(...shape.inertia.map((n) => Math.max(1e-10, n * share * 1e-6))),
          rot(identity),
        )
      } else c.setMass(mass)
      c.setFriction(material ? 0.62 : 0.7)
        .setRestitution(material ? 0.105 : 0.09)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(Math.max(0.02, 2.1 * mass * G))
      return world.createCollider(c, rb)
    }
    const cols = (descs ?? [desc]).map((c) => {
      try {
        return addCollider(c)
      } catch (error) {
        // A near-flat terminal sliver may be below the precision of the
        // hull builder. Keep its residual dimensions and mass.
        if (!shape) throw error
        return addCollider(R.ColliderDesc.cuboid(...shape.size.map((x) => Math.max(0.00025, x * 0.00044))))
      }
    })
    const s = { meta, rb, cols, points, inertia: shape?.inertia, locked, alive: true, asleep, calm: 0 }
    for (const c of cols) ledger.set(c.handle, s)
    if (locked) fixed.set(meta.index, s)
    else if (asleep) sleeping.add(s)
    else loose.add(s)
    return s
  }
  function mark(s) {
    if (s.rec) return
    const rec = { initial: snapshot(s), start: t, prior: s.asleep, end: Infinity, keys: [], hits: [] }
    records.push(rec)
    s.rec = rec
    save(s)
  }
  function save(s) {
    const p = s.rb.translation(),
      q = s.rb.rotation(),
      a = s.rec.keys
    if (a.length >= 8 && a[a.length - 8] === t) a.length -= 8
    a.push(t, p.x * 1000, p.y * 1000, p.z * 1000, q.x, q.y, q.z, q.w)
  }
  function startBrick(i, cause, impulse, point) {
    const s = fixed.get(i)
    if (!s) return
    const e = m.elements[i]
    fixed.delete(i)
    s.locked = false
    s.rb.setBodyType(R.RigidBodyType.Dynamic, true)
    s.rb.recomputeMassPropertiesFromColliders()
    s.rb.enableCcd(true)
    loose.add(s)
    mark(s)
    const year = frame.years + t / YEAR
    tracking.brickYears[i] = year
    if (e.erosion && tracking.releases)
      tracking.releases[i] = { years: year, loss: e.loss, solid: e.erosion.solid }
    const center = s.rb.translation()
    if (impulse) s.rb.applyImpulseAtPoint(impulse, point, true)
    // An eccentric load and a differential moisture/thermal strain can
    // release energy from the breaking joint. Bound the kick by work
    // pressure * loaded area * available displacement / 2. A dry/unstressed
    // interface supplies no kick. The direction is the weak edge of the bed.
    const bed = m.elements[e.bed]
    let work = 0
    if (bed && !impulse && cause === 'weather') {
      const pressure = clamp(bed.stress, 0, 0.24)
      const opening = 0.001 * (0.36 + 1.25 * bed.water + 1.4 * bed.ice) * bed.damage
      const area = e.sx * e.sy * (0.58 + 0.42 * bed.damage)
      // Only a surviving, bonded strip can store energy. An absent bed
      // cannot supply a sideways impulse to a newly unsupported brick.
      work = 0.5 * pressure * area * opening * clamp(bed.retainedSpan ?? 1) * clamp(1 - bed.loss)
      const edge = v(e.eccentricity * 0.001, 0.31 * e.sy * 0.001, 0)
      const j = Math.sqrt(2 * work * s.meta.mass * 0.62)
      s.rb.applyImpulseAtPoint(v(0, 0, bed.direction * j), add(center, edge), true)
    }
    // Wind pressure acts on the newly unsupported face, not on all sides.
    const wind = frame.weather.wind
    if (wind > 0) {
      const area = Math.min(s.meta.size[0] * s.meta.size[1], s.meta.volume / Math.max(1, s.meta.size[2]))
      s.rb.addForce(v(0, 0, 0.5 * 1.225 * 1.15 * wind * wind * area * 1e-6), true)
    }
    events.push({ t, type: 'release', cause, index: i, work })
    for (const a of plates)
      if (a.baseId === i && tracking.plateYears[a.id] === Infinity) startPlate(a, 'backing')
  }
  function startPlate(plate, cause) {
    if (!plate || tracking.plateYears[plate.id] !== Infinity) return
    const a = plate
    tracking.plateYears[a.id] = frame.years + t / YEAR
    if (a.loss >= 0.998) return
    const shrink = Math.cbrt(1 - a.loss)
    const normal = v(...a.normal)
    const center = scale(v(...a.center), 0.001)
    center.y -= a.drop * 0.001
    const density = coatDensity(m.plaster)
    const mass = a.volume * 1e-9 * density * (1 - a.loss)
    const meta = {
      type: 'plate',
      id: a.id,
      baseId: a.baseId,
      face: a.face,
      scale: shrink,
      size: a.size.map((x) => x * shrink),
      mass,
      impact: 0,
    }
    const s = newBody(meta, { x: center.x * 1000, y: center.y * 1000, z: center.z * 1000 })
    mark(s)
    const base = m.elements[a.baseId]
    const backing = Array.from(loose).find((b) => b.meta.index === a.baseId)
    if (backing) s.rb.setLinvel(backing.rb.velocityAtPoint(center), true)
    // The thin film curls away from a delaminating edge. Release the
    // residual strain of the coating once; collisions decide the rest.
    const energy = mass * clamp(0.015 + 0.063 * base.water + 0.21 * base.ice + 0.018 * base.damage, 0, 0.14)
    const j = Math.sqrt(2 * energy * mass * 0.5)
    const pivot = add(center, v(a.size[0] * 0.00018, a.size[1] * 0.00019, a.size[2] * 0.00018))
    s.rb.applyImpulseAtPoint(scale(normal, j), pivot, true)
    events.push({ t, type: 'peel', cause, face: a.face, id: a.id, cell: a.cells[0] })
  }
  // Existing joints carry loads until they lose a real bearing or experience
  // a contact impulse greater than their residual fracture work.
  function supports() {
    for (const [i, s] of fixed) {
      const e = m.elements[i]
      if (!e.contacts?.length) continue
      let min = Infinity,
        max = -Infinity,
        capacity = 0,
        bond = 0,
        changed = false
      for (const c of e.contacts) {
        if (!fixed.has(c.id)) {
          const lower = byIndex(c.id),
            u = m.elements[c.id]
          if (
            !lower ||
            lower.meta.part ||
            Math.abs(lower.rb.translation().y * 1000 - u.y + (u.drop || 0) - lower.meta.offset[1]) > 1.3 ||
            Math.abs(lower.rb.translation().z * 1000 - u.z - lower.meta.offset[2]) > 3
          ) {
            changed = true
            continue
          }
        }
        if (!(c.bearing > 0)) continue
        min = Math.min(min, c.supportLo)
        max = Math.max(max, c.supportHi)
        capacity += c.capacityN
        bond += c.bondN
      }
      if (!changed) continue
      const aim = e.resultantX ?? e.x
      const force = Math.max(e.mass * G, e.loadN || 0)
      const reach = e.sx * 0.25 * Math.min(1, bond / force)
      if (capacity < force || aim < min - reach || aim > max + reach) pending.set(i, { cause: 'support' })
    }
  }
  function byIndex(i) {
    for (const s of loose) if (s.meta.index === i) return s
    for (const s of sleeping) if (s.meta.index === i) return s
  }
  function wake(a, cause) {
    a.rb.setBodyType(R.RigidBodyType.Dynamic, true)
    a.rb.recomputeMassPropertiesFromColliders()
    a.rb.enableCcd(true)
    sleeping.delete(a)
    loose.add(a)
    mark(a)
    a.rec.wake = cause
  }
  // Keep old piles passive until an approaching body can touch them.
  // Wake before the contact step, not after applying a separate impulse.
  function wakePile() {
    if (!sleeping.size) return
    for (const s of loose) {
      if (!s.before) continue
      const { p, v: velocity } = s.before
      const speed =
        Math.sqrt(dot(velocity, velocity)) +
        0.001 * Math.hypot(...s.meta.size) * Math.sqrt(dot(s.before.w, s.before.w))
      const travel = speed * DT + 0.001
      const key = bodyCode(s.meta)
      const start = s.rec?.initial
      const left = start && Math.hypot(p.x * 1000 - start.x, p.y * 1000 - start.y, p.z * 1000 - start.z) > 1
      const reach = 0.0005 * Math.hypot(...s.meta.size) + travel
      for (const a of sleeping) {
        // A little sliding along a bed is not a loss of bearing.
        if (
          left &&
          carries(a.meta.base, key) &&
          !s.cols.some((c) =>
            a.cols.some((o) => {
              const hit = c.contactCollider(o, restTravel * 0.001)
              return hit && hit.normal1.y > 0.26
            }),
          )
        ) {
          wake(a, 'bearing')
          continue
        }
        if (speed < 0.14) continue
        const { x, y, z, size } = a.meta
        const d = (x * 0.001 - p.x) ** 2 + (y * 0.001 - p.y) ** 2 + (z * 0.001 - p.z) ** 2
        if (d > (reach + 0.0005 * Math.hypot(...size)) ** 2) continue
        // A separating or grazing contact does not disturb the next pile.
        if (
          s.cols.some((c) =>
            a.cols.some((o) => {
              const hit = c.contactCollider(o, travel)
              if (!hit) return false
              const closing = dot(s.rb.velocityAtPoint(hit.point1), hit.normal1)
              return closing > 0.14 && hit.distance <= closing * DT + 0.001
            }),
          )
        )
          wake(a, 'impact')
      }
    }
  }
  function rotationalCompliance(s, point, normal, origin = s?.before?.p) {
    if (!origin || !s.inertia) return 0
    // Effective inverse mass of an off-centre normal impulse. Inertia is
    // expressed per kilogram and in square millimetres in the material axes.
    const r = rotate(s.rb.rotation(), cross(delta(point, origin), normal), true)
    const I = s.inertia
    return (1e6 * ((r.x * r.x) / I[0] + (r.y * r.y) / I[1] + (r.z * r.z) / I[2])) / s.meta.mass
  }
  function onImpact(a, b, J, pt, normal) {
    if (!a || !a.alive) return
    const info = a.meta,
      other = b?.meta
    const mass = info.mass
    const invMass = (a.locked ? 0 : 1 / mass) + (other && !b.locked ? 1 / other.mass : 0)
    const applied = J * invMass
    if (applied < 0.19) return
    // A force integrated over a step also contains static pressure. Bound
    // fracture work by the approaching normal kinetic energy at the contact.
    const speed = (s) => (s?.before ? add(s.before.v, cross(s.before.w, delta(pt, s.before.p))) : v())
    const closing = Math.max(0, -dot(delta(speed(a), speed(b)), normal))
    if (closing < 0.14) return
    const compliance = invMass + rotationalCompliance(a, pt, normal) + rotationalCompliance(b, pt, normal)
    const energy = 0.5 * Math.min(J * closing, (closing * closing) / compliance)
    if (info.type !== 'brick') return
    // CCD can report a real strike before the proximity query sees the
    // pair. A resting target needs a recorded pose before it can split.
    if (sleeping.has(a)) wake(a, 'impact')
    const e = m.elements[info.index]
    const local = rotate(a.rb.rotation(), delta(pt, a.rb.translation()), true)
    const lever = clamp((Math.abs(local.x) * 2000) / info.size[0])
    if (a.locked) {
      if (!other || other.type !== 'brick') return
      // An anchored brick passes part of the momentum to the footing.
      // Only surplus energy can tear the bonds and accelerate the target.
      const baseWork = e.row === 0 ? mass * G * mu * 0.009 : 0
      const cost = Math.max(0.045, baseWork + (e.bondEnergy ?? 0))
      const transverse = Math.hypot(normal.x, normal.z)
      const transmitted = energy * (0.08 + 0.59 * transverse + 0.21 * lever)
      if (transmitted > cost && !pending.has(info.index)) {
        const mag = Math.min(J * 0.77, Math.sqrt(2 * mass * (transmitted - cost) * 0.67))
        pending.set(info.index, { cause: 'impact', impulse: scale(normal, mag), point: pt })
      }
      return
    }
    const severity = energy * (b ? 1 : hardness) * (0.62 + 0.73 * lever)
    const value = clamp(Math.sqrt(severity / Math.max(0.06, mass * 1.3)))
    if (value > info.impact && a.rec) {
      const hit = { impact: value, hitYear: frame.years + t / YEAR, localContact: mm(local), contact: mm(pt) }
      Object.assign(info, hit)
      a.rec.hits.push({ ...hit, t })
    }
    // Include even a modest impulse that can tear a severely weakened bond.
    // Group repeated manifold reports for the same pair into one strike.
    if (energy > 0.04) {
      const k = info.index + 1,
        j = (other?.index ?? -1) + 1
      const key = Math.min(k, j) * 200 + Math.max(k, j)
      const last = lastHit.get(key)
      if (!last || t - last.t > 0.08) {
        const hit = { t, type: 'hit', index: info.index, other: j - 1, j: J, energy }
        events.push(hit)
        lastHit.set(key, hit)
      } else if (last.energy < energy) {
        last.energy = energy
        last.j = J
      }
    }
    if (severity < 0.04 || split.has(a)) return
    if (e.erosion) {
      if (severity < 0.095 || info.volume < cellVolume(e) * 10) return
      const point = mm(local).map((u, i) => u + info.offset[i])
      const cut = weakest(e, info, point)
      if (cut && severity > cut.score) split.set(a, { ...cut, energy, severity })
      return
    }
    if (info.part || info.size[0] < 72) return
    const cleavage = info.size[1] * info.size[2] * 1e-6
    const fractureWork =
      cleavage *
      (145 + 165 * hash(seed + info.index * 173)) *
      Math.max(0.12, (1 - 0.75 * e.damage) * (1 - 0.5 * e.water))
    if (severity > fractureWork) {
      const offset = clamp(
        0.5 + (0.51 * local.x * 1000) / info.size[0] + 0.17 * (hash(seed + info.index * 829) - 0.5),
        0.24,
        0.76,
      )
      split.set(a, { offset, energy, severity, fractureWork })
    }
  }
  function breakBody(s, cut) {
    const meta = s.meta,
      index = meta.index
    const e = m.elements[index]
    const q = s.rb.rotation(),
      p = s.rb.translation(),
      ang = s.rb.angvel()
    const old = snapshot(s)
    save(s)
    s.rec.end = t
    // Partition both the volume and the velocity field at the impact point.
    // The daughter COMs inherit v + omega x r, including opposite rotation
    // velocities. Round the new edges, never propel the halves apart.
    if (cut.groups) {
      for (let j = 0; j < cut.groups.length; j++) {
        const cells = cut.groups[j],
          shape = shapeOf(e, cells)
        const offset = shape.offset
        const d = offset.map((x, k) => x - meta.offset[k])
        const here = add(p, rotate(q, scale(v(...d), 0.001)))
        const sub = newBody(
          {
            ...meta,
            cells,
            offset,
            size: shape.size,
            volume: shape.volume,
            frac: shape.frac,
            part: meta.part * 2 + 1 + j,
            mass: (meta.mass * shape.volume) / meta.volume,
            split: true,
            localContact: meta.localContact?.map((x, k) => x - d[k]),
            base: null,
            partedAt: frame.years + t / YEAR,
            partedLoss: e.loss,
          },
          { x: here.x * 1000, y: here.y * 1000, z: here.z * 1000, q: old.q },
        )
        sub.rb.setLinvel(s.rb.velocityAtPoint(here), true)
        sub.rb.setAngvel(ang, true)
        mark(sub)
      }
    } else
      for (const part of [1, 2]) {
        const frac = part === 1 ? cut.offset : 1 - cut.offset
        const u = part === 1 ? (frac - 1) / 2 : (1 - frac) / 2
        const shift = rotate(q, v(u * meta.size[0] * 0.001, 0, 0))
        const here = add(p, shift),
          size = meta.size.slice()
        size[0] *= frac
        const off = [e.sx * u, 0, 0]
        const contact = meta.localContact?.map((d, i) => d - (i === 0 ? u * meta.size[0] : 0))
        const sub = newBody(
          {
            ...meta,
            part,
            frac,
            mass: meta.mass * frac,
            split: true,
            offset: off,
            localContact: contact,
            size,
          },
          { x: here.x * 1000, y: here.y * 1000, z: here.z * 1000, q: old.q },
        )
        sub.rb.setLinvel(s.rb.velocityAtPoint(here), true)
        sub.rb.setAngvel(ang, true)
        mark(sub)
      }
    const { groups, ...numbers } = cut
    events.push({
      t,
      type: groups && cut.reason !== 'impact' ? 'spall' : 'split',
      index,
      part: meta.part,
      ...numbers,
    })
    s.alive = false
    for (const above of sleeping)
      if (above.meta.base?.key === bodyCode(meta) || carries(above.meta.base, bodyCode(meta)))
        wake(above, 'split')
    loose.delete(s)
    for (const c of s.cols) ledger.delete(c.handle)
    world.removeRigidBody(s.rb)
  }

  // Only the rigid floor is impenetrable. Rapier handles the graded bed
  // through ordinary contacts. Reapplying loose thickness as a translation
  // after the solver would pump potential energy into a buried piece.
  const ceiling = 0.001
  function soilContact(s) {
    if (!s.points?.length) return
    const p = s.rb.translation(),
      size = s.meta.size
    if (p.y > ceiling + 0.001 * Math.hypot(...size)) return
    const q = s.rb.rotation()
    const foot = v()
    const lo = bearingHeights(
      m.elements[s.meta.index],
      s.meta.cells,
      [q.x, q.y, q.z, q.w],
      s.meta.offset,
      foot,
    )[0]
    const depth = -lo * 0.001 - p.y
    if (depth > 0.00036) {
      const corner = rotate(q, foot)
      const px = p.x * 1000 + corner.x,
        pz = p.z * 1000 + corner.z
      p.y += depth
      s.rb.setTranslation(p, false)
      const velocity = s.rb.linvel()
      if (velocity.y < 0) {
        const drag = Math.max(0, 1 + (mu * velocity.y) / Math.max(0.0001, Math.hypot(velocity.x, velocity.z)))
        s.rb.setLinvel(v(velocity.x * drag, 0, velocity.z * drag), false)
      }
      s.floor = [px, pz]
    }
  }
  // Rapier may leave a closing velocity at a deeply compressed support.
  // A translation alone would let it penetrate again on the very next tick.
  // Cancel only the residual normal approach, without restitution or fracture work.
  function arrest(a, b, contact) {
    const n = contact.normal1
    const point = scale(add(contact.point1, contact.point2), 0.5)
    const va = a.rb.velocityAtPoint(point)
    const vb = b.adjust ? b.rb.velocityAtPoint(point) : v()
    const closing = dot(delta(va, vb), n)
    if (closing <= 0) return
    const compliance = (s) => 1 / s.meta.mass + rotationalCompliance(s, point, n, s.rb.translation())
    const magnitude = closing / (compliance(a) + (b.adjust ? compliance(b) : 0))
    a.rb.applyImpulseAtPoint(scale(n, -magnitude), point, false)
    if (b.adjust) b.rb.applyImpulseAtPoint(scale(n, magnitude), point, false)
  }
  function floorLimit(s) {
    const p = s.rb.translation()
    if (!s.points?.length || p.y > Math.hypot(...s.meta.size) * 0.001 + 0.004) return -Infinity
    const q = s.rb.rotation()
    const lo = bearingHeights(m.elements[s.meta.index], s.meta.cells, [q.x, q.y, q.z, q.w], s.meta.offset)[0]
    return -lo * 0.001 - p.y
  }
  const project = projection(world, ledger, loose, arrest, floorLimit)
  // A re-seat after erosion has no joint release, wind force or other
  // external drive. Contact stabilization can otherwise turn a small
  // initial overlap into a large launch. Compare the entire moving pile
  // so kinetic energy can still transfer freely between neighbours.
  const passive = wrap && options.settle && triggers.length === 0
  function kinetic(rb) {
    const u = rb.linvel(),
      w = rb.angvel(),
      I = rb.effectiveAngularInertia()
    return (
      0.5 *
      (rb.mass() * dot(u, u) +
        I.m11 * w.x * w.x +
        I.m22 * w.y * w.y +
        I.m33 * w.z * w.z +
        2 * (I.m12 * w.x * w.y + I.m13 * w.x * w.z + I.m23 * w.y * w.z))
    )
  }
  function limitContactWork() {
    let energy = 0,
      available = 0,
      mass = 0
    for (const s of loose) {
      const rb = s.rb,
        m = rb.mass()
      if (!s.energyBefore) continue
      energy += kinetic(rb)
      mass += m
      available += s.energyBefore.k + m * G * (s.energyBefore.y - rb.worldCom().y)
    }
    // Ignore roundoff and sub-millimetre drift within the contact skin.
    if (energy <= Math.max(0, available) + mass * G * 0.00042) return
    const ratio = Math.sqrt(Math.max(0, available) / energy)
    for (const { rb } of loose) {
      if (rb.isSleeping()) continue
      rb.setLinvel(scale(rb.linvel(), ratio), false)
      rb.setAngvel(scale(rb.angvel(), ratio), false)
    }
  }
  function step() {
    for (const s of loose) {
      s.before = s.rb.isSleeping()
        ? null
        : { v: s.rb.linvel(), p: s.rb.translation(), w: s.rb.angvel(), q: s.rb.rotation() }
    }
    wakePile()
    if (passive) for (const s of loose) s.energyBefore = { k: kinetic(s.rb), y: s.rb.worldCom().y }
    world.step(queue)
    queue.drainContactForceEvents((ev) => {
      const a = ledger.get(ev.collider1()),
        b = ledger.get(ev.collider2())
      if ((!a || a.meta.type !== 'brick') && (!b || b.meta.type !== 'brick')) return
      const J = ev.totalForceMagnitude() * DT
      if (J < 0.03) return
      const first = world.getCollider(ev.collider1()),
        second = world.getCollider(ev.collider2())
      if (!first || !second) return
      let best = -1,
        point,
        norm
      world.contactPair(first, second, (manifold, flipped) => {
        for (let i = 0; i < manifold.numSolverContacts(); i++) {
          const d = manifold.solverContactDist(i)
          if (-d > best) {
            point = manifold.solverContactPoint(i)
            norm = scale(manifold.normal(), flipped ? -1 : 1)
            best = -d
          }
        }
      })
      if (point) contacts.push({ a, b, J, point, norm })
    })
    if (wrap) project()
    if (passive) limitContactWork()
    let moving = false
    for (const s of loose) {
      if (!s.rec && !s.rb.isSleeping()) mark(s)
      if (!s.rec) continue
      soilContact(s)
      if (s.rb.isSleeping()) {
        if (SAMPLE(t)) save(s)
        continue
      }
      const lin = s.rb.linvel(),
        ang = s.rb.angvel()
      const speed2 = dot(lin, lin) + dot(ang, ang) * (s.meta.type === 'brick' ? 0.0036 : 0.0003)
      if (speed2 > (s.meta.type === 'brick' ? 0.0018 : 0.0036)) moving = true
      if (SAMPLE(t)) save(s)
    }
    for (const { a, b, J, point, norm } of contacts) {
      onImpact(a, b, J, point, scale(norm, -1))
      onImpact(b, a, J, point, norm)
    }
    contacts.length = 0
    for (const [s, cut] of split) breakBody(s, cut)
    split.clear()
    if (fixed.size && m.width > 400 && loose.size && looseHasBrick()) supports()
    if (pending.size) moving = true
    for (const [id, h] of pending) startBrick(id, h.cause, h.impulse, h.point)
    pending.clear()
    quiet = moving ? 0 : quiet + 1
  }
  function looseHasBrick() {
    for (const s of loose) if (s.meta.type === 'brick') return true
    return false
  }
  // Retain actual final supports for sub-step changes in dimensions during
  // slow erosion. Contacts are refreshed by the next dynamic solve.
  function bearing(s) {
    const others = []
    const patches = []
    for (const col of s.cols) world.contactPairsWith(col, (c) => others.push([col, c]))
    let best = 0,
      base = null
    for (const [col, c] of others) {
      if (!c) continue // a split removed the other collider in this final step
      const below = ledger.get(c.handle)
      if (below && below.rb.translation().y >= s.rb.translation().y) continue
      world.contactPair(col, c, (manifold, flipped) => {
        const weight = manifold.normal().y * (flipped ? 1 : -1)
        if (weight < 0.26 || !manifold.numSolverContacts()) return
        if (wrap && s.meta.type === 'brick') {
          let impulse = 0
          for (let j = 0; j < manifold.numContacts(); j++) impulse += manifold.contactImpulse(j)
          if (impulse > 0) {
            const points = []
            for (let j = 0; j < manifold.numSolverContacts(); j++) {
              const v = manifold.solverContactPoint(j)
              points.push([v.x * 1000, v.z * 1000])
            }
            patches.push({ key: below ? bodyCode(below.meta) : null, force: impulse * weight * HZ, points })
          }
        }
        // The most upright face supplies a vertical height reference.
        // It need not carry the largest reaction.
        if (weight <= best) return
        const p = manifold.solverContactPoint(0)
        const parent = below?.meta
        base = {
          height: p.y * 1000,
          parentY: below ? below.rb.translation().y * 1000 : 0,
          key: parent ? bodyCode(parent) : null,
          top:
            parent?.vertical?.[1] ??
            (below?.locked && m.elements[parent.index]?.erosion
              ? bearingHeights(m.elements[parent.index], parent.cells, snapshot(below).q, parent.offset)[1]
              : undefined),
          supportIndex: parent?.index,
          span: parent?.size[1] ?? 0,
        }
        if (!parent && m.ground?.sediment) {
          base.point = [p.x * 1000, p.z * 1000]
          base.soil = groundHeight(m.ground, ...base.point)
        }
        best = weight
      })
    }
    if (!base && s.floor) {
      const soil = groundHeight(footing, ...s.floor)
      base = { height: soil, parentY: 0, key: null, span: 0, point: s.floor, soil }
    }
    if (base && patches.length) {
      const p = s.rb.worldCom()
      base.footprint = supportFootprint(patches, [p.x * 1000, p.z * 1000], frame.years + t / YEAR)
    }
    return base
  }
  const SAMPLE = (sec) => Math.round(sec * HZ) % 2 === 0
  try {
    for (const e of m.elements) {
      if (e.kind !== 'brick' || tracking.brickYears[e.id] !== Infinity) continue
      const shape = shapeOf(e)
      if (!shape.volume || shape.size.some((x) => x < 0.02)) continue
      const pose = options.anchors?.[e.id] ?? m.anchors?.[e.id] ?? brickPose(e, e.id, seed, wrap)
      if (wrap) anchors[e.id] = pose
      const meta = {
        type: 'brick',
        index: e.id,
        part: 0,
        frac: 1,
        offset: shape.offset,
        volume: shape.volume,
        cells: null,
        initialLoss: e.loss,
        mass: e.mass,
        size: pose.size,
        impact: 0,
      }
      newBody(meta, pose, true)
    }
    const present = new Set(previous.map(bodyCode))
    function missing(key) {
      return key != null && !present.has(key) && !(key >= 0 && key % 65536 === 0 && fixed.has(key / 65536))
    }
    for (const value of previous) {
      const meta = { ...value }
      if (meta.type === 'plate' && !plateMap.has(meta.id)) continue
      const e = m.elements[meta.index]
      const releasable = e?.erosion && e.loss > 0.03 && (!meta.part || e.loss - (meta.partedLoss ?? 0) > 0.12)
      const base = meta.base
      const lost = missing(base?.key) || base?.footprint?.reactions.some((r) => r.essential && missing(r.key))
      const fracture = options.settle && releasable && weakest(e, meta)
      const settling = wrap
        ? !!(fracture || lost || (!base && options.check && meta.type === 'brick'))
        : options.settle &&
          !(base && base.key == null) &&
          (meta.type === 'brick' || meta.y > meta.size[1] * 0.6 + 10)
      const b = newBody(meta, value, false, !settling)
      if (settling) {
        mark(b)
        b.rec.wake = fracture ? 'erosion' : lost ? 'unsupported' : 'check'
      }
    }
    installGround()
    // Weathering can remove the underside of an old resting fragment
    // while the supporting object still exists. Recheck actual contacts
    // on erosion updates, independently of unrelated joint releases.
    if (wrap && options.check) {
      const lower = [...fixed.values(), ...sleeping, ...loose]
      for (const a of sleeping) {
        if (a.meta.type !== 'brick' || a.meta.base?.key == null) continue
        const p = a.rb.translation()
        const held = lower.some(
          (b) =>
            b !== a &&
            b.rb.translation().y < p.y &&
            b.cols.some((c) =>
              a.cols.some((o) => {
                const hit = c.contactCollider(o, 0.002)
                return hit && hit.normal1.y > 0.26
              }),
            ),
        )
        if (!held) wake(a, 'gap')
      }
    }
    for (const a of triggers) {
      if (a.kind === 'brick') startBrick(a.id, a.cause ?? 'weather')
      else startPlate(plateMap.get(a.id), 'weather')
    }
    // A weather-driven split also starts with the actual velocity field
    // of its parent. Gravity, not an outward animation, moves the pieces.
    if (options.settle)
      for (const s of loose) {
        const b = s.meta
        if (b.type !== 'brick') continue
        const e = m.elements[b.index]
        if (!e.erosion || e.loss < 0.03 || (e.loss - (b.partedLoss ?? 0) < 0.12 && b.part)) continue
        const cut = weakest(e, b)
        if (cut) split.set(s, cut)
      }
    const last = Math.ceil(
      HZ * (options.maxSeconds ?? (triggers.some((a) => a.kind === 'brick') ? 1.6 : 1.05)),
    )
    // A secondary failure near the end of the usual window can leave a
    // brick in free fall. Allow an extra settling window for that case.
    // Allow time for late secondary falls following a long rocking phase.
    const extra = options.maxSeconds ? 0 : HZ * (wrap ? 16 : 2)
    for (let i = 1; i <= last + extra; i++) {
      // Long lived piles can rock between competing contacts. Spend
      // extra solver iterations only on episodes still active after
      // the usual four-second extension, without adding damping to a fall.
      if (wrap && i === last + 4 * HZ + 1) world.numSolverIterations = 16
      t = i * DT
      step()
      const calm = quiet >= 12 && i > 18
      // Check the whole hull before freezing a toppled body. A rotating
      // brick can still sweep across a support with a stationary centre.
      if (calm || (i >= last && (i - last) % 12 === 0)) {
        let moving = false
        for (const s of loose) {
          const a = s.rec?.keys
          if (!a) continue
          if (wrap && s.meta.type === 'brick') {
            const velocity = s.rb.linvel()
            // Check the actual last step even if it falls between
            // recorded keys. Don't add a duplicate to the playback.
            const temporary = a[a.length - 8] !== t
            if (temporary) save(s)
            const rolling = edgeTravel(a, s.points) > restTravel
            if (temporary) a.length -= 8
            if (dot(velocity, velocity) > 0.25 ** 2 || rolling) {
              moving = true
              break
            }
          }
          if (calm) continue
          const i = a.length - 8,
            j = i - 40
          if (j < 0 || Math.hypot(a[i + 1] - a[j + 1], a[i + 2] - a[j + 2], a[i + 3] - a[j + 3]) > 5) {
            moving = true
            break
          }
        }
        if (!moving) break
        if (calm) quiet = 0
      }
    }
    const rest = Array.from(sleeping, (s) => s.meta)
    let tail = 0,
      tailId = null
    for (const s of loose) {
      if (s.rec) save(s)
      if (wrap && s.rec && s.meta.type === 'brick') {
        const distance = edgeTravel(s.rec.keys, s.points)
        if (distance > tail) {
          tail = distance
          tailId = s.meta.index + '.' + s.meta.part
        }
      }
      const item = snapshot(s)
      const e = m.elements[item.index]
      if (e?.erosion) item.vertical = bearingHeights(e, item.cells, item.q, item.offset)
      rest.push({ ...item, base: bearing(s) })
    }
    for (const item of rest) {
      if (item.base?.key != null)
        item.base.top = rest.find((b) => bodyCode(b) === item.base.key)?.vertical?.[1] ?? item.base.top
    }
    for (const rec of records) rec.keys = new Float32Array(rec.keys)
    return {
      years: frame.years,
      duration: t / YEAR,
      seconds: t,
      events,
      records,
      rest,
      quiet,
      anchors,
      tail,
      tailId,
    }
  } finally {
    queue.free()
    world.free()
  }
}
