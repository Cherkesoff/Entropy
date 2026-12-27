import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presets } from '../src/model.js'
import { createMasonryModel } from '../src/masonryModel.js'

const base = { ...presets[0], material: 'wall', seed: 307197, plaster: 'none', mortar: 'lime' }
const main = createMasonryModel(base)
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length
const sample = (m, t, tr) => m.sample(t, null, 0, null, tr)
const brickAt = (t, tr, id = 5) => sample(main, t, tr).masonry.elements[id]
function tracking(model = main) {
  const { brickCount, groupCount } = model.sample(0).masonry
  return {
    brickYears: new Float64Array(brickCount).fill(Infinity),
    plateYears: new Float64Array(groupCount).fill(Infinity),
    faces: [],
  }
}

function balanced(e) {
  const { nx, ny, nz, solid, damage, water } = e.erosion
  assert.deepEqual([nx, ny, nz], [e.sx === 250 ? 14 : 7, 5, 8])
  for (const field of [solid, damage, water]) {
    assert.ok(field instanceof Float32Array)
    assert.equal(field.length, nx * ny * nz)
    assert.ok(field.every((v) => v >= 0 && v <= 1))
  }
  assert.ok(Math.abs(avg(solid) + e.loss - 1) < 1e-7)
  assert.ok(Math.abs(avg(damage) - e.damage) < 1e-7)
  assert.ok(Math.abs(avg(water) - e.water) < 1e-7)
}

test('В стене разрушаются отдельные участки и поверхностные слои, объём каждой детали сходится', () => {
  let prior
  for (const t of [0, 20, 50, 100, 150, 250, 366, 446, 500, 700, 1100, 50000]) {
    const frame = main.sample(t)
    const bricks = frame.masonry.elements.slice(0, frame.masonry.brickCount)
    const volume = bricks.reduce((s, b) => s + b.sx * b.sy * b.sz, 0)
    const kept = bricks.reduce((s, b) => s + avg(b.erosion.solid) * b.sx * b.sy * b.sz, 0)
    assert.ok(Math.abs(kept / volume + frame.stats.brickLoss - 1) < 1e-7)
    for (const b of bricks) {
      balanced(b)
      if (!prior) {
        assert.ok(b.erosion.solid.every((s) => s === 1))
        assert.ok(b.erosion.damage.every((s) => s === 0))
      } else {
        const previous = prior[b.id].erosion
        assert.ok(b.erosion.solid.every((s, i) => s <= previous.solid[i]))
        assert.ok(b.erosion.damage.every((s, i) => s >= previous.damage[i]))
      }
    }
    if ([100, 366, 446, 500].includes(t)) {
      const field = bricks.flatMap((b) => Array.from(b.erosion.solid))
      assert.ok(field.some((s) => s === 0) && field.some((s) => s === 1))
      assert.ok(field.some((s) => s > 0.1 && s < 0.9))
    }
    prior = bricks
  }
  const single = createMasonryModel({ ...base, material: 'plastered', plaster: 'lime' })
  assert.equal(single.sample(500).masonry.elements[0].erosion, undefined)
})

test('Уход соседа повышает воздействие на открытый торец только после потери защиты', () => {
  const closed = tracking(),
    open = tracking()
  open.brickYears[4] = 100
  for (const time of [80, 100]) assert.deepEqual(brickAt(time, open).erosion, brickAt(time, closed).erosion)
  const after = brickAt(200, open),
    intact = brickAt(200, closed)
  const edge = (a) => avg(a.filter((_, i) => i % 14 === 0))
  assert.ok(after.loss > intact.loss)
  assert.ok(edge(after.erosion.solid) < edge(intact.erosion.solid))
  assert.ok(edge(after.erosion.water) > edge(intact.erosion.water))
  assert.ok(edge(after.erosion.damage) > edge(intact.erosion.damage))
})

test('Грань лежащего кирпича, дата поворота и изменение той же таблицы меняют последующее повреждение', () => {
  const forward = tracking(),
    back = tracking(),
    later = tracking()
  for (const tr of [forward, back, later]) tr.brickYears[5] = 100
  forward.faces[5] = [{ years: 100, weights: [0.6, 0.6, 0.4, 0.5, 0.1, 2] }]
  back.faces[5] = [{ years: 100, weights: [0.6, 0.6, 0.4, 0.5, 2, 0.1] }]
  later.faces[5] = [{ years: 180, weights: [0.6, 0.6, 0.4, 0.5, 0.1, 2] }]
  assert.deepEqual(brickAt(100, forward).erosion, brickAt(100, back).erosion)
  const front = brickAt(200, forward),
    rear = brickAt(200, back)
  assert.ok(avg(front.erosion.solid.slice(-70)) < avg(rear.erosion.solid.slice(-70)))
  assert.ok(avg(front.erosion.solid.slice(0, 70)) > avg(rear.erosion.solid.slice(0, 70)))
  assert.notDeepEqual(front.erosion.solid, brickAt(200, later).erosion.solid)
  assert.notEqual(front.loss, brickAt(200, later).loss)
  const original = brickAt(366, forward)
  forward.faces[5].push({ years: 366, weights: [0.1, 0.1, 0.2, 1.9, 1.6, 0.2] })
  assert.deepEqual(original.erosion, brickAt(366, forward).erosion)
  const current = brickAt(500, forward)
  assert.ok(current.erosion.solid.every((v, i) => v <= original.erosion.solid[i]))
  assert.ok(current.erosion.damage.every((v, i) => v >= original.erosion.damage[i]))
  forward.faces[5].pop()
  assert.notDeepEqual(current.erosion, brickAt(500, forward).erosion)
  assert.deepEqual(front, brickAt(200, forward))
})

test('Износ под целой и отслоившейся штукатуркой, прогресс в произвольной ветви', () => {
  const config = { ...base, plaster: 'lime' }
  const coated = createMasonryModel(config)
  const tr = tracking(coated),
    intact = tracking(coated)
  tr.plateYears.fill(75)
  const field = (time, track) => sample(coated, time, track).masonry.elements[5]
  assert.deepEqual(field(75, tr).erosion, field(75, intact).erosion)
  assert.ok(field(175, tr).loss > field(175, intact).loss)
  assert.ok(avg(field(175, tr).erosion.damage.slice(-70)) > avg(field(175, intact).erosion.damage.slice(-70)))
  const t = 125.293
  const dose = coated.dose(t)
  const start = field(t, tr).erosion
  const desert = createMasonryModel({ ...config, ...presets[1] })
  const atCut = desert.sample(t, dose, t, null, tr).masonry.elements[5]
  assert.deepEqual(atCut.erosion.solid, start.solid)
  assert.deepEqual(atCut.erosion.damage, start.damage)
  const dryLater = desert.sample(300, dose, t, null, tr).masonry.elements[5]
  assert.ok(dryLater.loss < field(300, tr).loss)
  assert.ok(dryLater.erosion.solid.every((v, i) => v <= start.solid[i]))
  const same = coated.sample(300, dose, t, null, tr).masonry.elements[5]
  assert.deepEqual(same.erosion.solid, field(300, tr).erosion.solid)
})

test('Локальные поля доступны планировщику, поиск и вехи используют реальную экспозицию', () => {
  const tr = tracking()
  tr.brickYears[5] = 100
  tr.faces[5] = [{ years: 101, weights: [0.75, 0.65, 0.1, 2, 0.8, 0.1] }]
  const p = main.physicsSchedule()
  const weak = (f) => avg(f.solid.slice(-70)) < 0.5
  const time = p.weakeningDate(5, 0, tr, weak)
  assert.ok(Number.isFinite(time) && time > 0)
  assert.ok(weak(p.erosionAt(5, time, tr)))
  assert.ok(!weak(p.erosionAt(5, time - 1e-6, tr)))
  assert.equal(p.weakeningDate(5, time, tr, weak), time)
  assert.equal(
    p.weakeningDate(5, time, tr, () => false),
    Infinity,
  )
  const prior = p.erosionAt(5, 150, tr)
  prior.solid.fill(0)
  assert.deepEqual(p.erosionAt(5, 150, tr).solid, brickAt(150, tr).erosion.solid)
  for (const event of main.milestones(null, 0, tr).filter((e) => !e.duration)) {
    const key = event.name.includes('раствора') ? 'mortarLoss' : 'loss'
    const target = Number(event.name.match(/\d+/)[0]) / 100
    assert.ok(sample(main, event.years, tr).stats[key] >= target - 1e-8)
    assert.ok(sample(main, event.years - 1e-6, tr).stats[key] < target + 1e-8)
  }
})

test('Семя меняет локальные зоны, климат остаётся общим', () => {
  const alternate = createMasonryModel({ ...base, seed: 42 })
  const a = main.sample(100),
    b = alternate.sample(100)
  assert.deepEqual(a.weather, b.weather)
  assert.notDeepEqual(a.masonry.elements[5].erosion.solid, b.masonry.elements[5].erosion.solid)
  assert.notDeepEqual(a.masonry.elements[5].erosion.damage, b.masonry.elements[5].erosion.damage)
  assert.deepEqual(main.sample(100).masonry.elements[5].erosion, a.masonry.elements[5].erosion)
})
