import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment, HOUR, DAY, MAX_YEARS, stamp, readExperiment } from '../src/experiment.js'
import { DEFAULT_SEED, presets } from '../src/model.js'
import { layout } from '../src/stage.js'

test('Свой образец наследуется при клонировании, смене климата и загрузке', () => {
  const a = new Experiment({ ...presets[0], seed: 2147483647 })
  const b = a.clone()
  b.change(0, { ...presets[1], seed: 123 })
  b.change(14.8, presets[3])
  b.change(59, presets[0])
  assert.equal(a.seed, 2147483647)
  assert.equal(b.seed, a.seed)
  assert.ok(b.history.every((s) => s.config.seed === a.seed))
  for (const s of b.history) assert.deepEqual(s.model.material(), a.at(0).model.material())
  const file = JSON.stringify({ version: 1, years: 102.5, runs: [a, b] })
  const { runs } = readExperiment(file)
  assert.equal(runs[0].seed, a.seed)
  assert.equal(runs[1].seed, b.seed)
  for (const t of [0, 12, 14.8, 58.2, 102.5]) assert.deepEqual(runs[1].sample(t), b.sample(t))
})

test('Опыты версии 1 без номера читаются, некорректный номер образца не допускается', () => {
  const data = {
    version: 1,
    years: 50,
    runs: [
      [
        { start: 0, config: { ...presets[0] } },
        { start: 27, config: { ...presets[1] } },
      ],
    ],
  }
  for (const s of data.runs[0]) delete s.config.seed
  const { runs } = readExperiment(JSON.stringify(data))
  const original = new Experiment()
  original.change(27, presets[1])
  assert.equal(runs[0].seed, DEFAULT_SEED)
  assert.deepEqual(runs[0].sample(50), original.sample(50))
  for (const bad of [0, -1, 2147483648, 45.6, null, '123']) {
    assert.throws(() => new Experiment({ ...presets[0], seed: bad }))
    data.runs[0][0].config.seed = bad
    assert.throws(() => readExperiment(JSON.stringify(data)))
  }
  data.runs[0][0].config.seed = 1
  data.runs[0][1].config.seed = 2
  assert.throws(() => readExperiment(JSON.stringify(data)))
})

test('Сохранение, загрузка, смена климата и перемотка через границы ветвей', () => {
  const a = new Experiment(),
    b = a.clone()
  b.change(15.7, presets[3])
  b.change(300, presets[1])
  const file = JSON.stringify({ version: 1, runs: [a, b], years: 701.5 })
  const { runs, years } = readExperiment(file)
  assert.equal(years, 701.5)
  assert.equal(runs.length, 2)
  for (const t of [0, 15, 15.7, 299, 301, 701.5, MAX_YEARS, 2.1])
    assert.deepEqual(runs[1].sample(t), b.sample(t))
  assert.deepEqual(runs[0].sample(2.1), runs[1].sample(2.1))
  assert.notDeepEqual(runs[0].sample(301).stats, runs[1].sample(301).stats)
  const invalid = JSON.parse(file)
  invalid.runs[1][1].config.wind = -1
  assert.throws(() => readExperiment(JSON.stringify(invalid)))
})

test('Удлинение по средней температуре и границы года', () => {
  const a = new Experiment()
  for (const t of [0, DAY, 365.5]) {
    const s = a.sample(t).stats
    assert.ok(Math.abs(s.deltaLength - 250 * 7.2e-6 * (s.temp - 20)) < 1e-8)
  }
  assert.equal(stamp(HOUR).time, '16:00')
  assert.equal(stamp(365 * DAY).age, '1 год')
  assert.equal(stamp(1).day, '01 июн')
  assert.equal(stamp(0.5).time, '03:00')
})

test('От одного до четырёх образцов занимают экран без пропусков и наложений', () => {
  for (const [w, h] of [
    [390, 844],
    [844, 390],
    [1341, 807],
    [2560, 1440],
  ]) {
    for (let n = 1; n < 5; n++) {
      const areas = layout(n, w, h)
      assert.equal(
        areas.reduce((s, r) => s + r.w * r.h, 0),
        w * h,
      )
      for (const a of areas)
        for (const b of areas) {
          if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
        }
    }
  }
})
