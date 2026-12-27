import { createModel, DEFAULT_SEED, presets } from './model.js'
import { gravityOf } from './gravityFrame.js'
import { masonryLayout } from './masonryLayout.js'
import { masonryClimate, frozenFraction, clock } from './masonryClimate.js'
import { contactLoads, exhaustedSupport } from './masonryBonds.js'
import { jointLoss } from './jointLoss.js'
import { brickErosion } from './brickErosion.js'
import { settleSupports } from './masonryGround.js'
import { coatDensity } from './wallMass.js'

const SECOND = 1 / (365 * 86400)
export const MASONRY_FALL_DURATION = 0.6 * SECOND
const LIMIT = 50000
const sat = (x) => Math.max(0, Math.min(1, x))
const smooth = (a, b, x) => {
  const u = sat((x - a) / (b - a))
  return u * u * (3 - 2 * u)
}

export function createMasonryModel(config) {
  const c = { ...presets[0], seed: DEFAULT_SEED, ...config }
  c.mortar = c.mortar === 'cement' ? 'cement' : 'lime'
  if (c.plaster !== 'lime' && c.plaster !== 'cement') c.plaster = c.material === 'plastered' ? 'lime' : 'none'
  const brick = createModel({ ...c, material: 'brick' })
  return solver(c, brick)
}

const eventCache = new WeakMap()
export function masonryEvents(run) {
  const table = gravityOf(run)
  if (table) return table.events
  if (!eventCache.has(run.history)) {
    const last = run.history.at(-1)
    eventCache.set(run.history, last.model.milestones(last.dose, last.start))
  }
  return eventCache.get(run.history)
}

// A branch records only irreversible exposure and the compact curves needed
// to recover earlier failure dates. No thermal grids are retained by a fork.
function exposure(section, t, i) {
  const { profile, start, n, base } = section
  return base[i] + Math.max(0, clock(profile, n, t, i) - clock(profile, n, start, i))
}
function firstCrossing(condition, after = 0) {
  if (!condition(LIMIT)) return Infinity
  if (condition(after)) return after
  let lo = after,
    hi = LIMIT
  while (true) {
    const mid = (hi + lo) / 2
    if (mid === hi || mid === lo) break
    if (condition(mid)) hi = mid
    else lo = mid
  }
  return hi
}
const mortarLoss = (a) => smooth(0.055, 1.12, a)
const brickLoss = (a) => smooth(0.106, 2.92, a)
const fallProgress = (time, date) =>
  time >= date + MASONRY_FALL_DURATION ? 1 : sat((time - date) / MASONRY_FALL_DURATION)

function plan(layout, c, history) {
  const { elements, brickCount, groups, wall } = layout
  const falls = new Float64Array(elements.length).fill(Infinity)
  const detach = new Float64Array(groups.length).fill(Infinity)
  const coverFactor = c.plaster === 'none' ? 0 : (wall ? 0.3 : 0.6) * (c.plaster === 'cement' ? 1.07 : 0.89)
  function raw(t, i) {
    let j = history.length - 1
    while (j > 0 && history[j].start > t) j--
    return exposure(history[j], t, i)
  }
  for (const g of groups) detach[g.id] = firstCrossing((t) => raw(t, g.base) >= g.threshold)
  function protectedWear(t, e, plateYears = detach) {
    const u = raw(t, e.id)
    let protectedDose = 0
    for (const g of e.coating) {
      const lifted = plateYears[g.id] ?? Infinity
      protectedDose += g.weight * (lifted < t ? raw(lifted, e.id) : u)
    }
    return Math.max(0, u - coverFactor * protectedDose)
  }
  const intact = new Float64Array(brickCount).fill(Infinity)
  const erosion = wall
    ? brickErosion(layout, c.seed, history, raw, protectedWear, brickLoss, falls, detach, coverFactor)
    : null
  // Estimate loss of a brick's own support, independently of any cascade.
  // Removed supports are fixed at the instant of re-evaluation. New releases
  // are discovered only by the rigid-body solver, never by a timer here.
  function failureDate(id, brickYears, after = 0, plateYears = detach, faces = null) {
    const e = elements[id]
    if (!wall || !e || id >= brickCount || !e.row || after > LIMIT || brickYears?.[id] <= after)
      return Infinity
    const bed = elements[e.bed]
    const absent = (index) => brickYears?.[index] <= after
    // Future releases are candidates, not known facts. They cannot expose
    // bodies in advance when projecting failure from the present instant.
    const tracking = {
      brickYears: brickYears
        ? Float64Array.from(brickYears, (date) => (date <= after ? date : Infinity))
        : intact,
      plateYears,
      faces: faces?.map((entries) => entries?.filter((v) => v.years <= after)),
    }
    const fields = []
    const curve = (i) => (fields[i] ??= erosion.timeline(i, tracking))
    function unstable(t) {
      const age = protectedWear(t, bed, plateYears)
      const remains = 1 - mortarLoss(age)
      const bond = (1 - smooth(0.045, 0.93, age)) * remains
      const left = (index) => 1 - brickLoss(curve(index).wear(t))
      const meshAt = (index) => ({
        ...elements[index],
        loss: 1 - left(index),
        erosion: curve(index).field(t, null, true),
      })
      return exhaustedSupport(e, c.mortar, age, remains, bond, left, absent, meshAt)
    }
    const t = firstCrossing(unstable, after)
    return Number.isFinite(t) && brickLoss(curve(id).wear(t)) < 0.999 ? t : Infinity
  }
  const roots = []
  for (let id = 0; id < brickCount; id++) {
    const years = failureDate(id, null)
    falls[id] = years
    if (Number.isFinite(years)) roots.push({ years, id, kind: 'brick' })
  }
  for (const group of groups) {
    const years = detach[group.id]
    if (group.cells.length && Number.isFinite(years)) roots.push({ years, id: group.id, kind: 'plaster' })
  }
  roots.sort((a, b) => a.years - b.years || a.id - b.id)
  // Adaptive contact updates for loose masonry during slow weathering.
  // Re-equilibrate after a change in the remaining ceramic volume, or
  // sooner when a supporting unit is lost. No calendar-age triggers.
  function erosionDate(after, plateYears, supports, tracking = null) {
    if (!wall || after >= LIMIT) return Infinity
    const curves = Array.from({ length: brickCount }, (_, i) =>
      erosion.timeline(i, {
        brickYears: tracking?.brickYears ?? falls,
        faces: tracking?.faces,
        plateYears,
      }),
    )
    const remaining = (i, t) => 1 - brickLoss(curves[i].wear(t))
    const volume = (t) => {
      let total = 0
      for (let j = 0; j < brickCount; j++) total += remaining(j, t) * elements[j].sx
      return total
    }
    const live = [...supports].filter((i) => remaining(i, after) > 0.002)
    const target = volume(after) - 0.046 * elements.slice(0, brickCount).reduce((s, e) => s + e.sx, 0)
    return firstCrossing((t) => live.some((i) => remaining(i, t) <= 0.002) || volume(t) <= target, after)
  }
  const physics = {
    roots,
    failureDate,
    erosionDate,
    erosionAt: erosion?.erosionAt,
    weakeningDate: erosion?.weakeningDate,
  }
  function releaseDates(tracking) {
    const actual = tracking ? new Float64Array(elements.length).fill(Infinity) : falls
    if (tracking) {
      for (let i = 0; i < brickCount; i++) actual[i] = tracking.brickYears?.[i] ?? Infinity
    }
    for (let i = brickCount; i < elements.length; i++) {
      const e = elements[i]
      actual[i] = e.vertical ? Math.min(actual[e.owners[0]], actual[e.owners[1]]) : actual[e.owners[0]]
    }
    return actual
  }
  releaseDates(null)
  function resolve(tracking) {
    const plateYears = tracking?.plateYears ?? detach
    const curves = wall ? Array.from({ length: brickCount }, (_, i) => erosion.timeline(i, tracking)) : null
    return {
      falls: tracking ? releaseDates(tracking) : falls,
      detach: plateYears,
      curves,
      wear: (t, e) => (curves && e.id < brickCount ? curves[e.id].wear(t) : protectedWear(t, e, plateYears)),
    }
  }
  return { falls, detach, wear: protectedWear, raw, coverFactor, physics, resolve }
}

function solver(c, brick) {
  const layout = masonryLayout(c)
  const { elements, brickCount, width, height, depth, wall, groups, faces } = layout
  const n = elements.length
  const climate = masonryClimate(c, brick, layout)
  const empty = { spans: [], totals: new Float64Array(n) }
  const plans = new WeakMap()
  function segment(initial, since) {
    return { start: since, profile: climate.profile, surface: climate.surface, base: initial.totals, n }
  }
  function dose(years, initial = null, since = 0) {
    const prev = initial ?? empty
    const span = segment(prev, since)
    const totals = Float64Array.from(prev.totals, (_, i) => exposure(span, years, i))
    return { spans: [...prev.spans, span], totals }
  }
  function schedule(initial, since) {
    const key = initial ?? empty
    let record = plans.get(key)
    if (!record || record.since !== since) {
      const history = [...key.spans, segment(key, since)]
      record = { since, ...plan(layout, c, history) }
      plans.set(key, record)
    }
    return record
  }

  function physicsSchedule(initial = null, since = 0) {
    return schedule(initial, since).physics
  }

  function sample(years, initial = null, since = 0, review = null, tracking = null) {
    const { raw, coverFactor, resolve } = schedule(initial, since)
    const { falls, detach, wear, curves } = resolve(tracking)
    const weather = brick.weather(years)
    const moment = review
      ? review.years + sat(review.fraction) * (review.duration || MASONRY_FALL_DURATION)
      : years
    const result = []
    let brickVolume = 0,
      brickLost = 0,
      jointVolume = 0,
      jointLost = 0,
      plasterVolume = 0,
      plasterLost = 0
    let weight = 0,
      tempSum = 0,
      waterSum = 0,
      iceSum = 0,
      stressSum = 0,
      porositySum = 0,
      damageSum = 0
    let plateArea = 0,
      lostArea = 0,
      adhesion = 0,
      fallen = 0
    function count(item, volume) {
      const mass = volume * (1 - item.loss)
      weight += mass
      tempSum += item.temp * mass
      waterSum += item.water * mass
      iceSum += item.ice * mass
      stressSum += item.stress * mass
      porositySum += item.porosity * mass
      damageSum += item.damage * volume
    }
    for (const e of elements) {
      const { id, kind, x, y, z, sx, sy, sz, row, col, vertical, direction, volume } = e
      const isBed = kind === 'mortar'
      let shield = 0
      for (const group of e.coating) shield += group.weight * (1 - fallProgress(moment, detach[group.id]))
      const age = wear(years, e)
      const damage = 1 - Math.exp(-age * (isBed ? 2.28 : 1.44))
      const fallYear = falls[id],
        fall = fallProgress(moment, fallYear)
      const localLoss = isBed ? 1 - (1 - mortarLoss(age)) * (1 - smooth(0, 1, fall)) : brickLoss(age)
      const item = {
        id,
        kind,
        x,
        y,
        z,
        sx,
        sy,
        sz,
        row,
        col,
        vertical,
        damage,
        loss: localLoss,
        fall,
        fallYear,
        direction,
        bed: e.bed,
        owners: e.owners.slice(),
        contacts: e.contacts.map((s) => ({ ...s })),
        eccentricity: e.eccentricity,
        exposure: age,
        tilt: 0,
        drop: 0,
        adhesion: isBed ? (1 - smooth(0.045, 0.93, age)) * (1 - localLoss) : 1 - damage,
        porosity: Math.min(0.64, e.phi + 0.19 * damage),
      }
      if (isBed) {
        item.loss = jointLoss(e, result, moment, fallYear, fall, localLoss, item)
        if (!item.retainedSpan) item.adhesion = 0
      }
      climate.read(years, id, item)
      const cover = tracking?.faces?.[id]?.findLast((s) => s.years <= years)?.cover
      if (cover && !isBed) {
        item.cover = cover
        item.temp += ((c.min + c.max) / 2 - item.temp) * 0.58 * cover
        item.water +=
          (0.09 + (0.38 * climate.surface.ground * c.rain) / (c.rain + 360) - item.water) * 0.62 * cover
        item.stress *= 1 - 0.4 * cover
      }
      item.water = sat(item.water * (1 - 0.75 * shield * coverFactor) * (1 + 0.33 * damage))
      if (curves && !isBed) {
        const field = (item.erosion = curves[id].field(years, item.water))
        item.damage = field.meanDamage
        item.adhesion = 1 - item.damage
        item.porosity = Math.min(0.64, e.phi + 0.19 * item.damage)
        let water = 0
        for (let k = 0; k < field.water.length; k++) water += field.water[k]
        item.water = water / field.water.length
      }
      item.ice = item.water * frozenFraction(item.temp, c.salt / 100)
      item.stress = Math.min(4, item.stress * (1 + damage) + (isBed ? 0 : 0.003 * (6 - row)))
      if (isBed) {
        jointVolume += volume
        jointLost += volume * item.loss
      } else {
        brickVolume += volume
        brickLost += volume * item.loss
        if (fallYear <= moment) fallen++
      }
      result.push(item)
      count(item, volume)
    }
    const ground = settleSupports(layout, result, c, moment)
    const plasterLoads = new Float64Array(n)
    const coats = {}
    for (const surface of faces) {
      const { nx, ny, thickness, area, face } = surface
      const size = nx * ny
      const grid = { nx, ny, thickness }
      for (const k of ['temp', 'water', 'ice', 'stress', 'porosity', 'damage', 'loss', 'adhesion', 'fall'])
        grid[k] = new Float32Array(size)
      grid.fallYear = new Float64Array(size)
      grid.groupId = new Uint16Array(size)
      grid.baseId = new Uint16Array(size)
      const plate = {}
      for (let j = 0; j < size; j++) {
        const { group: g, variation } = surface.cells[j]
        const base = result[g.base],
          t = detach[g.id]
        const strain = raw(years, g.base) / g.threshold
        const progress = fallProgress(moment, t)
        grid.groupId[j] = g.id
        grid.baseId[j] = g.base
        grid.fallYear[j] = t
        grid.fall[j] = progress
        grid.adhesion[j] = sat(1 - strain ** 1.28) * (1 - progress)
        plate.temp = grid.temp[j] =
          base.temp * 0.53 + weather.temp * 0.47 + weather.sun * (variation - 0.6) * 3.8
        plate.water = grid.water[j] = sat(
          (base.water * 0.93 + 0.45 * weather.rain + (0.15 * weather.humidity) / 100) *
            variation *
            (c.plaster === 'lime' ? 1.14 : 0.85),
        )
        plate.ice = grid.ice[j] = plate.water * frozenFraction(plate.temp, c.salt / 100)
        plate.damage = grid.damage[j] = Math.max(sat(strain * 0.92 * variation), progress * 0.92)
        plate.stress = grid.stress[j] =
          base.stress * variation * (c.plaster === 'lime' ? 0.83 : 1.25) +
          Math.abs(base.temp - plate.temp) * 0.04
        plate.porosity = grid.porosity[j] = (c.plaster === 'lime' ? 0.34 : 0.22) + 0.1 * plate.damage
        plate.loss = grid.loss[j] = 0.135 * smooth(0.19, 1, strain) + 0.865 * smooth(1, 3.5, strain)
        if (t > moment) {
          const density = coatDensity(c.plaster)
          plasterLoads[g.base] +=
            area * thickness * 1e-9 * (1 - plate.loss) * (density + 1000 * plate.water * plate.porosity)
        }
        count(plate, area * thickness)
        adhesion += area * grid.adhesion[j]
        plateArea += area
        lostArea += area * progress
        plasterLost += area * thickness * plate.loss
      }
      plasterVolume += area * size * thickness
      coats[face] = grid
    }
    contactLoads(layout, result, c.mortar, moment, plasterLoads)
    const total = brickVolume + jointVolume + plasterVolume
    const temp = weight ? tempSum / weight : weather.temp
    const ratio = (value) => (weight ? value / weight : 0)
    const stats = {
      temp,
      water: ratio(waterSum),
      ice: ratio(iceSum),
      stress: ratio(stressSum),
      porosity: ratio(porositySum),
      damage: sat(damageSum / total),
      loss: weight < 1e-8 ? 1 : sat((brickLost + jointLost + plasterLost) / total),
      cycles: brick.cycles(years, since),
      deltaLength: weight ? width * 7.2e-6 * (temp - 20) : null,
      brickLoss: brickLost / brickVolume,
      mortarLoss: jointVolume ? jointLost / jointVolume : 0,
      plasterLoss: plateArea ? lostArea / plateArea : 0,
      adhesion: plateArea ? adhesion / plateArea : 0,
      fallen,
      brickCount,
    }
    return {
      years,
      weather,
      stats,
      material: c.material,
      masonry: {
        width,
        height,
        depth,
        seed: c.seed,
        mortar: c.mortar,
        plaster: c.plaster,
        ground,
        brickCount,
        groupCount: groups.length,
        elements: result,
        coats,
        coat: coats.front ?? null,
      },
    }
  }

  function milestones(initial = null, since = 0, tracking = null) {
    const { raw, resolve } = schedule(initial, since)
    const { falls, detach, wear, curves } = resolve(tracking)
    const events = []
    const plates = groups
      .filter((g) => g.cells.length && Number.isFinite(detach[g.id]))
      .sort((a, b) => detach[a.id] - detach[b.id])
    const moving = elements
      .slice(0, brickCount)
      .filter((e) => Number.isFinite(falls[e.id]))
      .sort((a, b) => falls[a.id] - falls[b.id])
    const duration = MASONRY_FALL_DURATION
    for (let i = 0; i < moving.length; ) {
      const e = moving[i],
        years = falls[e.id]
      let end = i
      while (end + 1 < moving.length && falls[moving[end + 1].id] < falls[moving[end].id] + duration) end++
      const delay = falls[moving[end].id] - years
      events.push({
        years,
        kind: 'brick',
        id: e.id,
        duration: delay + duration,
        name: end > i ? 'Частичное обрушение кладки' : 'Потеря опоры в ряду ' + (e.row + 1),
      })
      i = end + 1
    }
    for (const [i, g] of plates.entries()) {
      if (i !== 0 && i !== plates.length - 1 && i % Math.max(1, Math.floor(plates.length / 5))) continue
      if (events.some((e) => detach[g.id] >= e.years && detach[g.id] < e.years + e.duration)) continue
      events.push({
        years: detach[g.id],
        kind: 'plaster',
        face: g.face,
        id: g.cells[0],
        name: i === 0 ? 'Первое отслоение штукатурки' : 'Отслоение штукатурки',
        duration,
      })
    }
    // The timeline also needs durable milestones which do not start a
    // motion replay. Compute them without producing a full visual frame.
    const totals = elements.reduce((s, e) => s + e.volume, 0)
    const joints = elements.reduce((s, e) => s + (e.kind === 'mortar' ? e.volume : 0), 0)
    const finish = groups.reduce((s, g) => s + g.area * 10, 0)
    const units = elements.slice(0, brickCount).map((b) => ({ ...b, fallYear: falls[b.id], loss: 0 }))
    const lost = (t, jointsOnly) => {
      let sum = 0
      for (const e of elements) {
        if (e.kind === 'mortar') {
          const fall = fallProgress(t, falls[e.id])
          const local = 1 - (1 - mortarLoss(wear(t, e))) * (1 - smooth(0, 1, fall))
          sum += e.volume * jointLoss(e, units, t, falls[e.id], fall, local)
        } else {
          units[e.id].loss = brickLoss(wear(t, e))
          if (curves) units[e.id].erosion = curves[e.id].field(t, null, true)
          if (!jointsOnly) sum += e.volume * units[e.id].loss
        }
      }
      if (jointsOnly) return sum / joints
      for (const g of groups) {
        const strain = raw(t, g.base) / g.threshold
        sum += g.area * 10 * Math.fround(0.135 * smooth(0.19, 1, strain) + 0.865 * smooth(1, 3.5, strain))
      }
      return sum / (totals + finish)
    }
    if (wall) {
      const years = firstCrossing((t) => lost(t, true) >= 0.1)
      if (Number.isFinite(years)) events.push({ years, name: 'Потеря 10 % раствора' })
    }
    for (const percent of [10, 50, 90]) {
      const years = firstCrossing((t) => lost(t, false) >= percent / 100)
      if (Number.isFinite(years)) events.push({ years, name: 'Потеря ' + percent + ' % общего объёма' })
    }
    return events.sort((a, b) => a.years - b.years)
  }
  return { weather: brick.weather, cycles: brick.cycles, sample, dose, milestones, physicsSchedule }
}
