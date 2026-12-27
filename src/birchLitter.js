import { sedimentState } from './sediment.js'
import { birchCohesion, birchColonization, birchIce, birchDimensions } from './birchModel.js'

// The history has no dependency on camera frames or future fractures.
// Organic matter in the footprint holds moisture near the underside.
// Estimate the extra rot dose in widening time slices split at climate edits.
const records = new WeakMap()
const boundary = 13
const influence = Float32Array.from({ length: boundary }, (_, i) => Math.exp(-i / 3.2))
export function woodContact(i) {
  return influence[Math.floor(i / 50) % boundary]
}
function node(run, t, integral) {
  const s = run.at(t),
    c = s.config
  const wet = c.ground === 'stone' ? 0 : (Math.min(1, c.rain / 800) * c.humidity) / 100
  let stock = 0,
    rate = 0
  if (t > 0 && wet > 0) {
    // Use the uncorrected weathering inventory. The feedback affects bond
    // strength, never adds a second loss of dry mass to the same cell.
    const frame = s.model.sample(t, s.dose, s.start)
    frame.material = 'birch'
    const soil = sedimentState(run, frame).totals.soil
    stock = (wet * soil) / (0.07 + soil)
    if (stock > 0) {
      const rot = s.model.dose(1).rot
      for (let i = 0; i < rot.length; i++) rate += rot[i]
      rate *= (0.65 * stock) / rot.length
    }
  }
  return { time: t, integral, rate, stock }
}
export function litter(run, t) {
  let a = records.get(run.history)
  if (!a) records.set(run.history, (a = [node(run, 0, 0)]))
  let p = a.at(-1)
  while (p.time < t) {
    const branch = run.history.find((s) => s.start > p.time)?.start ?? Infinity
    const end = Math.min(branch, p.time * 1.6 + 3)
    if (end > t) break
    p = node(run, end, p.integral + p.rate * (end - p.time))
    a.push(p)
  }
  if (p.time > t) p = a.findLast((p) => p.time <= t)
  return { stock: p.stock, rate: p.rate, dose: p.integral + (t - p.time) * p.rate }
}
export function dampWood(run, f) {
  const h = litter(run, f.years)
  if (!(h.dose > 0 || h.stock > 0)) return
  const { temp, water, ice, colonization, strength, loss } = f.fields
  let count = 0,
    s = 0,
    d = 0,
    w = 0,
    b = 0,
    cold = 0
  for (let i = 0; i < loss.length; i++) {
    if (loss[i] >= 0.5) continue
    count++
    const a = woodContact(i)
    const rot = -Math.log1p(-colonization[i]) / 3.2
    if (h.dose > 0 && Number.isFinite(rot)) {
      const retained = rot + a * h.dose
      d += colonization[i] = birchColonization(retained)
      s += strength[i] = birchCohesion(retained)
    } else {
      d += colonization[i]
      s += strength[i]
    }
    const add = 0.28 * h.stock * a * Math.max(0, 0.65 - water[i])
    if (add > 0) {
      const unfrozen = water[i]
      water[i] += add
      ice[i] += birchIce(temp[i], water[i]) - birchIce(temp[i], unfrozen)
    }
    w += water[i]
    cold += ice[i]
    b += Math.min(water[i], 0.3)
  }
  if (count)
    Object.assign(
      f.stats,
      { water: w / count, ice: cold / count, strength: s / count, colonization: d / count },
      birchDimensions(f.stats.temp, b / count),
    )
}
