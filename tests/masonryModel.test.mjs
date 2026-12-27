import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { presets, createModel } from '../src/model.js'
import { Experiment, readExperiment } from '../src/experiment.js'
import { createMasonryModel, masonryEvents, MASONRY_FALL_DURATION } from '../src/masonryModel.js'

const year = 365 * 86400
const base = { ...presets[0], seed: 307197, material: 'wall', mortar: 'lime', plaster: 'lime' }
const first = (r, kind) => masonryEvents(r).find((e) => e.kind === kind)
const run = new Experiment(base)
const near = (x, y, tolerance = 1e-9) => assert.ok(Math.abs(x - y) < tolerance, `${x} ≈ ${y}`)

test('Перевязка и швы без пропусков и взаимного наложения заполняют исходную стену', () => {
  const { masonry: m, stats } = run.sample(0)
  assert.deepEqual([m.width, m.height, m.depth], [1030, 440, 120])
  const bricks = m.elements.filter((e) => e.kind === 'brick')
  assert.equal(bricks.length, 27)
  assert.equal(stats.brickCount, 27)
  assert.equal(stats.loss, 0)
  assert.equal(stats.adhesion, 1)
  assert.equal(stats.fallen, 0)
  for (let r = 0; r < 6; r++) {
    const row = bricks.filter((b) => b.row === r)
    assert.deepEqual(
      row.map((b) => b.sx),
      r % 2 ? [120, 250, 250, 250, 120] : [250, 250, 250, 250],
    )
    assert.equal(row[0].y, 32.5 + 75 * r)
    assert.equal(row[0].x - row[0].sx / 2, -515)
    assert.equal(row.at(-1).x + row.at(-1).sx / 2, 515)
    for (let i = 1; i < row.length; i++) {
      const b = row[i],
        a = row[i - 1]
      assert.equal(b.x - b.sx / 2 - a.x - a.sx / 2, 10)
    }
  }
  for (const [i, a] of m.elements.entries()) {
    assert.equal(a.id, i)
    for (const b of m.elements.slice(i + 1)) {
      const overlapX = (a.sx + b.sx) / 2 - Math.abs(a.x - b.x)
      const overlapY = (a.sy + b.sy) / 2 - Math.abs(a.y - b.y)
      assert.ok(overlapX <= 0 || overlapY <= 0)
    }
  }
  assert.equal(
    m.elements.reduce((s, e) => s + e.sx * e.sy * e.sz, 0),
    1030 * 440 * 120,
  )
  assert.equal(m.coat, m.coats.front)
  assert.deepEqual(Object.keys(m.coats), ['front'])
})

test('У каждого материала собственные поля, раствор и штукатурка меняют отклик и устойчивость', () => {
  const naked = run.withSpecimen('wall', base.seed, { mortar: 'lime', plaster: 'none' })
  const hard = run.withSpecimen('wall', base.seed, { mortar: 'cement', plaster: 'none' })
  const other = run.withSpecimen('wall', 356154)
  const lime = naked.sample(100),
    cement = hard.sample(100),
    protectedWall = run.sample(100)
  assert.equal(lime.masonry.coat, null)
  assert.ok(lime.stats.mortarLoss > cement.stats.mortarLoss)
  assert.ok(lime.stats.mortarLoss > protectedWall.stats.mortarLoss)
  assert.ok(lime.stats.brickLoss > protectedWall.stats.brickLoss)
  assert.ok(lime.stats.water > protectedWall.stats.water)
  assert.notEqual(lime.masonry.elements[0].water, cement.masonry.elements[0].water)
  assert.ok(first(naked, 'brick').years < first(hard, 'brick').years)
  assert.notEqual(first(run, 'brick').years, first(other, 'brick').years)
  const brick = createModel({ ...base, material: 'brick' })
  for (const t of [0, 0.04, 0.57, 14.721]) {
    const frame = run.sample(t)
    assert.deepEqual(frame.weather, brick.weather(t))
    assert.equal(frame.stats.cycles, brick.cycles(t))
    for (const item of frame.masonry.elements) {
      assert.ok(item.water >= item.ice && item.ice >= 0 && item.water <= 1)
      assert.ok(Number.isFinite(item.temp) && item.stress >= 0)
      assert.ok(item.loss >= 0 && item.loss <= 1 && item.damage >= 0 && item.damage <= 1)
    }
  }
})

test('Пластины и опорные кирпичи движутся независимо, повтор не меняет календарь', () => {
  const one = run.withSpecimen('plastered', base.seed, { plaster: 'lime' })
  assert.equal(one.sample(0).masonry.elements.length, 1)
  assert.deepEqual(Object.keys(one.sample(0).masonry.coats).sort(), ['back', 'front', 'left', 'right', 'top'])
  assert.equal(first(one, 'brick'), undefined)
  assert.notEqual(
    first(one, 'plaster').years,
    first(one.withSpecimen('plastered', base.seed, { plaster: 'cement' }), 'plaster').years,
  )
  near(MASONRY_FALL_DURATION * year, 0.6)
  const plate = first(one, 'plaster')
  const start = one.sample(plate.years)
  for (const fraction of [0, 0.33, 1, 0.61, 0]) {
    const f = one.sample(plate.years, { ...plate, fraction })
    assert.deepEqual(f.weather, start.weather)
    assert.equal(f.years, start.years)
    const coat = f.masonry.coats[plate.face]
    near(coat.fall[plate.id], fraction, 0.0001)
    assert.ok(coat.loss[plate.id] < 0.2)
    assert.equal(f.stats.brickLoss, start.stats.brickLoss)
  }
  // The rigid-body solver supplies actual times. The wall model only
  // evaluates a given sequence and must not prescribe its own cascade.
  const wall = createMasonryModel(base)
  const { roots } = wall.physicsSchedule()
  const [a, b] = roots.filter((e) => e.kind === 'brick')
  const { brickCount, groupCount } = wall.sample(0).masonry
  const tracking = {
    brickYears: new Float64Array(brickCount).fill(Infinity),
    plateYears: new Float64Array(groupCount).fill(Infinity),
  }
  tracking.brickYears[a.id] = a.years
  tracking.brickYears[b.id] = a.years + 0.4 * MASONRY_FALL_DURATION
  const duration = tracking.brickYears[b.id] - a.years + MASONRY_FALL_DURATION
  function pieces(fraction) {
    const replay = { years: a.years, duration, fraction }
    const items = wall.sample(a.years, null, 0, replay, tracking).masonry.elements
    return [items[a.id], items[b.id]]
  }
  assert.ok(pieces(0).every((e) => e.fall === 0))
  assert.ok(pieces(0.5)[0].fall > pieces(0.5)[1].fall)
  assert.ok(pieces(1).every((e) => e.fall === 1 && e.loss < 1))
})

test('Климатическая ветка сохраняет прошлое и накопленные необратимые изменения', () => {
  const t = 97.346,
    dry = run.clone(),
    wet = run.clone()
  dry.change(t, presets[1])
  wet.change(t, presets[5])
  for (const branch of [dry, wet]) {
    const events = masonryEvents(branch)
    assert.deepEqual(
      events.filter((e) => e.years < t),
      masonryEvents(run).filter((e) => e.years < t),
    )
    assert.deepEqual(branch.sample(t - 1).stats, run.sample(t - 1).stats)
    for (const key of ['loss', 'adhesion', 'plasterLoss', 'mortarLoss', 'brickLoss', 'fallen']) {
      near(branch.sample(t).stats[key], run.sample(t).stats[key])
    }
    const before = branch.sample(150)
    branch.sample(50000)
    branch.sample(0)
    assert.ok(isDeepStrictEqual(branch.sample(150), before))
    const json = JSON.stringify({ version: 1, runs: [branch], years: 150 })
    const restored = readExperiment(json).runs[0]
    assert.ok(isDeepStrictEqual(restored.sample(150), before))
  }
  assert.ok(wet.sample(150).stats.loss > dry.sample(150).stats.loss)
  assert.ok(wet.sample(150).stats.fallen > dry.sample(150).stats.fallen)
})

test('Даты событий соответствуют переходам модели во всех сценариях, крайние годы конечны', () => {
  for (const preset of presets) {
    const model = createMasonryModel({ ...base, ...preset })
    let last = 0
    for (const event of model.milestones()) {
      assert.ok(event.years >= last && event.years <= 50000)
      last = event.years
      const end = model.sample(last, null, 0, { ...event, fraction: 1 })
      if (event.kind === 'plaster') assert.equal(end.masonry.coats[event.face].fall[event.id], 1)
      if (event.kind === 'brick') assert.equal(end.masonry.elements[event.id].fall, 1)
      if (!event.duration) {
        const key = event.name.includes('раствора') ? 'mortarLoss' : 'loss'
        const target = Number(event.name.match(/\d+/)[0]) / 100
        assert.ok(model.sample(last).stats[key] >= target - 1e-8)
        assert.ok(model.sample(last - 1e-6).stats[key] < target + 1e-8)
      }
    }
    let previous
    for (const t of [0, 20, 50, 100, 150, 500, 3000, 10000, 50000]) {
      const { stats } = model.sample(t)
      for (const [key, x] of Object.entries(stats))
        assert.ok(Number.isFinite(x) || (key === 'deltaLength' && x === null))
      if (previous) {
        for (const key of ['loss', 'plasterLoss', 'mortarLoss', 'brickLoss', 'fallen'])
          assert.ok(stats[key] >= previous[key])
        assert.ok(stats.adhesion <= previous.adhesion)
      }
      previous = stats
    }
  }
})
