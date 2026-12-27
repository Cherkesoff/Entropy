import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment, readExperiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { masonryEvents } from '../src/masonryModel.js'
import { gravitySample, installGravity } from '../src/gravityFrame.js'
import { buildGravity, prepareEngine } from '../src/gravitySolver.js'
import { simulate, YEAR } from '../src/rigidEpisode.js'
import { shapeOf } from '../src/erosionShape.js'

const wall = () => new Experiment({ ...presets[0], material: 'wall', mortar: 'lime', seed: 42 })

test('Ускорение свободного падения и зависимость времени от высоты без готового места посадки', async () => {
  await prepareEngine()
  const drop = (height) => {
    const e = {
      id: 0,
      kind: 'brick',
      x: 0,
      y: height,
      z: 0,
      sx: 90,
      sy: 50,
      sz: 70,
      loss: 0,
      mass: 1,
      damage: 0,
      water: 0,
      bed: -1,
    }
    const frame = {
      years: 1,
      masonry: { elements: [e], seed: 42, width: 90 },
      weather: { wind: 0 },
      ground: 'stone',
    }
    return simulate(frame, [], [{ kind: 'brick', id: 0 }], { brickYears: [Infinity], plateYears: [] }, [])
  }
  const high = drop(640),
    low = drop(220)
  const at = (clip, t) => {
    const a = clip.records[0].keys
    for (let i = 0; i < a.length; i += 8) if (Math.abs(a[i] - t) < 1e-5) return a[i + 2]
    assert.fail('Отсутствует промежуточный кадр')
  }
  const hit = (c) => c.events.find((e) => e.type === 'hit')
  assert.ok(Math.abs((640 - at(high, 0.2)) * 0.001 - 0.5 * 9.81 * 0.2 ** 2) < 0.009)
  assert.ok(hit(high).t > hit(low).t + 0.1)
  assert.ok(high.rest.every((b) => b.y > 0 && Number.isFinite(b.x) && Number.isFinite(b.z)))
  assert.ok(high.seconds !== low.seconds)
})

test('Одинаковый удар выбивает слабую опору и сохраняет прочную', async () => {
  await prepareEngine()
  for (const bondEnergy of [0.045, 15]) {
    const elements = [25, 610].map((y, id) => ({
      id,
      kind: 'brick',
      x: id * 30,
      y,
      z: 0,
      row: id + 1,
      sx: 120,
      sy: 50,
      sz: 70,
      loss: 0,
      mass: 1,
      damage: 0,
      water: 0,
      bed: -1,
      bondEnergy,
    }))
    const clip = simulate(
      { years: 1, masonry: { elements, seed: 42, width: 1030 }, weather: { wind: 0 }, ground: 'stone' },
      [],
      [{ kind: 'brick', id: 1 }],
      { brickYears: [Infinity, Infinity], plateYears: [] },
      [],
    )
    const hit = clip.events.find((e) => e.type === 'hit' && e.other === 0)
    assert.ok(hit)
    const secondary = clip.events.find((e) => e.type === 'release' && e.cause === 'impact' && e.index === 0)
    if (bondEnergy > 1) assert.equal(secondary, undefined)
    else assert.ok(secondary && secondary.t >= hit.t)
  }
})

test('Износ, удары и обрушение передают движение без дублирования кирпичей и изменения массы', async () => {
  const run = wall()
  const steps = []
  const result = await buildGravity(run.toJSON(), (v) => steps.push(v))
  installGravity(run, result)
  assert.equal(steps.at(-1), 1)
  // Secondary impacts are exercised with controlled bond strengths above.
  assert.ok(result.summary.splits > 0)
  assert.ok(result.summary.impacts > 0)
  let turn = false
  for (const clip of result.clips) {
    for (const rec of clip.records) assert.ok(rec.keys.every(Number.isFinite))
    for (const event of clip.events) {
      if (event.type === 'split') assert.ok(event.severity > event.fractureWork && event.energy > 0)
      if (event.type === 'release' && event.cause === 'impact') {
        assert.ok(
          clip.events.some((e) => e.type === 'hit' && e.other === event.index && e.t <= event.t + 0.0001),
        )
      }
    }
    assert.ok(clip.rest.every((b) => b.y >= -0.2))
    if (clip.rest.some((b) => Math.abs(b.q[0]) > 0.4 || Math.abs(b.q[2]) > 0.4)) turn = true
    for (const fraction of [0, 0.5, 1]) {
      const f = gravitySample(run, clip.years, { ...clip, fraction }, result)
      const groups = new Map()
      for (const b of f.masonry.bodies) {
        if (!groups.has(b.index)) groups.set(b.index, [])
        groups.get(b.index).push(b)
        assert.ok(Math.abs(Math.hypot(...b.q) - 1) < 1e-4)
      }
      for (const set of groups.values()) {
        const e = f.masonry.elements[set[0].index]
        const coverage = new Uint8Array(e.erosion.solid.length)
        assert.equal(new Set(set.map((b) => b.part)).size, set.length)
        for (const b of set) {
          const shape = shapeOf(e, b.cells)
          for (let d = 0; d < 3; d++) {
            assert.ok(Math.abs(b.size[d] - shape.size[d]) < 0.01)
            assert.ok(Math.abs(b.offset[d] - shape.offset[d]) < 0.01)
          }
          if (!b.cells) assert.equal(set.length, 1)
          for (const cell of b.cells ?? coverage.keys()) assert.equal(coverage[cell]++, 0)
        }
        let absent = 0
        for (let i = 0; i < coverage.length; i++) {
          if (coverage[i]) continue
          assert.ok(e.erosion.solid[i] <= 0.02)
          absent += e.erosion.solid[i]
        }
        const original = e.sx * e.sy * e.sz
        const missing = (absent * original) / coverage.length
        assert.ok(
          Math.abs(set.reduce((sum, b) => sum + b.volume, 0) + missing - shapeOf(e).volume) < original * 1e-6,
        )
        assert.ok(Math.abs(set.reduce((sum, b) => sum + b.frac, 0) + missing / shapeOf(e).volume - 1) < 1e-5)
      }
    }
  }
  assert.ok(turn)
  assert.ok(!masonryEvents(run).some((e) => e.kind === 'plaster'))
  // With local erosion, dislodging a neighbour and splitting a brick can occur
  // at different instants. Both must have a physical episode on the timeline.
  assert.equal(
    masonryEvents(run).some((e) => e.secondary),
    result.summary.secondary > 0,
  )
  const event = masonryEvents(run).find((e) => e.broken)
  assert.ok(event && event.duration * YEAR > 0)
  const replay = (fraction) => run.sample(event.years, { ...event, fraction }).masonry.bodies
  const first = replay(0.47)
  assert.notDeepEqual(first, replay(1))
  run.sample(50000)
  assert.deepEqual(first, replay(0.47))
  assert.deepEqual(run.sample(50000).masonry.bodies, [])
  const file = JSON.stringify({ version: 1, years: 150, runs: [run] })
  const restored = readExperiment(file).runs[0]
  const second = await buildGravity(restored.toJSON())
  assert.deepEqual(second.summary, result.summary)
  assert.deepEqual(second.events, result.events)
  assert.deepEqual(gravitySample(restored, 150, null, second).masonry.bodies, run.sample(150).masonry.bodies)
})
test('Отделившиеся пластины имеют независимые траектории, часть остаётся на поверхности', async () => {
  const run = new Experiment({ ...presets[0], material: 'plastered', plaster: 'lime', seed: 307197 })
  const table = await buildGravity(run.toJSON())
  installGravity(run, table)
  const e = masonryEvents(run).find((e) => e.kind === 'plaster')
  const snapshot = (fraction) => run.sample(e.years, { ...e, fraction })
  const a = snapshot(0),
    b = snapshot(0.5),
    c = snapshot(1)
  assert.ok(c.masonry.plates.length > 0)
  assert.notDeepEqual(a.masonry.plates, b.masonry.plates)
  assert.deepEqual(b.masonry.plates, snapshot(0.5).masonry.plates)
  assert.ok(table.clips.some((c) => c.rest.some((b) => b.face === 'top' && b.y > 50)))
  assert.ok(table.clips.some((c) => c.rest.some((b) => b.y < 10)))
  assert.equal(table.summary.splits, 0)
})
