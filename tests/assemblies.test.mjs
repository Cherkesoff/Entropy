import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment, readExperiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { masonryEvents } from '../src/masonryModel.js'
import { comparisonVariant, dimensions, moments, elementsAt } from '../src/masonryUI.js'
import { materialEvents } from '../src/events.js'
import { fractureState } from '../src/fractureMotion.js'
import { fragmentSurfaces } from '../src/brickSurface.js'
import { sedimentState } from '../src/sediment.js'
import { scalesFor } from '../src/brick.js'

const origin = { ...presets[0], seed: 307197 }
const wall = new Experiment({ ...origin, material: 'wall', mortar: 'lime', plaster: 'cement' })
const view = { cut: 'none', mode: 'natural', depth: 0.5 }
test('Сохранение кладочных составов, истории и разных материалов в одном опыте', () => {
  const a = wall.clone()
  a.change(16.125, presets[4])
  const b = a.withSpecimen('wall', a.seed, comparisonVariant(a))
  const single = a.withSpecimen('plastered', a.seed, { plaster: 'lime' })
  const concrete = a.withSpecimen('concrete')
  const runs = [a, b, single, concrete]
  const file = JSON.stringify({ version: 1, years: 50, runs })
  const loaded = readExperiment(file)
  assert.equal(loaded.runs[1].assembly.mortar, 'cement')
  assert.equal(loaded.runs[1].assembly.plaster, 'cement')
  assert.equal(loaded.runs[2].assembly.plaster, 'lime')
  assert.equal('mortar' in loaded.runs[3].at(50).config, false)
  for (const [i, r] of runs.entries()) {
    assert.deepEqual(
      loaded.runs[i].history.map((s) => s.config),
      r.history.map((s) => s.config),
    )
    for (const t of [50, 16.125, 3]) {
      const f = loaded.runs[i].sample(t)
      assert.deepEqual(f.stats, r.sample(t).stats)
      assert.deepEqual(f.weather, a.sample(t).weather)
    }
  }
  assert.notDeepEqual(a.sample(50).stats, b.sample(50).stats)
  for (const [index, key, value] of [
    [1, 'mortar', 'lime'],
    [0, 'plaster', 'mud'],
    [0, 'mortar', 'sand'],
  ]) {
    const broken = JSON.parse(file)
    broken.runs[1][index].config[key] = value
    assert.throws(() => readExperiment(JSON.stringify(broken)))
  }
  assert.throws(() => wall.withSpecimen('plastered', 1, { plaster: 'none' }))
})
test('Индикатор сечения включает толщину покрытия и зонд различает шов, кирпич и штукатурку', () => {
  const f = wall.sample(7)
  const m = f.masonry
  assert.deepEqual(dimensions(f), { x: 1030, y: 440, z: 130 })
  assert.deepEqual(dimensions(wall.withSpecimen('plastered').sample(7)), { x: 270, y: 75, z: 140 })
  assert.deepEqual(dimensions(wall.withSpecimen('wall', wall.seed, { plaster: 'none' }).sample(7)), {
    x: 1030,
    y: 440,
    z: 120,
  })
  assert.equal(elementsAt(m, { index: 0 }, (k) => k).title, 'Кирпич')
  assert.match(
    elementsAt(m, { index: m.elements.findIndex((e) => e.kind === 'mortar') }, (k) => k).title,
    /шов/,
  )
  assert.match(elementsAt(m, { patch: 0, face: 'front' }, (k) => k).rows, /Сцепление/)
})
test('Повторы на золотых метках не теряются среди вех выкрашивания', () => {
  const merged = [...materialEvents(wall), ...moments(wall)]
  assert.equal(merged.length, masonryEvents(wall).length)
  assert.ok(moments(wall).some((e) => e.kind === 'brick'))
  const event = moments(wall).find((e) => e.kind === 'plaster')
  assert.ok(event.duration * 365 * 86400 < 1)
  const frames = [0, 1, 0.5, 0].map((fraction) => wall.sample(event.years, { ...event, fraction }))
  const progress = frames.map((f) => f.masonry.coats[event.face].fall[event.id])
  assert.equal(progress[0], 0)
  assert.equal(progress[1], 1)
  assert.ok(Math.abs(progress[2] - 0.5) < 0.001)
  assert.deepEqual(frames[0], frames.at(-1))
  assert.deepEqual(frames[1].weather, frames[0].weather)
})
test('Каменные включения в бетоне доходят до меша, а осыпь сохраняет баланс', () => {
  const run = wall.withSpecimen('concrete')
  const mesh = fragmentSurfaces()
  try {
    for (const years of [0, 100, 500, 0]) {
      const f = run.sample(years)
      f.fractures = fractureState(run, f)
      const b = sedimentState(run, f).totals
      // The former combined 'removed' amount now has a detailed breakdown.
      assert.equal(b.decayed, 0)
      assert.ok(Math.abs(b.removed - b.soil - b.wind - b.water) < 1e-8)
      assert.ok(Math.abs(b.chips + b.grit + b.fines + b.removed - f.stats.loss) < 1e-6)
      const g = mesh.update(f, { ...view, cut: 'x' }).find((g) => g?.drawRange.count)
      const attr = g.attributes.fault
      let coarse = 0,
        zone = 0
      for (let i = 0; i < g.userData.vertexCount; i++) {
        if (attr.getY(i) > 0.6) coarse++
        if (attr.getZ(i) > 0.5) zone++
      }
      assert.ok(coarse > 0 && zone > 0)
    }
    assert.equal(scalesFor('concrete').porosity.min, 0)
  } finally {
    mesh.dispose()
  }
})
