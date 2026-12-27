import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModel, presets } from '../src/model.js'
import { birchDimensions, birchIce, equilibriumWater } from '../src/birchModel.js'
import { Experiment, HOUR, MAX_YEARS, readExperiment } from '../src/experiment.js'

const wood = (climate = presets[0], options = {}) => ({ ...climate, ...options, material: 'birch' })
const main = new Experiment(wood())
const birch = main.at(0).model
const brick = new Experiment(presets[0]).at(0).model
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length

test('Равновесная влажность, изменение размеров по трём осям и замерзание свободной воды', () => {
  assert.ok(Math.abs(equilibriumWater(20, 0.65) - 0.12) < 0.0005)
  assert.ok(equilibriumWater(20, 0.9) > equilibriumWater(20, 0.65))
  assert.ok(equilibriumWater(40, 0.65) < equilibriumWater(20, 0.65))
  assert.equal(birchIce(-25, 0.23), 0)
  assert.equal(birchIce(2, 0.8), 0)
  assert.ok(birchIce(-10, 0.8) > 0 && birchIce(-10, 0.8) < 0.5)
  const ref = birchDimensions(20, 0.12)
  for (const v of Object.values(ref)) assert.equal(v, 0)
  for (const [moisture, sign] of [
    [0.08, -1],
    [0.26, 1],
  ]) {
    const d = birchDimensions(30, moisture)
    assert.ok(Math.abs(d.deltaLength - 250 * 3.8e-6 * 10) < 1e-10)
    const radial = (sign * d.deltaHeight) / 65
    const tangential = (sign * d.deltaWidth) / 120
    const longitudinal = (sign * d.deltaLong) / 250
    assert.ok(tangential > radial && radial > longitudinal && longitudinal > 0)
  }
})

test('У образцов одна погода и разные материал, температурная инерция и скорость старения', () => {
  const other = createModel(wood(presets[0], { seed: 351 }))
  for (let k = 0; k < 4380; k++) {
    const t = k / 4380
    assert.deepEqual(birch.weather(t), brick.weather(t))
    assert.deepEqual(other.weather(t), brick.weather(t))
  }
  assert.notDeepEqual(birch.sample(0).fields.temp, brick.sample(0).fields.temp)
  assert.notDeepEqual(birch.dose(1), brick.dose(1))
  assert.notDeepEqual(birch.dose(1), other.dose(1))
  assert.deepEqual(birch.sample(0).fields.porosity, birch.material().phi)
  for (const field of ['phi', 'resistance', 'multiplier']) {
    const a = birch.material()[field]
    assert.equal(a.length, 15600)
    assert.notDeepEqual(a, other.material()[field])
    let along = 0,
      across = 0
    for (let i = 0; i < a.length - 650; i++) {
      if (i % 50 === 49) continue
      along += Math.abs(a[i + 1] - a[i])
      across += Math.abs(a[i + 650] - a[i])
    }
    assert.ok(along < across)
  }
})

test('Ливень увлажняет торец быстрее сердцевины и боковой поверхности', () => {
  let t = 0
  while (t < 1 && birch.weather(t).rain < 0.7) t += 2 * HOUR
  assert.ok(t < 1)
  const before = birch.sample(t - 6 * HOUR)
  const after = birch.sample(t + 2 * HOUR)
  const change = (i) => after.fields.water[i] - before.fields.water[i]
  const end = change(6 * 50 + 12 * 650)
  const middle = change(25 + 6 * 50 + 12 * 650)
  const side = change(25 + 6 * 50)
  assert.ok(end > 0 && end > middle && end > side)
  assert.ok(after.stats.deltaWidth > before.stats.deltaWidth)
  assert.ok(after.stats.deltaHeight > before.stats.deltaHeight)
  assert.ok(after.stats.stress > 0)
})

test('Сырость и температура действуют совместно, влажный грунт ускоряет разрушение низа', () => {
  const warm = wood(presets[2])
  const humid = createModel(warm)
  const dry = createModel({ ...warm, wind: 0, humidity: 24, rain: 0 })
  const cold = createModel({ ...warm, min: -35, max: -15 })
  const earth = createModel(wood(presets[0], { ground: 'soil' }))
  const stone = createModel(wood(presets[0], { ground: 'stone' }))
  assert.ok(mean(humid.dose(1)) > mean(dry.dose(1)))
  assert.ok(mean(humid.dose(1)) > mean(cold.dose(1)))
  assert.ok(mean(earth.dose(1)) > mean(stone.dose(1)))
  const bottom = 25 + 12 * 650
  assert.ok(earth.dose(1)[bottom] > stone.dose(1)[bottom])
  assert.ok(humid.sample(10).stats.loss > dry.sample(10).stats.loss)
  assert.ok(humid.sample(10).stats.loss > cold.sample(10).stats.loss)
  assert.ok(birch.sample(30).stats.loss > createModel(wood(presets[1])).sample(30).stats.loss)
})

test('Смена климата сохраняет дозу берёзы, повторный расчёт и перемотка воспроизводятся', () => {
  const branch = main.clone()
  const day = 5.651321
  branch.change(day, presets[2])
  assert.equal(branch.material, 'birch')
  assert.deepEqual(branch.sample(day - 1), main.sample(day - 1))
  assert.deepEqual(branch.sample(day).fields.damage, main.sample(day).fields.damage)
  const section = branch.at(day)
  const indices = [0, 25, 87, 3210, 7822, 13551, 15599]
  const dates = section.model.lossTimes(indices, section.dose, day)
  for (const index of indices) {
    const t = dates[index]
    if (t <= day) continue
    assert.ok(t < MAX_YEARS)
    assert.ok(branch.sample(t - HOUR / 60).fields.loss[index] < 0.5)
    assert.ok(branch.sample(t).fields.loss[index] >= 0.5)
  }
  const time = day + 1.7
  const forward = branch.sample(time)
  assert.deepEqual(
    section.model.damageAt(indices, time, section.dose, day),
    Float32Array.from(indices, (i) => forward.fields.damage[i]),
  )
  branch.sample(MAX_YEARS)
  branch.sample(0)
  assert.deepEqual(branch.sample(time), forward)
  assert.deepEqual(branch.clone().sample(time), forward)
  const file = JSON.stringify({ version: 1, years: time, runs: [branch] })
  assert.deepEqual(readExperiment(file).runs[0].sample(time), forward)
})

test('По всем сценариям поля ограничены, после утраты тела размеры отсутствуют', () => {
  const configs = [
    ...presets,
    { ...presets[0], min: -65, max: 65, wind: 30, sun: 100, humidity: 0, rain: 4000 },
  ]
  let hasIce = false
  for (const c of configs) {
    const m = createModel(wood(c))
    let previous = 0
    for (const t of [0, 0.1, 0.5, 0.83, 1.9, 20, 500, MAX_YEARS]) {
      const { fields, stats } = m.sample(t)
      for (let i = 0; i < 15600; i++) {
        assert.ok(Number.isFinite(fields.temp[i]) && Number.isFinite(fields.stress[i]))
        assert.ok(fields.water[i] >= 0 && fields.water[i] <= 1)
        assert.ok(fields.ice[i] >= 0 && fields.ice[i] <= Math.max(0, fields.water[i] - 0.3) + 1e-6)
        assert.ok(fields.damage[i] >= 0 && fields.damage[i] <= 1)
        assert.ok(fields.porosity[i] > 0 && fields.porosity[i] <= 1)
      }
      hasIce ||= stats.ice > 0
      assert.ok(stats.loss >= previous)
      previous = stats.loss
      for (const field of ['deltaLength', 'deltaLong', 'deltaWidth', 'deltaHeight']) {
        if (stats.loss === 1) assert.equal(stats[field], null)
        else assert.ok(Number.isFinite(stats[field]))
      }
    }
  }
  assert.ok(hasIce)
})
