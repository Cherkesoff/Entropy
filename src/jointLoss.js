// Lengths are in material coordinates (mm); dates are in 365-day years.
// A disturbed mortar strip disintegrates over a short fraction of the fall.
// This changes its inventory, never the rigid-body release schedule.
import { cellBoxes } from './erosionShape.js'
export const JOINT_RELEASE = 0.1 / (365 * 86400)

const sat = (x) => Math.min(1, Math.max(0, x))
function remainder(t) {
  const x = sat(t)
  return 1 - x * x * (3 - 2 * x)
}
const scale = (b) => Math.cbrt(sat(1 - b.loss))
const survives = (time, date) => (time >= date + JOINT_RELEASE ? 0 : remainder((time - date) / JOINT_RELEASE))

// Integrate overlapping bottom/top faces on the original cell lattice.
// The two X pitches can differ across a half-brick joint. Solid fractions
// determine surviving area, while geometry supplies local skin elevations.
export function bearingPatches(s, upper, lower, visit) {
  const u = upper.erosion,
    l = lower.erosion
  const wu = upper.sx / u.nx,
    wl = lower.sx / l.nx
  const u0 = upper.x - upper.sx / 2,
    l0 = lower.x - lower.sx / 2
  const dz = upper.sz / u.nz
  const ub = visit ? cellBoxes(upper) : null,
    lb = visit ? cellBoxes(lower) : null
  let area = 0,
    mx = 0,
    mz = 0
  let lo = Infinity,
    hi = -Infinity,
    zlo = Infinity,
    zhi = -Infinity
  for (let a = 0, b = 0; a < u.nx && b < l.nx; ) {
    const ax = u0 + (a + 1) * wu,
      bx = l0 + (b + 1) * wl
    const x0 = Math.max(s.lo, ax - wu, bx - wl),
      x1 = Math.min(s.hi, ax, bx)
    if (x1 > x0 + 1e-8) {
      const x = (x0 + x1) / 2
      for (let j = 0; j < u.nz; j++) {
        const i = a + u.nx * u.ny * j,
          k = b + l.nx * (l.ny * (j + 1) - 1)
        const contact = sat((Math.min(u.solid[i], l.solid[k]) - 0.015) / 0.97)
        if (!contact) continue
        const w = (x1 - x0) * dz * contact
        const z = (j + 0.5) * dz - upper.sz / 2
        area += w
        mx += w * x
        mz += w * z
        lo = Math.min(lo, x0)
        hi = Math.max(hi, x1)
        zlo = Math.min(zlo, z - dz / 2)
        zhi = Math.max(zhi, z + dz / 2)
        if (visit) visit(x, z, w, ub[6 * i + 1] - ub[6 * i + 4], lb[6 * k + 1] + lb[6 * k + 4])
      }
    }
    if (ax <= bx) a++
    if (bx <= ax) b++
  }
  const middle = (s.lo + s.hi) / 2
  if (!area) return { lo: middle, hi: middle, zlo: 0, zhi: 0, area: 0, centreX: middle, centreZ: 0 }
  return { lo, hi, zlo, zhi, area, centreX: mx / area, centreZ: mz / area }
}

// Same horizontal interval used by the mechanical contact calculation.
export function bearingInterval(s, upper, lower) {
  if (upper.erosion && lower.erosion) return bearingPatches(s, upper, lower)
  const a = upper.sx * scale(upper) * 0.5
  const b = lower.sx * scale(lower) * 0.5
  const lo = Math.max(s.lo, upper.x - a, lower.x - b)
  const hi = Math.min(s.hi, upper.x + a, lower.x + b)
  const area = Math.max(0, hi - lo) * upper.sz * Math.min(scale(upper), scale(lower))
  return { lo, hi, area, centreX: (lo + hi) / 2, centreZ: 0, zlo: -upper.sz / 2, zhi: upper.sz / 2 }
}

// The first absolute moment of lost material is a monotone proxy for the
// cumulative shear displacement at a head joint. It preserves previous
// damage when opposite flanks erode later and the mass centre moves back.
function shearBudget(b) {
  const { solid, nx } = b.erosion
  let first = 0
  for (let i = 0; i < solid.length; i++) {
    first += Math.abs(((i % nx) + 0.5) / nx - 0.5) * (1 - solid[i])
  }
  return (first * b.sx) / solid.length
}

// Loss of opposing end faces opens a head joint locally. A wide continuous
// separation also breaks the remaining isolated bridges of paste.
function headContact(a, b, joint) {
  const u = a.erosion,
    v = b.erosion
  const dx = a.sx / u.nx,
    ex = b.sx / v.nx
  const count = u.ny * u.nz
  let gap = 0,
    retained = 0
  for (let i = 0; i < count; i++) {
    const opening = dx * (1 - u.solid[u.nx * (i + 1) - 1]) + ex * (1 - v.solid[v.nx * i])
    gap += opening
    retained += remainder((opening - 0.03 * joint.sx) / (0.17 * joint.sx))
  }
  gap = Math.hypot(gap / count, 0.72 * (shearBudget(a) + shearBudget(b)))
  return { gap, retained: (retained / count) * remainder((gap / joint.sx - 0.135) / 0.065) }
}

// e.localLoss already includes the owner's release curve. Divide the faster
// collapse by that factor to avoid counting the same detached material twice.
export function jointLoss(e, bricks, time, date, fall, localLoss, output = null) {
  const owner = bricks[e.owners[0]]
  const own = remainder(fall)
  const removal = (when) => (own > 0 ? sat(survives(time, when) / own) : 0)
  let retained = 0,
    gap = 0,
    centreX = e.x
  if (e.vertical) {
    // Bridge only sub-millimetre roughness. The two faces retreat monotonically
    // as the bricks erode, so once released the joint never reappears.
    const other = bricks[e.owners[1]]
    if (owner.erosion && other.erosion) {
      const state = headContact(owner, other, e)
      gap = state.gap
      retained = state.retained * removal(date)
    } else {
      gap = (owner.sx * (1 - scale(owner)) + other.sx * (1 - scale(other))) * 0.5
      retained = remainder((gap - 0.03 * e.sx) / (0.17 * e.sx)) * removal(date)
    }
  } else {
    // Partition the entire original bed, including the narrow head-joint
    // gaps. Each overlap retains its own share of the adjacent mortar.
    const contacts = owner.contacts
    let width = 0,
      moment = 0
    for (let k = 0; k < contacts.length; k++) {
      const s = contacts[k],
        lower = bricks[s.id]
      const start = k ? 0.5 * (contacts[k - 1].hi + s.lo) : e.x - e.sx / 2
      const end = k + 1 < contacts.length ? 0.5 * (s.hi + contacts[k + 1].lo) : e.x + e.sx / 2
      const patch = bearingInterval(s, owner, lower)
      const { lo, hi } = patch
      let ratio =
        owner.erosion && lower.erosion
          ? sat(patch.area / ((s.hi - s.lo) * owner.sz))
          : sat((hi - lo) / (s.hi - s.lo))
      if (ratio > 1 - 1e-12) ratio = 1
      const gone = remainder((Math.max(owner.loss, lower.loss) - 0.985) / 0.013)
      const live = ratio * gone * removal(Math.min(date, lower.fallYear))
      const span = (end - start) * live
      width += span
      if (output) {
        const centroid = patch.centreX + 0.5 * (end - s.hi - (s.lo - start)) * ratio
        const centre = Math.max(start + span / 2, Math.min(end - span / 2, centroid))
        s.mortarLo = centre - span / 2
        s.mortarHi = centre + span / 2
        s.retainedSpan = live
        moment += centre * span
      }
    }
    retained = sat(width / e.sx)
    if (retained > 1 - 1e-12) retained = 1
    if (output && width > 0) centreX = moment / width
  }
  if (output) {
    output.gap = gap
    output.mortarCentreX = centreX
    output.localLoss = localLoss
    output.retainedSpan = retained
  }
  return 1 - (1 - localLoss) * retained
}
