import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModel, presets } from '../src/model.js'
import { Experiment, readExperiment, MAX_YEARS, HOUR } from '../src/experiment.js'

const steel = (p = presets[0], options = {}) => ({ ...p, ...options, material: 'steel' })
const model = createModel(steel())
const N = 50 * 13 * 24
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length

test('Те же осадки и температура воздуха, отдельная тепловая инерция и расширение стали', () => {
  const brick = createModel(presets[0])
  const wood = createModel({ ...presets[0], material: 'birch' })
  for (let k = 0; k < 4380; k++) {
    const t = k / 4380
    assert.deepEqual(model.weather(t), brick.weather(t))
    assert.deepEqual(model.weather(t), wood.weather(t))
  }
  const fresh = model.sample(0)
  assert.equal(fresh.stats.loss, 0)
  assert.equal(fresh.stats.rust, 0)
  assert.equal(fresh.stats.maxPit, 0)
  assert.notDeepEqual(fresh.fields.temp, brick.sample(0).fields.temp)
  for (const t of [0, 0.1, 0.5, 2, 100]) {
    const s = model.sample(t).stats
    assert.ok(Math.abs(s.deltaLength - 250 * 12e-6 * (s.temp - 20)) < 1e-10)
  }
  assert.ok(fresh.stats.deltaLength > 0 && model.sample(0.5).stats.deltaLength < 0)
})

test('Смачивание, высыхание и промерзание затрагивают только приповерхностный слой', () => {
  const centre = 25 + 6 * 50 + 12 * 650
  let t = 0
  while (t < 1 && model.weather(t).rain < 0.7) t += 2 * HOUR
  const rainy = model.sample(t)
  assert.ok(t < 1 && rainy.stats.water > model.sample(0).stats.water)
  assert.ok(model.sample(t + 20 * HOUR).stats.water < rainy.stats.water)
  const frozen = model.sample(0.5)
  assert.ok(frozen.stats.ice > 0 && model.sample(1).stats.ice === 0)
  assert.ok(model.cycles(1) > 0)
  assert.equal(model.cycles(2.1, 1.1), model.cycles(1))
  assert.ok(model.sample(1).stats.rust >= frozen.stats.rust)
  for (const f of [rainy, frozen, model.sample(50)]) {
    for (const key of ['water', 'ice', 'damage', 'loss']) assert.equal(f.fields[key][centre], 0)
    for (let i = 0; i < N; i++) assert.ok(f.fields.ice[i] <= f.fields.water[i])
  }
})

test('Утрата ячейки равна объёму удалённого металла, включая рёбра и встречу двух фронтов', () => {
  const target = new Float32Array(N)
  for (const t of [0, 0.25, 1, 50, 1519, 5000, 10000, MAX_YEARS]) {
    const { fields, stats } = model.sample(t)
    const [xm, xp, ym, yp, zm, zp] = fields.depths
    assert.deepEqual(
      fields.depths.map((a) => a.length),
      [312, 312, 1200, 1200, 650, 650],
    )
    assert.deepEqual(
      fields.coating.map((a) => a.length),
      fields.depths.map((a) => a.length),
    )
    for (const face of fields.coating) assert.ok(face.every((v) => v >= 0 && v <= 1))
    let volume = 0
    for (let i = 0; i < N; i++) {
      const x = i % 50,
        y = Math.floor(i / 50) % 13,
        z = Math.floor(i / 650)
      const a = y + 13 * z,
        b = x + 50 * z,
        c = x + 50 * y
      // Independently clip the local cell's interval against each pair of planes.
      const lx = Math.max(0, Math.min(5 * x + 5, 250 - xp[a]) - Math.max(5 * x, xm[a]))
      const ly = Math.max(0, Math.min(5 * y + 5, 65 - yp[b]) - Math.max(5 * y, ym[b]))
      const lz = Math.max(0, Math.min(5 * z + 5, 120 - zp[c]) - Math.max(5 * z, zm[c]))
      volume += lx * ly * lz
      assert.equal(fields.loss[i], Math.fround(1 - (lx * ly * lz) / 125))
    }
    assert.ok(Math.abs(1 - volume / (250 * 65 * 120) - stats.loss) < 1e-7)
    assert.equal(stats.loss, avg(fields.loss))
    assert.deepEqual(fields.porosity, fields.loss)
    assert.equal(model.lossFraction(t), stats.loss)
    assert.equal(model.lossField(t, null, 0, target), target)
    assert.deepEqual(target, fields.loss)
    assert.equal(Math.max(...fields.depths.map((a) => Math.max(...a))), stats.maxPit)
  }
  const first = model.sample(1)
  assert.ok(first.fields.loss.some((x) => x > 0 && x < 0.5))
  assert.ok(first.stats.loss > 0 && first.stats.maxPit < 2.5)
  const spent = model.sample(MAX_YEARS)
  assert.equal(spent.stats.loss, 1)
  assert.equal(spent.stats.deltaLength, null)
})

test('Соль, влажная земля и повторное смачивание меняют темп, сухое хранение сохраняет металл', () => {
  const dry = createModel(steel(presets[0], { min: 20, max: 20, sun: 0, humidity: 0, rain: 0, wind: 0 }))
  assert.equal(dry.lossFraction(MAX_YEARS), 0)
  const salty = createModel(steel(presets[0], { salt: 70 }))
  const earth = createModel(steel(presets[0], { ground: 'soil' }))
  const stone = createModel(steel(presets[0], { ground: 'stone' }))
  assert.ok(salty.lossFraction(50) > model.lossFraction(50))
  assert.ok(avg(earth.sample(50).fields.depths[2]) > avg(stone.sample(50).fields.depths[2]))
  const desert = createModel(steel(presets.find((p) => p.id === 'sahara')))
  const coast = createModel(steel(presets.find((p) => p.id === 'coast')))
  assert.ok(desert.lossFraction(50) < model.lossFraction(50))
  assert.ok(coast.lossFraction(50) > model.lossFraction(50))
  assert.ok(model.sample(100).stats.penetration < 100 * model.sample(1).stats.penetration)
})

test('Оттенок и глубина язв зависят от структуры, геометрия продолжается через смену климата', () => {
  const changed = createModel(steel(presets[0], { seed: 1 }))
  assert.notDeepEqual(model.sample(10).fields.depths, changed.sample(10).fields.depths)
  assert.notDeepEqual(model.sample(1).fields.damage, changed.sample(1).fields.damage)
  const run = new Experiment(steel())
  const branch = run.clone()
  const t = 14.2186
  branch.change(
    t,
    presets.find((p) => p.id === 'coast'),
  )
  for (const key of ['loss', 'damage', 'depths']) {
    assert.deepEqual(run.sample(t).fields[key], branch.sample(t).fields[key])
  }
  const preset = branch.at(t)
  const later = branch.sample(120)
  assert.ok(later.stats.loss > run.sample(120).stats.loss)
  assert.deepEqual(preset.model.lossField(120, preset.dose, t), later.fields.loss)
  assert.equal(preset.model.lossFraction(120, preset.dose, t), later.stats.loss)
  assert.equal(
    preset.pastCycles + later.stats.cycles,
    run.at(0).model.cycles(t) + preset.model.cycles(120, t),
  )
  branch.sample(MAX_YEARS)
  assert.deepEqual(branch.sample(1), run.sample(1))
  assert.deepEqual(branch.sample(120), later)
  const saved = JSON.stringify({ version: 1, runs: [branch], years: 120 })
  assert.deepEqual(readExperiment(saved).runs[0].sample(120), later)
})

test('Фронт необратим, поля конечны при крайних настройках и долгой перемотке', () => {
  for (const p of [
    ...presets,
    { ...presets[0], min: -65, max: 65, wind: 30, sun: 100, humidity: 100, rain: 4000, salt: 100 },
  ]) {
    const m = createModel(steel(p))
    let previous = m.sample(0)
    for (const t of [0.25, 0.5, 0.75, 1, 50, 250, 5000, MAX_YEARS]) {
      const current = m.sample(t)
      for (const [k, v] of Object.entries(current.stats)) {
        if (k === 'deltaLength' && current.stats.loss === 1) assert.equal(v, null)
        else assert.ok(Number.isFinite(v))
      }
      for (let i = 0; i < N; i++) {
        const f = current.fields
        assert.ok(f.loss[i] >= previous.fields.loss[i] && f.loss[i] <= 1)
        assert.ok(f.damage[i] >= 0 && f.damage[i] <= 1)
        assert.ok(f.water[i] >= f.ice[i] && f.ice[i] >= 0 && f.water[i] <= 1)
        assert.ok(Number.isFinite(f.temp[i]) && Number.isFinite(f.stress[i]) && f.stress[i] >= 0)
      }
      for (let face = 0; face < 6; face++) {
        assert.ok(current.fields.depths[face].every((v, j) => v >= previous.fields.depths[face][j]))
      }
      previous = current
    }
  }
})
