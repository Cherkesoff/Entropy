import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment, MAX_YEARS, readExperiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { sedimentState } from '../src/sediment.js'

const materials = ['brick', 'birch', 'concrete', 'steel']
const specimen = (material, config = presets[0]) => new Experiment({ ...config, material, seed: 307197 })
function inventory(run, year) {
  const frame = run.sample(year)
  const { soil, removed, looseness, totals: s } = sedimentState(run, frame)
  assert.ok(soil instanceof Float32Array && soil.length === removed.length)
  assert.ok(soil.every((v, i) => v >= 0 && v <= removed[i]))
  assert.equal(soil.reduce((a, b) => a + b) / soil.length, s.soil)
  assert.ok(looseness instanceof Float32Array && looseness.length === removed.length)
  assert.ok(looseness.every((v) => v >= 0 && v <= 1))
  for (const key of ['wind', 'water', 'soil', 'decayed']) assert.ok(s[key] >= 0 && s[key] <= 1)
  if (run.material !== 'birch') assert.equal(s.decayed, 0)
  const exit = s.wind + s.water + s.soil + s.decayed
  assert.ok(Math.abs(s.removed - exit) < 1e-14)
  assert.ok(Math.abs((s.adherent ?? 0) + s.chips + s.grit + s.fines + exit - frame.stats.loss) < 1e-12)
  return s
}

test('Перегной накапливается и затем минерализуется, даже после исчезновения трухи', () => {
  const birch = specimen('birch')
  const young = inventory(birch, 50),
    old = inventory(birch, 500),
    ancient = inventory(birch, 3000)
  assert.ok(young.soil > 0 && old.soil > young.soil)
  assert.ok(ancient.soil > 0 && ancient.soil < old.soil)
  assert.ok(ancient.decayed > old.decayed && old.decayed > young.decayed)
  const late = inventory(birch, MAX_YEARS)
  assert.ok(late.soil < ancient.soil && late.decayed > ancient.decayed)
  assert.deepEqual(inventory(birch, 500), old)
  const rock = specimen('birch', { ...presets[0], ground: 'stone' })
  const result = inventory(rock, 500)
  assert.equal(result.soil, 0)
  assert.ok(result.decayed > 0)
})

test('Ветер и дождь дают раздельные потоки, смена климата сохраняет предыдущие отложения', () => {
  for (const material of materials) {
    const run = specimen(material)
    const cut = 150.5
    const base = inventory(run, cut)
    assert.ok(base.soil > 0)
    const dry = run.clone(),
      wet = run.clone()
    dry.change(cut, { ...presets[1], rain: 0, wind: 17, ground: 'stone' })
    wet.change(cut, { ...presets[2], wind: 0, ground: 'stone' })
    for (const fork of [dry, wet]) assert.deepEqual(inventory(fork, cut), base)
    const air = inventory(dry, cut + 50),
      rain = inventory(wet, cut + 50)
    assert.ok(air.wind > base.wind && rain.water > base.water)
    assert.equal(air.water, base.water)
    assert.equal(rain.wind, base.wind)
    assert.equal(air.soil, base.soil)
    if (material !== 'birch') assert.equal(rain.soil, base.soil)
    wet.change(cut + 50, presets[3])
    const held = inventory(wet, 800)
    inventory(wet, MAX_YEARS)
    assert.deepEqual(inventory(wet, cut), base)
    const loaded = readExperiment(JSON.stringify({ version: 1, years: 800, runs: [wet] }))
    assert.deepEqual(inventory(loaded.runs[0], 800), held)
  }
})

test('Бетон сохраняет большую долю крупной фракции в участках с заполнителем', () => {
  const e = specimen('concrete')
  const f = e.sample(500)
  const { chips } = sedimentState(e, f)
  const bins = [
    { lost: 0, coarse: 0 },
    { lost: 0, coarse: 0 },
  ]
  for (let i = 0; i < chips.length; i++) {
    const a = f.fields.aggregate[i]
    if (f.fields.loss[i] < 0.5 || (a >= 0.1 && a <= 0.9)) continue
    const b = bins[Number(a > 0.9)]
    b.coarse += chips[i]
    b.lost++
  }
  assert.ok(bins.every((b) => b.lost > 0))
  assert.ok(bins[1].coarse / bins[1].lost > bins[0].coarse / bins[0].lost)
})

test('Щепки продолжают слёживаться при смене погоды, уплотнение не расходует сухую древесину', () => {
  const run = specimen('birch')
  const cut = 60
  const before = sedimentState(run, run.sample(cut))
  const fork = run.clone()
  fork.change(cut, { ...presets[1], rain: 0, wind: 0, ground: 'stone' })
  assert.deepEqual(sedimentState(fork, fork.sample(cut)).looseness, before.looseness)
  const later = sedimentState(fork, fork.sample(cut + 20))
  let count = 0
  for (let i = 0; i < before.looseness.length; i++) {
    if (!(before.looseness[i] > 0)) continue
    assert.ok(later.looseness[i] < before.looseness[i])
    assert.equal(later.removed[i], before.removed[i])
    count++
  }
  assert.ok(count > 0)
})
