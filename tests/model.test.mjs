import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModel, DEFAULT_SEED, presets } from '../src/model.js'
import { Experiment, HOUR, MAX_YEARS } from '../src/experiment.js'
import { findEvents } from '../src/events.js'

const main = new Experiment()
const model = main.at(0).model
const desert = presets.find((c) => c.id === 'sahara')
const SIZE = 50 * 13 * 24

test('Исходный кирпич остаётся тем же образцом при явном и неявном номере', () => {
  const original = createModel({ ...presets[0], seed: DEFAULT_SEED })
  assert.equal(DEFAULT_SEED, 307197)
  assert.deepEqual(original.material(), model.material())
  assert.deepEqual(original.sample(50), model.sample(50))
  const { stats } = original.sample(50)
  assert.equal(stats.loss, 1046 / SIZE)
  assert.equal(stats.cycles, 2250)
  assert.ok(Math.abs(stats.damage - 0.2299187372193537) < 1e-8)
})

test('Номер образца меняет поры и повреждения, но сохраняет всю последовательность погоды', () => {
  const a = createModel({ ...presets[0], seed: 1 })
  const b = createModel({ ...presets[0], seed: 2 })
  const c = createModel({ ...presets[1], seed: 1 })
  assert.deepEqual(c.material(), a.material())
  for (const key of ['phi', 'resistance', 'multiplier']) {
    const field = a.material()[key]
    assert.ok(field instanceof Float32Array)
    assert.equal(field.length, SIZE)
    assert.ok(field.every((value) => Number.isFinite(value) && value > 0))
    assert.notDeepEqual(field, b.material()[key])
  }
  const { phi } = a.material()
  assert.deepEqual(a.sample(0).fields.porosity, phi)
  let near = 0,
    far = 0
  for (let i = 0; i < SIZE; i++) {
    if (i % 50 >= 25) continue
    near += Math.abs(phi[i] - phi[i + 1])
    far += Math.abs(phi[i] - phi[i + 25])
  }
  assert.ok(near < far)
  for (let t = 0; t < 4380; t++) {
    assert.deepEqual(a.weather(t / 4380), b.weather(t / 4380))
    assert.deepEqual(model.weather(t / 4380), a.weather(t / 4380))
  }
  assert.notDeepEqual(a.sample(50).fields.damage, b.sample(50).fields.damage)
  assert.notDeepEqual(a.dose(50), b.dose(50))
  assert.equal(a.cycles(50), b.cycles(50))
  const cells = Uint16Array.from([0, 500, 10170, 15599])
  const damage = a.sample(50).fields.damage
  assert.deepEqual(
    a.damageAt(cells, 50),
    Float32Array.from(cells, (i) => damage[i]),
  )
  assert.deepEqual(createModel({ ...presets[0], seed: 1 }).sample(50), a.sample(50))
})

test('Полная перемотка воспроизводит объём и погоду без зависимости от порядка кадров', () => {
  const t = 52.417
  const forward = model.sample(t)
  model.sample(MAX_YEARS)
  model.sample(0)
  assert.deepEqual(model.sample(t), forward)
  assert.deepEqual(createModel(presets[0]).sample(t), forward)
  assert.deepEqual(model.weather(t), forward.weather)
  assert.deepEqual(model.weather(0), model.weather(1234))
  const detached = model.sample(t)
  detached.fields.temp[0] += 10
  assert.deepEqual(model.sample(t), forward)
})

test('Погода в заданных пределах, прогрев поверхности и зимний лёд', () => {
  const summer = model.sample(0),
    winter = model.sample(0.5)
  const lower = 25 + 50 * 13 * 12,
    upper = lower + 50 * 12
  assert.equal(summer.weather.rain, 0)
  assert.equal(summer.weather.snowCover, 0)
  assert.ok(summer.weather.light > 0.9)
  assert.ok(summer.fields.temp[upper] > summer.fields.temp[lower])
  assert.ok(summer.fields.water[upper] < summer.fields.water[lower])
  assert.equal(summer.stats.ice, 0)
  assert.ok(winter.stats.ice > 0)
  assert.ok(winter.stats.temp < 0)
  assert.ok(winter.stats.cycles > 0)
  assert.equal(model.cycles(3.125, 1.125), 2 * model.cycles(1))
  assert.equal(model.cycles(1.36), model.sample(1.36).stats.cycles)
  for (const climate of presets) {
    const m = createModel(climate)
    for (let i = 0; i < 4380; i++) {
      const w = m.weather(i / 4380)
      assert.ok(w.temp >= climate.min && w.temp <= climate.max)
      assert.ok(w.humidity >= 0 && w.humidity <= 100)
      for (const field of ['rain', 'snow', 'snowCover', 'light', 'sun'])
        assert.ok(w[field] >= 0 && w[field] <= 1)
    }
  }
})

test('Насыщение ограничено, доля льда не превышает общую влагу, потеря объёма монотонна', () => {
  for (const climate of [
    ...presets,
    { ...presets[0], min: -65, max: 65, sun: 100, wind: 30, rain: 4000, humidity: 0 },
    { ...presets[0], min: 40, max: 65, sun: 0, wind: 0, rain: 0, humidity: 100 },
  ]) {
    const m = createModel(climate)
    let previous
    for (const years of [0, 0.3, 0.5, 0.75, 1, 25, 100, 1000, MAX_YEARS]) {
      const { fields: f, stats } = m.sample(years)
      for (const field of Object.values(f)) assert.equal(field.length, SIZE)
      let lost = 0
      for (let i = 0; i < SIZE; i++) {
        assert.ok(f.water[i] >= f.ice[i] && f.water[i] <= 1 && f.ice[i] >= 0)
        assert.ok(f.stress[i] >= 0 && Number.isFinite(f.stress[i]))
        assert.ok(Number.isFinite(f.temp[i]))
        assert.ok(f.damage[i] >= 0 && f.damage[i] <= 1)
        assert.ok(f.porosity[i] >= 0 && f.porosity[i] <= 1)
        assert.ok(f.loss[i] >= 0 && f.loss[i] <= 1)
        if (previous) assert.ok(f.damage[i] >= previous.damage[i] && f.loss[i] >= previous.loss[i])
        if (f.loss[i] >= 0.5) lost++
      }
      assert.equal(stats.loss, lost / SIZE)
      previous = f
    }
  }
})

test('Нулевая подача осадков исключает дождь, снег и снежный покров', () => {
  const c = { ...desert, rain: 0 }
  const run = new Experiment(c)
  const m = run.at(0).model
  for (let i = 0; i < 4380; i++) {
    const w = m.weather(i / 4380)
    assert.equal(w.rain + w.snow + w.snowCover, 0)
  }
  assert.equal(m.cycles(MAX_YEARS), 0)
  assert.equal(
    findEvents(run, 0).some((e) => e.years <= 1),
    false,
  )
  assert.ok(m.sample(100).stats.loss < model.sample(100).stats.loss)
})

test('Ветвь наследует накопленное повреждение в произвольный час без роста в момент перехода', () => {
  const t = 51.84162
  const branch = main.clone()
  const atCut = main.sample(t)
  branch.change(t, desert)
  assert.deepEqual(branch.sample(t - 0.01), main.sample(t - 0.01))
  assert.deepEqual(branch.sample(t).fields.damage, atCut.fields.damage)
  assert.deepEqual(branch.sample(t).fields.loss, atCut.fields.loss)
  assert.ok(branch.sample(100).stats.loss >= atCut.stats.loss)
  assert.ok(branch.sample(100).stats.loss < main.sample(100).stats.loss)
  const unchanged = main.clone()
  unchanged.change(t, presets[0])
  assert.ok(Math.abs(unchanged.sample(200).stats.damage - main.sample(200).stats.damage) < 1e-6)
})

test('Метки указывают на реальные события и меняются вместе с ветвью', () => {
  const run = main.clone()
  const events = findEvents(run, 0)
  const [rain, frost, snow] = ['Дождь', 'Мороз', 'Снегопад'].map((name) =>
    events.find((e) => e.name === name),
  )
  assert.ok(model.weather(rain.years).rain > 0)
  assert.ok(model.sample(rain.years + 2 * HOUR).stats.water > model.sample(rain.years - 4 * HOUR).stats.water)
  assert.ok(model.weather(snow.years).snow > 0)
  assert.ok(model.weather(frost.years).temp < 0)
  assert.ok(
    [rain, frost, snow].every((e) => e.years > 0 && e.years <= 1 && model.weather(e.years).light >= 0.5),
  )
  const milestones = events.filter((e) => e.years > 1)
  assert.equal(milestones.length, 4)
  for (const [i, limit] of [1 / SIZE, 0.1, 0.5, 1].entries()) {
    const t = milestones[i].years
    assert.ok(run.sample(t).stats.loss >= limit)
    assert.ok(run.sample(t - 2 * HOUR).stats.loss < limit)
  }
  assert.equal(findEvents(run, MAX_YEARS).length, 4)
  run.change(0.032, desert)
  const changed = findEvents(run, 0.032)
  assert.ok(changed.every((e) => e.name !== 'Снегопад' && e.name !== 'Мороз'))
  assert.ok(changed.find((e) => e.name === 'Начало выкрашивания').years > milestones[0].years)
  assert.equal(findEvents(main, 0).length, 7)
})
