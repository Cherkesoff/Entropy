import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment, readExperiment, isMaterial, HOUR } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { fractureEvents, visibleBreaks } from '../src/fractureEvents.js'
import { fractureState, warmFracture } from '../src/fractureMotion.js'
import { materialEvents } from '../src/events.js'
import { fragmentSurfaces } from '../src/brickSurface.js'
import { scalesFor } from '../src/brick.js'

const run = new Experiment({ ...presets[0], seed: 307197, material: 'steel' })
function frame(run, t) {
  const f = run.sample(t)
  f.fractures = fractureState(run, f)
  return f
}
const whole = { mode: 'natural', cut: 'none', depth: 0.5 }
test('Сталь не наследует сколы керамики и щепу древесины, метки находят пороги потери объёма', () => {
  assert.ok(isMaterial('steel'))
  assert.deepEqual(fractureEvents(run), [])
  assert.deepEqual(visibleBreaks(run), [])
  assert.equal(warmFracture(run, 50000), false)
  const milestones = materialEvents(run)
  assert.ok(milestones.length >= 4)
  for (const [k, e] of milestones.entries()) {
    const threshold = [0.001, 0.01, 0.1, 0.5, 0.9, 1][k]
    assert.ok(run.sample(e.years).stats.loss >= threshold - 1e-8)
    assert.ok(run.sample(e.years - 2 * HOUR).stats.loss < threshold + 1e-8)
  }
  const desert = run.clone()
  desert.change(0, presets[1])
  assert.notDeepEqual(materialEvents(desert), milestones)
  assert.equal(scalesFor('steel').porosity.min, 0)
})
test('Совместная история трёх материалов и сохранение стального образца с веткой', () => {
  const s = run.clone()
  s.change(13.45, presets[4])
  const list = [s, s.withSpecimen('birch'), s.withSpecimen('brick')]
  const data = readExperiment(JSON.stringify({ version: 1, runs: list, years: 37 }))
  assert.deepEqual(
    data.runs.map((r) => r.material),
    ['steel', 'birch', 'brick'],
  )
  for (const t of [0, 1.3, 13.45, 37, 500, 10]) {
    const f = s.sample(t)
    assert.deepEqual(data.runs[0].sample(t), f)
    for (const r of data.runs) assert.deepEqual(r.sample(t).weather, f.weather)
  }
  assert.deepEqual(s.withSpecimen('brick').withSpecimen('steel').sample(64), s.sample(64))
})
test('Фронт стали отступает по всем шести граням с субмиллиметрового износа, срез обратим', () => {
  const mesh = fragmentSurfaces()
  try {
    const fresh = frame(run, 0)
    const [g] = mesh.update(fresh, whole)
    const initial = g.boundingBox.clone()
    assert.deepEqual(initial.min.toArray(), [-125, 0, -60])
    assert.deepEqual(initial.max.toArray(), [125, 65, 60])
    const [small] = mesh.update(frame(run, 1), whole)
    assert.ok(small.boundingBox.max.y < 65 && small.boundingBox.max.y > 64)
    const f = frame(run, 100)
    const [old] = mesh.update(f, whole)
    const box = old.boundingBox.clone()
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(box.min[axis] > initial.min[axis] && box.max[axis] < initial.max[axis])
      const [cut] = mesh.update(f, { ...whole, cut: axis })
      assert.ok(Math.abs(cut.boundingBox.max[axis] - (axis === 'y' ? 32.5 : 0)) < 0.001)
      assert.equal(
        cut.attributes.crack.array.some((v) => v !== 0),
        false,
      )
    }
    assert.deepEqual(mesh.update(f, whole)[0].boundingBox, box)
    assert.deepEqual(mesh.update(fresh, whole)[0].boundingBox, initial)
  } finally {
    mesh.dispose()
  }
})
