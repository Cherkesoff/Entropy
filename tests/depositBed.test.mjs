import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { fractureState, warmFracture } from '../src/fractureMotion.js'
import { sedimentState } from '../src/sediment.js'
import { createBed, PITCH, WIDTH, DEPTH } from '../src/depositBed.js'

function reconstruct(run, t, bed) {
  const frame = run.sample(t)
  frame.fractures = fractureState(run, frame)
  frame.sediment = sedimentState(run, frame)
  bed.rebuild(frame)
  return frame
}
function volume(field) {
  return (field.reduce((a, b) => a + b, 0) * PITCH * PITCH) / 1950000
}

test('Слой сохраняет объём каждой фракции и не меняет материал при перемотке', () => {
  const run = new Experiment(),
    bed = createBed()
  let prior
  for (const year of [0, 50, 1519, 5000, 50000, 1519, 0]) {
    const f = reconstruct(run, year, bed)
    for (const name of ['chips', 'grit', 'fines']) {
      assert.ok(bed[name].every((x) => Number.isFinite(x) && x >= 0))
      assert.ok(Math.abs(volume(bed[name]) - f.sediment.totals[name]) < 1e-6)
    }
    assert.ok(Math.abs(volume(bed.total) + f.sediment.totals.removed - f.stats.loss) < 1e-6)
    if (year === 1519) {
      assert.ok(bed.height(0, 0) > 0)
      if (prior) assert.deepEqual(bed.total, prior)
      prior = bed.total.slice()
    }
    if (!year) assert.ok(bed.total.every((x) => x === 0))
  }
})

test('Уже осыпавшиеся крупинки не следуют за более поздними разломами', () => {
  const run = new Experiment(),
    bed = createBed()
  const frame = reconstruct(run, 150, bed)
  const at150 = bed.total.slice(),
    origins = frame.fractures.origins.slice()
  const late = reconstruct(run, 1519, bed)
  for (let i = 0; i < 15600; i++)
    if (frame.fields.loss[i] >= 0.5) {
      assert.ok(Number.isFinite(origins[i * 2]))
      assert.equal(origins[i * 2], late.fractures.origins[i * 2])
      assert.equal(origins[i * 2 + 1], late.fractures.origins[i * 2 + 1])
    }
  const clone = run.clone()
  while (warmFracture(clone, 50000)) {}
  reconstruct(clone, 150, bed)
  assert.deepEqual(bed.total, at150)
})

test('Высота для крошки и осадков совпадает с треугольниками слоя', () => {
  const bed = createBed(),
    p = (WIDTH - 1) / 2 + WIDTH * ((DEPTH - 1) / 2)
  for (const name of ['total', 'grit']) {
    bed[name][p] = 1
    bed[name][p + 1] = 2
    bed[name][p + WIDTH] = 5
    bed[name][p + WIDTH + 1] = 7
  }
  assert.equal(bed.height(PITCH * 0.25, PITCH * 0.25), 2.25)
  assert.equal(bed.height(PITCH * 0.75, PITCH * 0.75), 5.25)
  assert.equal(bed.sample(PITCH * 0.6, PITCH * 0.6, {}).height, bed.height(PITCH * 0.6, PITCH * 0.6))
  assert.equal(bed.height(2000, 0), 0)
})
