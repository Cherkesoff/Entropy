import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filmPlan, resolution } from '../src/filmPlan.js'

const spec = { from: 30, to: 500, seconds: 15, fps: 30, camera: 'orbit', mode: 'cinema' }
test('Movie dimensions and linear clock are independent of device speed', () => {
  assert.deepEqual(resolution(1080, 'wide'), { width: 1920, height: 1080 })
  assert.deepEqual(resolution(720, 'tall'), { width: 720, height: 1280 })
  assert.deepEqual(resolution(2160, 'square'), { width: 2160, height: 2160 })
  const { count, frame } = filmPlan({ ...spec, mode: 'linear', camera: 'fixed' })
  assert.equal(count, 450)
  assert.equal(frame(0).age, 30)
  assert.equal(frame(449).age, 500)
  assert.equal(frame(448).pose.orbit, 0)
  assert.equal(frame(449).compare, 0)
  assert.throws(() => filmPlan({ ...spec, to: 30 }))
  assert.throws(() => filmPlan({ ...spec, to: 50001 }))
})
test('Cinematic replay advances physical fractions, then returns to the initial orbit for comparison', () => {
  const events = [
    { years: 14, travel: 900 },
    { years: 175.71, travel: 62 },
    { years: 176, travel: 50 },
    { years: 395, cells: 680 },
  ]
  const { count, frame, highlights } = filmPlan(spec, events)
  assert.deepEqual(
    highlights.map((e) => e.years),
    [175.71, 395],
  )
  const frames = Array.from({ length: count }, (_, i) => frame(i))
  for (const e of highlights) {
    const replay = frames.filter((f) => f.event === e)
    assert.equal(replay[0].fraction, 0)
    assert.equal(replay.at(-1).fraction, 1)
    assert.ok(replay.every((f) => f.age === e.years))
  }
  assert.equal(frames.at(-1).age, spec.to)
  assert.equal(frames.at(-1).compare, 1)
  assert.ok(Math.abs(frames.at(-1).pose.orbit) < 1e-8)
  for (let i = 1; i < count; i++) assert.ok(frames[i].age >= frames[i - 1].age)
})
test('Events very close to the crop boundaries keep the date monotone', () => {
  for (const seconds of [5, 15, 30, 60]) {
    const p = filmPlan({ ...spec, seconds }, [{ years: 30.001 }, { years: 499.999 }])
    for (let i = 1; i < p.count; i++) assert.ok(p.frame(i).age >= p.frame(i - 1).age)
  }
})
