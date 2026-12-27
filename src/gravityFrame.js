// The renderer reads the same immutable motion history for a direct seek,
// forward playback, reverse playback and slow motion. No time integration here.
import { shapeOf, bearingHeights } from './erosionShape.js'
import { groundHeight } from './masonryGround.js'
import { readBed } from './wallBed.js'
import { restrictSettlement } from './settlement.js'
import { brickPose } from './masonryMotion.js'
export const YEAR = 365 * 86400
const histories = new WeakMap()
export function installGravity(run, table) {
  histories.set(run.history, table)
}
export const gravityOf = (run) => histories.get(run.history)
export const bodyCode = (b) => (b.type === 'plate' ? -1 - b.id : b.index * 65536 + b.part)
const code = bodyCode

// Keep a fixed point in the original material reference frame as the
// mass centroid moves. A receding left face must not move the right one.
function drift(q, from, to) {
  const [x, y, z, w] = q,
    u = to[0] - from[0],
    v = to[1] - from[1],
    r = to[2] - from[2]
  const a = 2 * (y * r - z * v),
    b = 2 * (z * u - x * r),
    c = 2 * (x * v - y * u)
  return [u + w * a + y * c - z * b, v + w * b + z * a - x * c, r + w * c + x * b - y * a]
}

// A detached body weathers in the original material coordinates. Between
// contact solves, keep its bearing face at the support instead of shrinking
// about a point in mid-air.
export function weatherBody(b, m, plateLoss) {
  const plate = b.type === 'plate'
  const elem = plate ? null : m.elements[b.index]
  const loss = plate ? plateLoss[b.id] : elem.loss
  if (!plate && elem.erosion) {
    const shape = shapeOf(elem, b.cells)
    if (!shape.volume || shape.size.some((x) => x < 0.02)) return null
    const offset = shape.offset
    const d = drift(b.q, b.offset, offset)
    const vertical = bearingHeights(elem, b.cells, b.q, offset)
    // Losing an underside cell can lower the residual material. A
    // marginal cell changing shape must never jack the entire body up.
    const y = b.y + (b.vertical ? Math.min(d[1], b.vertical[0] - vertical[0]) : d[1])
    return {
      ...b,
      x: b.x + d[0],
      y,
      z: b.z + d[2],
      offset,
      vertical,
      size: shape.size,
      volume: shape.volume,
      frac: shape.frac,
      mass: elem.mass * shape.frac,
      localContact: b.localContact?.map((p, i) => p + b.offset[i] - offset[i]),
    }
  }
  if (loss >= 0.998) return null
  const factor = Math.cbrt(Math.max(0, 1 - loss))
  const ratio = plate ? factor / b.scale : (factor * elem.sy) / b.size[1]
  if (Math.abs(ratio - 1) < 1e-8) return b
  const [x, y, z, w] = b.q
  const h =
    0.5 *
    (Math.abs(2 * (x * y + w * z)) * b.size[0] +
      Math.abs(1 - 2 * (x * x + z * z)) * b.size[1] +
      Math.abs(2 * (y * z - w * x)) * b.size[2])
  return {
    ...b,
    size: b.size.map((d) => d * ratio),
    mass: b.mass * ratio ** 3,
    scale: plate ? factor : undefined,
    y: b.y + h * (ratio - 1),
    localContact: b.localContact?.map((v) => v * ratio),
  }
}
export function compact(pile, m, plateLoss) {
  const rise = new Map()
  const raw = new Map(),
    placed = new Map()
  for (const b of pile) raw.set(code(b), b)
  // Follow the measured support chain bottom-up. A resting fragment
  // follows the descending point it actually touched, including another
  // moving fragment. No new landing site is chosen between solves.
  function place(b) {
    const key = code(b)
    if (placed.has(key)) return placed.get(key)
    let part = weatherBody(b, m, plateLoss)
    placed.set(key, part)
    const a = b.base
    if (!part || !a) return part
    let h = a.height,
      py = a.parentY,
      span = a.span
    let top = a.top,
      allowance = 0
    if (a.key != null) {
      const old = raw.get(a.key)
      const p = old && place(old)
      if (p) {
        py = p.y
        span = p.size[1]
        top = p.vertical?.[1]
        allowance = rise.get(a.key) ?? 0
      } else if (
        !old &&
        a.supportIndex != null &&
        !(m.released?.[a.supportIndex] || m.elements[a.supportIndex].fall > 0)
      ) {
        const e = m.elements[a.supportIndex]
        const shape = shapeOf(e)
        py = e.y - e.drop + shape.offset[1]
        span = shape.size[1]
        top = shape.max[1] - shape.offset[1]
        // A bonded upper course can follow foundation heave after the
        // remaining mortar has compressed. Follow that solid datum too.
        if ((e.row === 0 || e.drop < 0) && e.erosion && a.top != null) {
          const anchor = brickPose(e, a.supportIndex, m.seed, true)
          py = anchor.y
          top = bearingHeights(e, null, anchor.q, anchor.offset)[1]
          allowance = Math.max(0, py + top - a.parentY - a.top)
        }
      }
      if (a.top != null && top != null) h = a.height + py - a.parentY + top - a.top
      else if (a.span) h = py + ((a.height - a.parentY) * span) / a.span
      // Only a measured rise of the solid foundation can lift a stack.
      // Do not mistake a drifting centroid or new loose cover for a jack.
      if (part.vertical) {
        h = Math.min(h, a.height + allowance)
        if (h > a.height) rise.set(key, h - a.height)
      }
    } else if (m.ground && a.point) {
      const current = groundHeight(m.ground, ...a.point)
      // Loose grains surround a resting fragment. They cannot push it up
      // from underneath. Loss of its original support can lower it.
      const change = current - (a.soil ?? 0)
      h = a.height + (m.ground.sediment ? Math.min(0, change) : change)
    }
    part = {
      ...part,
      y: part.vertical
        ? Math.max(-part.vertical[0], part.y + h - a.height)
        : h + ((b.y - a.height) * part.size[1]) / b.size[1],
      base: {
        ...a,
        height: h,
        parentY: py,
        span,
        top,
        soil: a.point
          ? m.ground?.sediment
            ? (a.soil ?? 0) + h - a.height
            : groundHeight(m.ground, ...a.point)
          : 0,
      },
    }
    placed.set(key, part)
    return part
  }
  const settled = pile.map(place).filter(Boolean)
  if (m.width > 400) restrictSettlement(settled, m, raw)
  return settled
}

function pose(record, seconds) {
  const a = record.keys
  let lo = 0,
    hi = a.length - 8
  while (hi - lo > 8) {
    const mid = 8 * Math.floor((hi + lo) / 16)
    if (a[mid] > seconds) hi = mid
    else lo = mid
  }
  const u = Math.min(1, Math.max(0, (seconds - a[lo]) / (a[hi] - a[lo] || 1)))
  const lerp = (i) => a[lo + i] * (1 - u) + u * a[hi + i]
  let dot = 0
  for (let i = 4; i < 8; i++) dot += a[lo + i] * a[hi + i]
  const q = [4, 5, 6, 7].map((i) => a[lo + i] * (1 - u) + (dot < 0 ? -u : u) * a[hi + i])
  const norm = Math.hypot(...q) || 1
  const b = { ...record.initial, x: lerp(1), y: lerp(2), z: lerp(3), q: q.map((x) => x / norm) }
  for (const hit of record.hits) if (hit.t <= seconds) Object.assign(b, hit)
  return b
}
export function attachMotion(f, table, review) {
  const m = f.masonry
  m.bodies = []
  m.plates = []
  const years = f.years + (review ? review.duration * review.fraction : 0)
  readBed(f, table.beds, years)
  m.released = Uint8Array.from(table.tracking.brickYears, (t) => (years >= t ? 1 : 0))
  m.releases = table.tracking.releases?.map((r) => (r?.years <= years ? r : null))
  m.debrisHistory = table.spent?.filter((b) => b.until <= years)
  const clip = table.clips.findLast((c) => c.years <= years)
  f.stats.impacts = 0
  f.stats.secondary = 0
  f.stats.splits = 0
  f.stats.spalls = 0
  if (!clip) return
  const sec =
    review && review.years === clip.years && review.duration === clip.duration
      ? review.fraction * clip.seconds
      : years >= clip.years + clip.duration
        ? clip.seconds
        : Math.min(clip.seconds, (years - clip.years) * YEAR)
  const active = sec < (clip.motionSeconds ?? clip.seconds) - 1e-8
  // The endpoint is still a recorded pose. A fresh settlement solve at
  // this instant would apply the loss of its supports a second time.
  const recorded = active || years <= clip.years + clip.duration
  if (recorded && clip.anchors) m.anchors = clip.anchors
  const losses = new Float32Array(m.groupCount)
  if (!active && m.groupCount) {
    const count = new Uint16Array(m.groupCount)
    for (const g of Object.values(m.coats))
      for (let i = 0; i < g.loss.length; i++) {
        const id = g.groupId[i]
        losses[id] += g.loss[i]
        count[id]++
      }
    for (let i = 0; i < losses.length; i++) losses[i] /= count[i] || 1
  }
  const seen = new Set()
  function emit(b) {
    if (!b) return
    if (b.type === 'plate') m.plates.push(b)
    else
      m.bodies.push({
        ...b,
        sinceImpact: Math.max(0, (years - b.hitYear) * YEAR) || (b.hitYear == null ? Infinity : 0),
      })
  }
  if (active) {
    for (const r of clip.records) {
      seen.add(code(r.initial))
      if (sec < r.start && r.prior) emit(r.initial)
      if (sec >= r.start && sec < r.end) emit(pose(r, sec))
    }
  }
  for (const b of recorded ? clip.rest : compact(clip.rest, m, losses)) {
    if (!seen.has(code(b))) emit(b)
  }
  const stats = f.stats
  Object.assign(stats, clip.before)
  for (const e of clip.events) if (e.t <= sec) countImpact(stats, e)
  m.contactEvents = clip.events.filter((e) => e.t <= sec && e.type !== 'release')
  m.elapsed = sec
}
export function countImpact(stats, e) {
  if (e.type === 'hit') stats.impacts++
  if (e.type === 'split') stats.splits++
  if (e.type === 'spall') stats.spalls++
  if (e.type === 'release' && e.cause === 'impact') stats.secondary++
}

export function gravitySample(run, years, review, table = gravityOf(run)) {
  const s = run.at(years)
  const f = s.model.sample(years, s.dose, s.start, review, table?.tracking)
  if (table) attachMotion(f, table, review)
  return f
}
