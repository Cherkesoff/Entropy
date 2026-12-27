// Quasi-static contact resultants before impact. Coordinates in mm, mass in
// kg, area in mm², strengths in MPa = N/mm² and separation work in joules.
// Illustrative effective parameters for mixed opening/shear, not a design check.
import { bearingInterval } from './jointLoss.js'
import { shapeOf } from './erosionShape.js'
import { ceramicDensity, binderDensity } from './wallMass.js'
const G = 9.81
const recipes = {
  lime: { density: binderDensity('lime'), compression: 0.73, traction: 0.075, work: 0.03 },
  cement: { density: binderDensity('cement'), compression: 2.25, traction: 0.18, work: 0.07 },
}
const sat = (n) => Math.min(1, Math.max(0, n))
const left = (b) => Math.cbrt(sat(1 - b.loss))
const released = (b, moment) => b.fallYear <= moment || b.loss >= 0.998

// Preserve the climate model's reference load and eccentricity criterion.
// A disappeared contact can be omitted by the physical event scheduler.
// There is no prescribed delay or secondary failure in this test.
export function exhaustedSupport(b, recipe, age, remains, bond, lowerRemaining, absent, meshAt) {
  if (!(remains > 0)) return true
  const strength = recipes[recipe].compression * Math.exp(-4.2 * age)
  const deadLoad = b.sx * b.sz * (440 - b.row * 75) * 1.8e-6 * G
  let spanTotal = 0,
    wear = 0
  for (const contact of b.contacts) {
    if (absent && absent(contact.id)) continue
    spanTotal += contact.hi - contact.lo
    wear = Math.max(wear, 1 - lowerRemaining(contact.id))
  }
  if (spanTotal * b.sz * remains * strength < deadLoad) return true
  // The repeated root search initially needs only the nominal footprint.
  // Introduce the detailed boundary smoothly as erosion becomes significant.
  const factor = meshAt ? sat((Math.max(wear, 1 - lowerRemaining(b.id)) - 0.02) / 0.02) : 0
  const upper = factor ? meshAt(b.id) : null
  let centre = b.x + b.eccentricity,
    centreZ = 0
  if (upper?.erosion) {
    const { nx, ny, nz, solid } = upper.erosion
    let m = 0,
      x = 0,
      z = 0
    for (let i = 0; i < solid.length; i++) {
      m += solid[i]
      x += ((i % nx) + 0.5) * solid[i]
      z += (Math.floor(i / (nx * ny)) + 0.5) * solid[i]
    }
    if (!m) return true
    centre += (x / (nx * m) - 0.5) * b.sx * factor
    centreZ = (z / (nz * m) - 0.5) * b.sz * factor
  }
  let capacity = 0,
    lo = Infinity,
    hi = -Infinity,
    zlo = Infinity,
    zhi = -Infinity
  for (const contact of b.contacts) {
    if (absent && absent(contact.id)) continue
    const mid = 0.5 * (contact.hi + contact.lo)
    const span = (contact.hi - contact.lo) * Math.sqrt(lowerRemaining(contact.id) * remains)
    let area = span * b.sz,
      a = mid - span / 2,
      d = mid + span / 2
    let back = -b.sz / 2,
      front = b.sz / 2
    if (upper?.erosion) {
      const patch = bearingInterval(contact, upper, meshAt(contact.id))
      const retreat = Math.sqrt(remains)
      area += factor * (patch.area * retreat - area)
      a += factor * (patch.centreX + retreat * (patch.lo - patch.centreX) - a)
      d += factor * (patch.centreX + retreat * (patch.hi - patch.centreX) - d)
      back += factor * (patch.zlo - back)
      front += factor * (patch.zhi - front)
    }
    if (area < 0.1 * b.sz) continue
    capacity += area * remains * strength
    lo = Math.min(lo, a)
    hi = Math.max(hi, d)
    zlo = Math.min(zlo, back)
    zhi = Math.max(zhi, front)
  }
  const bridge = 0.16 * b.sx * bond
  return (
    capacity < deadLoad ||
    centre < lo - bridge ||
    centre > hi + bridge ||
    centreZ < zlo - bridge ||
    centreZ > zhi + bridge
  )
}

function strength(joint, recipe) {
  // Absorbed water adds dead load and reduces residual tensile transfer.
  // Age and loss are irreversible. Drying can restore only the moisture term.
  const wet = sat(joint.water)
  const retention = (1 - 0.36 * wet) * (1 - 0.22 * joint.ice)
  const quality = joint.adhesion * retention
  return {
    compression: recipe.compression * Math.exp(-4.2 * joint.exposure) * (1 - 0.15 * wet),
    traction: recipe.traction * quality,
    work: recipe.work * quality * (1 - 0.4 * joint.damage),
    quality,
  }
}

function assign(area, properties, out) {
  out.bearing = area
  out.capacityN = area * properties.compression
  out.bondN = area * properties.traction
  // N/mm × mm² gives N·mm. Convert the resulting work to joules.
  out.bondEnergy = area * properties.work * 0.001
}

export function contactLoads(layout, result, mortar, moment, plasterLoads) {
  const { brickCount } = layout
  const recipe = recipes[mortar]
  const moments = new Float64Array(brickCount)
  const momentsZ = new Float64Array(brickCount)
  for (const b of result) {
    const density = b.kind === 'brick' ? ceramicDensity : recipe.density
    const shape = b.erosion ? shapeOf(b) : null
    const volume = shape ? shape.volume : b.sx * b.sy * b.sz * (1 - b.loss)
    b.mass = volume * 1e-9 * (density + 1000 * b.porosity * b.water)
    b.loadN = b.bearing = b.bondN = b.bondEnergy = b.capacityN = b.reliability = 0
    b.resultantX = b.x + (shape?.offset[0] ?? 0)
    b.resultantZ = shape?.offset[2] ?? 0
    if (b.kind !== 'brick' || released(b, moment)) continue
    b.loadN = b.mass * G
    moments[b.id] = (b.resultantX + b.eccentricity) * b.loadN
    momentsZ[b.id] = b.resultantZ * b.loadN
  }
  function apply(id, force, point, z = 0) {
    const b = result[id]
    b.loadN += force
    moments[id] += point * force
    momentsZ[id] += z * force
  }
  for (let i = 0; i < result.length; i++) {
    const joint = result[i]
    if (released(joint, moment)) continue
    const coat = plasterLoads?.[i] ?? 0
    if (i < brickCount) {
      if (coat) apply(i, G * coat, joint.x)
      continue
    }
    const a = result[joint.owners[0]]
    if (released(a, moment)) continue
    const weight = G * (joint.mass + coat)
    if (!joint.vertical) {
      // The surviving mortar can be offset to one side of the upper brick.
      apply(a.id, G * joint.mass, joint.mortarCentreX)
      if (coat) apply(a.id, G * coat, joint.x)
      continue
    }
    const b = result[joint.owners[1]]
    if (released(b, moment)) continue
    apply(a.id, weight / 2, joint.x)
    apply(b.id, weight / 2, joint.x)
    const properties = strength(joint, recipe)
    const span = a.erosion && b.erosion ? 1 : Math.min(left(a), left(b)) ** 2
    const area = joint.sy * joint.sz * span * (1 - joint.loss)
    assign(area, properties, joint)
    joint.loadN = weight
    joint.reliability = (properties.quality * area) / (joint.sy * joint.sz)
  }

  // Rows are stored bottom-up, so all forces arriving from above are known at
  // each step of this reverse pass. Split two reactions by moment equilibrium.
  for (let i = brickCount - 1; i >= 0; i--) {
    const b = result[i]
    if (b.loadN > 0) b.resultantX = moments[i] / b.loadN
    if (b.loadN > 0) b.resultantZ = momentsZ[i] / b.loadN
    const active = !released(b, moment)
    if (b.bed < 0) {
      if (active) {
        b.bearing = b.groundBearing ?? b.sx * b.sz * left(b) ** 2
        b.capacityN = (b.groundPressure ?? 0.3) * b.bearing
        b.reliability = sat(b.capacityN / Math.max(1e-9, b.loadN))
      }
      continue
    }
    const joint = result[b.bed]
    const properties = strength(joint, recipe)
    const available = active && !released(joint, moment)
    let first, second
    for (const s of b.contacts) {
      const lower = result[s.id]
      const patch = bearingInterval(s, b, lower)
      const area = available && !released(lower, moment) ? patch.area : 0
      s.centreX = patch.centreX
      s.centreZ = patch.centreZ
      s.supportLo = area ? patch.lo : s.centreX
      s.supportHi = area ? patch.hi : s.centreX
      s.loadN = 0
      // Other supports have independent spans. Their loss must not reduce
      // the residual strength or depth of this contact a second time.
      assign(area * (1 - joint.localLoss), properties, s)
      s.reliability = (properties.quality * s.bearing) / ((s.hi - s.lo) * b.sz)
      b.bearing += s.bearing
      if (s.bearing > 0) {
        if (first) second = s
        else first = s
      }
    }
    assign(b.bearing, properties, b)
    assign(b.bearing, properties, joint)
    joint.resultantX = b.resultantX
    joint.loadN = b.loadN
    if (!first) continue
    const last = second || first
    const bridge = 0.16 * b.sx * properties.quality
    const margin = Math.min(b.resultantX - first.supportLo, last.supportHi - b.resultantX) + bridge
    const reliability = sat(margin / (0.25 * b.sx)) * sat(b.capacityN / Math.max(b.loadN, 1e-9))
    b.reliability = joint.reliability = reliability * properties.quality * sat(b.bearing / (b.sx * b.sz))
    if (second) {
      const share = sat((second.centreX - b.resultantX) / (second.centreX - first.centreX))
      first.loadN = b.loadN * share
      second.loadN = b.loadN - first.loadN
      apply(second.id, second.loadN, second.centreX, second.centreZ)
    } else first.loadN = b.loadN
    apply(first.id, first.loadN, second ? first.centreX : b.resultantX, second ? first.centreZ : b.resultantZ)
  }
}
