import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMasonryModel, MASONRY_FALL_DURATION } from '../src/masonryModel.js'
import { presets } from '../src/model.js'

const base = { ...presets[0], seed: 307197, material: 'wall', mortar: 'lime', plaster: 'none' }
const wall = createMasonryModel(base)
const coated = createMasonryModel({ ...base, plaster: 'lime' })
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' ≠ ' + y)
function tracking(model) {
  const { brickCount, groupCount } = model.sample(0).masonry
  return {
    brickYears: new Float64Array(brickCount).fill(Infinity),
    plateYears: new Float64Array(groupCount).fill(Infinity),
  }
}

test('Силы в контактах уравновешивают вес кладки, включая вертикальные и постельные швы', () => {
  const { elements, brickCount } = wall.sample(0).masonry
  const weight = elements.reduce((sum, e) => sum + e.mass * 9.81, 0)
  const bricks = elements.slice(0, brickCount)
  const reaction = bricks.filter((b) => !b.row).reduce((sum, e) => sum + e.loadN, 0)
  close(weight, reaction)
  assert.ok(bricks[0].loadN > bricks.at(-1).loadN)
  for (const b of bricks) {
    assert.ok(b.mass > 0 && b.bearing > 0 && b.capacityN > b.loadN)
    if (!b.row) continue
    const bed = elements[b.bed]
    assert.equal(bed.owners[0], b.id)
    assert.equal(bed.kind, 'mortar')
    assert.ok(b.contacts.length === 1 || b.contacts.length === 2)
    for (const contact of b.contacts) {
      assert.ok(bed.owners.includes(contact.id))
      assert.equal(elements[contact.id].row, b.row - 1)
      close(contact.bearing, (contact.hi - contact.lo) * b.sz)
      assert.ok(contact.bondN > 0 && contact.bondEnergy > 0)
      assert.ok(contact.reliability > 0 && contact.reliability <= 1)
    }
    for (const field of ['bearing', 'capacityN', 'loadN', 'bondN', 'bondEnergy']) {
      close(
        b.contacts.reduce((s, item) => s + item[field], 0),
        b[field],
      )
      close(bed[field], b[field])
    }
  }
})

test('Усилия и работа разрыва зависят от состава, влаги и накопленного износа', () => {
  const strong = createMasonryModel({ ...base, mortar: 'cement' })
  const fresh = wall.sample(0).masonry.elements[5]
  const older = wall.sample(80).masonry.elements[5]
  const cement = strong.sample(0).masonry.elements[5]
  for (const field of ['capacityN', 'bondN', 'bondEnergy']) {
    assert.ok(cement[field] > fresh[field])
    assert.ok(fresh[field] > older[field])
  }
  const covering = coated.sample(0).masonry.elements[5]
  assert.ok(covering.loadN > fresh.loadN)
  assert.ok(covering.water < fresh.water)
})

test('Климатические корни независимы, фактическое снятие опоры меняет следующий прогноз', () => {
  const { roots, failureDate } = wall.physicsSchedule()
  const tr = tracking(wall)
  assert.ok(roots.length > 1)
  const ordered = roots.map((r) => r.years)
  assert.deepEqual(
    ordered,
    [...ordered].sort((a, b) => a - b),
  )
  for (const e of roots) {
    assert.equal(e.kind, 'brick')
    assert.equal(failureDate(e.id, tr.brickYears, 0), e.years)
    assert.ok(wall.sample(0).masonry.elements[e.id].row > 0)
  }
  const detached = 10
  tr.brickYears[0] = detached
  const next = (id, after) => failureDate(id, tr.brickYears, after)
  const root = (id) => roots.find((e) => e.id === id).years
  assert.equal(next(0, detached), Infinity)
  assert.equal(next(4, detached - 1), root(4))
  assert.equal(next(4, detached), detached)
  assert.ok(next(5, detached) > detached && next(5, detached) < root(5))
  const f = wall.sample(detached + 1, null, 0, null, tr)
  const pair = f.masonry.elements[5]
  assert.equal(pair.contacts[0].bearing, 0)
  assert.equal(pair.contacts[0].bondEnergy, 0)
  close(pair.contacts[1].loadN, pair.loadN)
  assert.equal(f.stats.fallen, 1)
  assert.equal(f.masonry.elements[4].fallYear, Infinity)
  assert.equal(wall.sample(detached + 1).stats.fallen, 0)
})

test('У каждой пластины общий номер, основание, износ и момент отделения во всех ячейках', () => {
  for (const m of [coated, createMasonryModel({ ...base, material: 'plastered', plaster: 'cement' })]) {
    const { roots } = m.physicsSchedule()
    const { coats, groupCount, elements } = m.sample(15).masonry
    const groups = new Map()
    for (const [face, grid] of Object.entries(coats)) {
      assert.ok(grid.groupId instanceof Uint16Array && grid.baseId instanceof Uint16Array)
      assert.equal(grid.groupId.length, grid.nx * grid.ny)
      for (let j = 0; j < grid.groupId.length; j++) {
        const id = grid.groupId[j]
        const data = [face, grid.baseId[j], grid.fallYear[j], grid.adhesion[j], grid.loss[j], grid.fall[j]]
        assert.ok(id < groupCount && data[1] < elements.length)
        if (!groups.has(id)) groups.set(id, data)
        else assert.deepEqual(data, groups.get(id))
      }
    }
    for (const root of roots.filter((e) => e.kind === 'plaster'))
      assert.equal(root.years, groups.get(root.id)[2])
    if (elements.length === 1) assert.ok(roots.every((e) => e.kind === 'plaster'))
  }
})

test('Срыв покрытия прекращает защиту с даты удара и сдвигает вехи потери массы', () => {
  const intact = tracking(coated),
    early = tracking(coated)
  early.plateYears.fill(1)
  early.brickYears.fill(7)
  const at = (t, tr) => coated.sample(t, null, 0, null, tr)
  assert.deepEqual(at(0, early).stats, at(0, intact).stats)
  assert.equal(at(1, early).stats.brickLoss, at(1, intact).stats.brickLoss)
  close(at(1 + MASONRY_FALL_DURATION, early).stats.plasterLoss, 1)
  assert.ok(at(95, early).stats.brickLoss > at(95, intact).stats.brickLoss)
  assert.equal(at(9, early).stats.fallen, early.brickYears.length)
  const milestones = coated.milestones(null, 0, early)
  const loss = milestones.find((e) => e.name.includes('раствора'))
  assert.ok(loss.years >= 7 && loss.years <= 7 + MASONRY_FALL_DURATION)
  for (const e of milestones.filter((e) => !e.duration)) {
    const key = e.name.includes('раствора') ? 'mortarLoss' : 'loss'
    const target = Number(e.name.match(/\d+/)[0]) / 100
    assert.ok(at(e.years, early).stats[key] >= target - 1e-8)
    assert.ok(at(e.years - 1e-6, early).stats[key] < target + 1e-8)
  }
})

test('Смена погодного режима сохраняет прошлые корни и накопленную дозу', () => {
  const t = 150.25
  const branch = createMasonryModel({ ...base, ...presets[1], plaster: 'lime' })
  const dose = coated.dose(t)
  const before = coated.physicsSchedule().roots.filter((e) => e.years <= t)
  const after = branch.physicsSchedule(dose, t).roots.filter((e) => e.years <= t)
  assert.ok(before.length > 0)
  assert.deepEqual(after, before)
  const tr = tracking(coated)
  tr.plateYears.fill(10)
  tr.brickYears[20] = 45
  const old = coated.sample(t, null, 0, null, tr)
  const next = branch.sample(t, dose, t, null, tr)
  for (const key of ['loss', 'adhesion', 'plasterLoss', 'mortarLoss', 'brickLoss', 'fallen'])
    close(old.stats[key], next.stats[key])
  assert.deepEqual(branch.sample(t, dose, t, null, tr), next)
})
