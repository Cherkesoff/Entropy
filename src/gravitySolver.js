import R from '@dimforge/rapier3d-deterministic-compat'
import { Experiment } from './experiment.js'
import { simulate, YEAR } from './rigidEpisode.js'
import { plasterBodies } from './plasterBodies.js'
import { compact, countImpact, bodyCode } from './gravityFrame.js'
import { brickPose } from './masonryMotion.js'
import { groundHeight } from './masonryGround.js'
import { weakest } from './erosionSplit.js'
import { wallHistory } from './wallHistory.js'
import { scheduleRunout } from './wallBed.js'

// Project a settled orientation back into the original six material faces.
// Check each face for a neighbour, an exposed sky direction or the local
// ground. A group of fragments inherits the volume-weighted exposure.
function expose(tracking, m, rest, years) {
  if (m.width < 400) return
  const all = rest.filter((b) => b.type === 'brick')
  const totals = new Map()
  const grid = m.ground
  const bed = grid?.sediment
  const blanket = bed && {
    ...grid,
    heights: Float32Array.from(grid.base, (z, i) => z + bed.depth[i] + bed.obstacle[i]),
  }
  for (let i = 0; i < m.brickCount; i++)
    if (!Number.isFinite(tracking.brickYears[i])) {
      const e = m.elements[i]
      if (e.loss < 0.998) all.push({ ...brickPose(e, i, m.seed, true), index: i, attached: true })
    }
  for (const body of all) {
    const [x, y, z, w] = body.q
    body.axes = [
      [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
      [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
      [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
    ]
  }
  for (const b of all) {
    // Sample the mantle outside each face. Original ground contact alone
    // should not register as sediment cover. The base course can be buried
    // even while its mortar is intact.
    if (b.attached && (!bed || b.y - b.size[1] / 2 > grid.amplitude + 10)) continue
    const volume = b.attached ? b.size[0] * b.size[1] * b.size[2] : b.volume
    if (!(volume > 0)) continue
    let a = totals.get(b.index)
    if (!a) {
      a = new Float64Array(9)
      totals.set(b.index, a)
    }
    for (let d = 0; d < 6; d++) {
      const axis = d >> 1,
        sign = d & 1 ? 1 : -1
      const ray = b.axes[axis]
      const r = sign * (b.size[axis] * 0.5 + 7)
      const x = b.x + r * ray[0],
        y = b.y + r * ray[1],
        z = b.z + r * ray[2]
      let factor = 0.93 + 0.58 * ray[1] * sign
      if (y < groundHeight(m.ground, x, z) + 3) factor = 1.38
      else
        for (const near of all) {
          if (near === b) continue
          let inside = true
          for (let i = 0; i < 3; i++) {
            const n = near.axes[i]
            if (
              Math.abs((x - near.x) * n[0] + (y - near.y) * n[1] + (z - near.z) * n[2]) >
              near.size[i] * 0.5 + 1
            ) {
              inside = false
              break
            }
          }
          if (inside) {
            factor = 0.12
            break
          }
        }
      if (bed) {
        const depth = groundHeight(blanket, x, z)
        const cover = Math.min(1, Math.max(0, (depth - Math.max(9, y)) / 32))
        const area = b.size[(axis + 1) % 3] * b.size[(axis + 2) % 3]
        a[7] += area * cover
        a[8] += area
      }
      a[d] += factor * volume
    }
    a[6] += volume
  }
  for (const b of all) delete b.axes
  for (const [index, a] of totals) {
    if (!(a[6] > 0)) continue
    const list = tracking.faces[index]
    const cover = a[8] ? Math.round((20 * a[7]) / a[8]) / 20 : 0
    const attached = tracking.brickYears[index] > years
    if (attached && !cover && !list.length) continue
    const weights = attached ? [] : Array.from(a.subarray(0, 6), (n) => Math.round((10 * n) / a[6]) / 10)
    if (
      !list.length ||
      weights.length !== list.at(-1).weights.length ||
      weights.some((w, j) => Math.abs(w - list.at(-1).weights[j]) > 0.19) ||
      Math.abs(cover - list.at(-1).cover) >= 0.09
    )
      list.push({ years, weights, cover })
  }
}

let boot
export function prepareEngine() {
  return (boot ??= R.init())
}
function restore(history) {
  let run
  for (const s of history) {
    if (!run) run = new Experiment(s.config)
    else run.change(s.start, s.config)
  }
  return run
}
function blank(n) {
  return new Float64Array(n).fill(Infinity)
}

function summarize(clip) {
  const change = clip.events.find((e) => e.type === 'release' || e.type === 'peel')
  const bricks = clip.events.filter((e) => e.type === 'release')
  const broken = clip.events.filter((e) => e.type === 'split').length
  const spalls = clip.events.filter((e) => e.type === 'spall')
  const hits = clip.events.filter((e) => e.type === 'hit')
  const secondary = bricks.filter((e) => e.cause === 'impact').length
  const moved = clip.records
    .filter((r) => r.initial.type === 'brick')
    .map((r) => {
      const a = r.keys,
        from = r.initial,
        i = a.length - 8
      return {
        index: from.index,
        z: a[i + 3],
        drop: Math.hypot(a[i + 1] - from.x, a[i + 2] - from.y, a[i + 3] - from.z),
      }
    })
    .sort((a, b) => b.drop - a.drop)[0]
  const isBrick = bricks.length || (!change && moved)
  let name =
    bricks.length > 1
      ? 'Обрушение кладки'
      : bricks.length
        ? 'Потеря опоры'
        : isBrick
          ? 'Смещение обломков'
          : 'Отслоение штукатурки'
  if (broken) name = 'Раскол при ударе'
  if (secondary) name = 'Обвал от удара'
  const split = clip.events.find((e) => e.type === 'split')
  if (spalls.length && !broken && !secondary) name = 'Разрушение от выветривания'
  return {
    years: clip.years,
    duration: clip.duration,
    kind: isBrick || split ? 'brick' : 'plaster',
    id: bricks[0]?.index ?? split?.index ?? spalls[0]?.index ?? change?.cell ?? moved?.index,
    face: change?.face,
    travel: moved?.drop ?? 0,
    focusIndex: moved?.index,
    focusZ: moved?.z,
    name,
    bricks: bricks.length,
    broken,
    spalls: spalls.length,
    secondary,
    hits: hits.length,
    timeline: clip.events
      .filter((e) => e.type === 'hit' || e.type === 'split' || e.cause === 'impact' || e.type === 'spall')
      .map((e) => [e.t, e.type]),
    peak: Math.max(0, ...hits.map((h) => h.energy)),
  }
}

export async function buildGravity(history, onProgress = () => {}) {
  await prepareEngine()
  const run = restore(history)
  const last = run.history.at(-1),
    model = last.model
  const plan = model.physicsSchedule(last.dose, last.start)
  const initial = run.at(0).model.sample(0).masonry
  const tracking = {
    brickYears: blank(initial.brickCount),
    plateYears: blank(initial.groupCount),
    faces: Array.from({ length: initial.brickCount }, () => []),
    releases: [],
  }
  const spent = []
  const sediment = initial.ground ? wallHistory(run, initial, tracking) : null
  const clips = [],
    count = { impacts: 0, splits: 0, secondary: 0, spalls: 0 }
  const when = blank(initial.brickCount)
  const detached = blank(initial.groupCount)
  for (const trigger of plan.roots) {
    if (trigger.kind === 'brick') when[trigger.id] = trigger.years
    else detached[trigger.id] = trigger.years
  }
  const lastPossible = initial.brickCount + initial.groupCount
  let prior = [],
    progress = 0,
    after = 0,
    check = plan.erosionDate(0, detached, new Set(), tracking)
  for (let turn = 0; turn < lastPossible + 140; turn++) {
    let years = Math.min(...when, ...detached, check)
    if (!Number.isFinite(years) || years > 50000) break
    years = Math.max(after, years)
    const triggers = []
    for (let i = 0; i < when.length; i++) {
      if (when[i] <= years) {
        triggers.push({ kind: 'brick', id: i, cause: when[i] <= after ? 'support' : 'weather' })
        when[i] = Infinity
      }
    }
    for (let i = 0; i < detached.length; i++) {
      if (detached[i] <= years) {
        triggers.push({ kind: 'plaster', id: i })
        detached[i] = Infinity
      }
    }
    const s = run.at(years),
      f = s.model.sample(years, s.dose, s.start, null, tracking)
    f.ground = s.config.ground
    sediment?.advance(f, prior)
    const m = f.masonry,
      plates = plasterBodies(m)
    const losses = new Float32Array(m.groupCount)
    for (const a of plates) losses[a.id] = a.loss
    const before = years === after && prior.length ? prior : compact(prior, m, losses)
    if (before.length < prior.length) {
      const remain = new Set(before.map(bodyCode))
      for (const b of prior)
        if (b.type === 'brick' && !remain.has(bodyCode(b))) spent.push({ ...b, until: years })
    }
    const inspect = years >= check
    const settle = inspect || triggers.some((e) => e.kind === 'brick')
    if (years >= check) {
      // Even if its bed is sound, a unit can break across a neck of
      // remaining material. The detached patch and the core are both
      // simulated, so the latter may continue to bear its old load.
      for (let j = 0; j < m.brickCount; j++) {
        const e = m.elements[j]
        if (
          e.loss < 0.03 ||
          tracking.brickYears[j] !== Infinity ||
          triggers.some((t) => t.kind === 'brick' && t.id === j)
        )
          continue
        if (weakest(e, { part: 0, cells: null })) {
          triggers.push({ kind: 'brick', id: j, cause: 'erosion' })
          when[j] = Infinity
        }
      }
    }
    if (settle) check = Infinity
    if (!before.length && !triggers.length) {
      prior = []
      check = plan.erosionDate(years, detached, new Set(), tracking)
      continue
    }
    // A chain reaction may be recorded as several contiguous solves.
    // Keep the remaining bonded bricks in world space across that seam.
    // Re-seating a course on the reduced support map at the same instant
    // can put the next released unit inside the piece it just landed on.
    const anchors = years === after ? clips.at(-1)?.anchors : undefined
    const clip = simulate(f, plates, triggers, tracking, before, { settle, anchors, check: inspect })
    const release = clip.events.some((e) => e.type === 'release')
    if (!clip.events.length && !settle) continue
    after = years + clip.duration
    clip.before = { ...count }
    for (const event of clip.events) countImpact(count, event)
    clips.push(clip)
    prior = clip.rest
    sediment?.afterImpact(clip, prior)
    expose(tracking, m, prior, after)
    if (release || settle) {
      for (let j = 0; j < detached.length; j++)
        if (tracking.plateYears[j] !== Infinity) detached[j] = Infinity
      const oxide = Float64Array.from(detached, (v, i) => Math.min(v, tracking.plateYears[i]))
      if (release)
        for (let j = 0; j < when.length; j++)
          when[j] = plan.failureDate(j, tracking.brickYears, after, oxide, tracking.faces)
      const supports = new Set(prior.map((b) => b.base?.supportIndex).filter((x) => x != null))
      for (const b of prior)
        for (const r of b.base?.footprint?.reactions ?? [])
          if (r.essential && r.key != null && r.key >= 0) supports.add(Math.floor(r.key / 65536))
      check = plan.erosionDate(after, oxide, supports, tracking)
    }
    const p = Math.min(0.99, (turn + 1) / (lastPossible + (initial.brickCount > 1 ? 18 : 0)))
    if (p - progress > 0.025) {
      onProgress(p)
      progress = p
    }
  }
  sediment?.finish(prior)
  if (initial.width > 400) scheduleRunout(sediment?.beds, clips)
  const motion = []
  for (const c of clips) {
    const e = summarize(c),
      last = motion.at(-1)
    if (
      !c.events.some(
        (a) => a.type === 'release' || a.type === 'peel' || a.type === 'split' || a.type === 'spall',
      ) &&
      e.travel < 35
    )
      continue
    if (
      last &&
      e.kind === 'brick' &&
      last.kind === 'brick' &&
      Math.abs(e.years - last.years - last.duration) * YEAR < 0.001
    ) {
      last.timeline.push(...e.timeline.map(([t, type]) => [(e.years - last.years) * YEAR + t, type]))
      last.duration = e.years - last.years + e.duration
      for (const field of ['bricks', 'hits', 'secondary', 'broken', 'spalls']) last[field] += e[field]
      last.peak = Math.max(last.peak, e.peak)
      if (e.travel > last.travel) {
        last.travel = e.travel
        last.focusIndex = e.focusIndex
        last.focusZ = e.focusZ
      }
      last.name = last.secondary
        ? 'Обвал от удара'
        : last.broken
          ? 'Раскол при ударе'
          : last.spalls
            ? 'Разрушение от выветривания'
            : 'Обрушение кладки'
    } else motion.push(e)
  }
  const peeling = motion.filter((e) => e.kind === 'plaster')
  // Only reduce marker density. All physical releases remain in the history.
  const front = peeling.find((e) => e.face === 'front')
  const markers = motion.filter(
    (e) =>
      e.kind === 'brick' ||
      peeling.length <= 10 ||
      e === front ||
      e === peeling.at(-1) ||
      peeling.indexOf(e) % Math.ceil(peeling.length / 9) === 0,
  )
  if (peeling.length) peeling[0].name = 'Первое отслоение штукатурки'
  const ordinary = model.milestones(last.dose, last.start, tracking).filter((e) => !e.duration)
  const events = [...markers, ...ordinary].sort((a, b) => a.years - b.years)
  onProgress(1)
  return { tracking, clips, events, summary: count, spent, beds: sediment?.beds }
}
