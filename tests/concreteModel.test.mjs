import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModel, presets } from '../src/model.js'
import { concreteFrozen, transferDamage } from '../src/concreteModel.js'
import { Experiment, readExperiment, HOUR, MAX_YEARS } from '../src/experiment.js'
import { grainStructure } from '../src/grains.js'
import { visibleBreaks } from '../src/fractureEvents.js'

const settings = (p = presets[0], options = {}) => ({ ...p, ...options, material: 'concrete' })
const main = new Experiment(settings()),
  model = main.at(0).model
const brick = createModel(presets[0])
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length

test('При одинаковой погоде бетон отличается от кирпича по прогреву, влаге и расширению', () => {
  for (let step = 0; step < 4380; step++)
    assert.deepEqual(model.weather(step / 4380), brick.weather(step / 4380))
  const fresh = model.sample(0)
  assert.ok(fresh.stats.porosity > 0.1 && fresh.stats.porosity < 0.16)
  assert.ok(fresh.stats.porosity < brick.sample(0).stats.porosity)
  assert.notDeepEqual(fresh.fields.temp, brick.sample(0).fields.temp)
  assert.notDeepEqual(fresh.fields.water, brick.sample(0).fields.water)
  assert.ok(model.sample(0.5).stats.ice > 0)
  assert.ok(model.sample(100).stats.loss < brick.sample(100).stats.loss)
  for (const t of [0, 0.5, 25.3, 500]) {
    const stats = model.sample(t).stats
    assert.ok(Math.abs(stats.deltaLength - 250 * 1e-5 * (stats.temp - 20)) < 1e-12)
  }
  assert.ok(model.cycles(1) > 0)
  assert.equal(model.cycles(3.2, 1.2), 2 * model.cycles(1))
})

test('Один образец сохраняет каменные включения и слабые контакты при смене погоды', () => {
  const { aggregate, itz, resistance, multiplier, phi } = model.material()
  const fresh = main.sample(0)
  assert.deepEqual(fresh.fields.aggregate, aggregate)
  assert.deepEqual(fresh.fields.itz, itz)
  assert.deepEqual(fresh.fields.porosity, phi)
  assert.ok(mean(aggregate) > 0.25 && mean(aggregate) < 0.6)
  const copy = createModel(settings(presets[2]))
  const other = createModel(settings(presets[0], { seed: 1 }))
  assert.deepEqual(copy.material(), model.material())
  assert.notDeepEqual(other.material().aggregate, aggregate)
  assert.notDeepEqual(other.dose(1), model.dose(1))
  const core = [],
    boundary = []
  for (let i = 0; i < aggregate.length; i++) {
    assert.ok(aggregate[i] >= 0 && aggregate[i] <= 1 && itz[i] >= 0 && itz[i] <= 1)
    if (aggregate[i] > 0.9 && itz[i] < 0.15) core.push(i)
    if (itz[i] > 0.85) boundary.push(i)
  }
  assert.ok(core.length > 100 && boundary.length > 100)
  for (const field of [phi, resistance, multiplier, model.dose(1)]) {
    assert.ok(mean(core.map((i) => field[i])) < mean(boundary.map((i) => field[i])))
  }
})

test('Вода в порах, мороз и соли действуют совместно, сухой холод не вызывает ледяного давления', () => {
  assert.equal(concreteFrozen(-20, 0.1), 0)
  assert.equal(concreteFrozen(10, 0.98), 0)
  assert.ok(concreteFrozen(-10, 0.95) > concreteFrozen(-2, 0.95))
  const dry = createModel(settings(presets[0], { rain: 0, humidity: 0, wind: 0 }))
  const salt = createModel(settings(presets[0], { salt: 50 }))
  const soil = createModel(settings(presets[0], { ground: 'soil' }))
  const rock = createModel(settings(presets[0], { ground: 'stone' }))
  assert.ok(dry.cycles(1) > 0)
  assert.equal(dry.sample(0.5).stats.ice, 0)
  assert.ok(mean(dry.dose(1)) < mean(model.dose(1)))
  assert.ok(mean(salt.dose(1)) > mean(model.dose(1)))
  assert.ok(mean(soil.dose(1)) > mean(rock.dose(1)))
  assert.ok(model.sample(100).stats.loss > dry.sample(100).stats.loss)
})

test('Передача нагрузки через соседнюю грань не создаёт дополнительной дозы', () => {
  const stencil = [0, 1].map((i) => ({ x0: i, x1: i, y0: 0, y1: 1, z0: i, z1: i }))
  const load = new Float64Array(2),
    history = new Float64Array(4)
  transferDamage([1, 0], stencil, load, history, 2)
  assert.ok(load[0] > load[1] && load[1] > 0)
  assert.equal(load[0] + load[1], 1)
  assert.deepEqual(load, history.subarray(2))
})

test('Климатическая ветвь и сохранение сохраняют распределение дозы и границы сколов', () => {
  const run = main.clone()
  const cut = 53.7321
  run.change(
    cut,
    presets.find((p) => p.id === 'mountain'),
  )
  assert.equal(run.material, 'concrete')
  assert.deepEqual(run.sample(cut - 0.01), main.sample(cut - 0.01))
  assert.deepEqual(run.sample(cut).fields.damage, main.sample(cut).fields.damage)
  const s = run.at(cut)
  const time = cut + 50
  const indices = [0, 91, 150, 710, 1024, 4785, 13001, 15599]
  const frame = run.sample(time)
  assert.deepEqual(
    s.model.damageAt(indices, time, s.dose, cut),
    Float32Array.from(indices, (i) => frame.fields.damage[i]),
  )
  const dates = s.model.lossTimes(indices, s.dose, cut)
  let crossings = 0
  for (const i of indices) {
    if (dates[i] <= cut || dates[i] > MAX_YEARS) continue
    assert.ok(run.sample(dates[i] - HOUR / 60).fields.loss[i] < 0.5)
    assert.ok(run.sample(dates[i]).fields.loss[i] >= 0.5)
    crossings++
  }
  assert.ok(crossings > 0)
  run.sample(MAX_YEARS)
  assert.deepEqual(run.sample(time), frame)
  const saved = JSON.stringify({ version: 1, years: time, runs: [run] })
  assert.deepEqual(readExperiment(saved).runs[0].sample(time), frame)
})

test('При разрушении контакты разрываются по собственному графу бетона', () => {
  const graph = grainStructure(main.seed, 'concrete')
  assert.notDeepEqual(graph.pattern, grainStructure(main.seed, 'brick').pattern)
  const events = visibleBreaks(main)
  assert.ok(events.length > 1)
  const first = events[0]
  assert.deepEqual(first, visibleBreaks(main.clone())[0])
  assert.notDeepEqual(first.ids, visibleBreaks(new Experiment(settings(presets[0], { seed: 1 })))[0].ids)
  const pieces = new Map()
  for (let i = 0; i < first.ids.length; i++) {
    const grain = graph.pattern[i]
    if (pieces.has(grain)) assert.equal(pieces.get(grain), first.ids[i])
    else pieces.set(grain, first.ids[i])
  }
})

test('Накопление необратимо, поля ограничены в шести климатах и на предельных настройках', () => {
  for (const p of [
    ...presets,
    { ...presets[0], min: -65, max: 65, wind: 30, sun: 100, humidity: 100, rain: 4000, salt: 100 },
  ]) {
    const m = createModel(settings(p))
    let previous = m.sample(0)
    for (const t of [0.25, 0.5, 0.75, 1, 50, 250, 5000, MAX_YEARS]) {
      const current = m.sample(t)
      for (let i = 0; i < 15600; i++) {
        const f = current.fields
        assert.ok(f.loss[i] >= previous.fields.loss[i] && f.loss[i] <= 1)
        assert.ok(f.damage[i] >= previous.fields.damage[i] && f.damage[i] <= 1)
        assert.ok(f.water[i] >= f.ice[i] && f.ice[i] >= 0 && f.water[i] <= 1)
        assert.ok(f.porosity[i] > 0 && f.porosity[i] < 1)
        assert.ok(Number.isFinite(f.temp[i]) && Number.isFinite(f.stress[i]) && f.stress[i] >= 0)
      }
      previous = current
    }
  }
})
