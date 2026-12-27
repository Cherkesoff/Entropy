import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment, MAX_YEARS, HOUR, readExperiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { sedimentState } from '../src/sediment.js'

const N = 50 * 13 * 24
const names = ['chips', 'grit', 'fines', 'removed']
const main = new Experiment()
const at = (run, t) => sedimentState(run, run.sample(t))

function verify(frame, s) {
  for (const name of names) {
    const field = s[name]
    assert.ok(field instanceof Float32Array)
    assert.equal(field.length, N)
    let sum = 0
    for (const mass of field) {
      assert.ok(mass >= 0 && mass <= 1)
      sum += mass
    }
    assert.equal(sum / N, s.totals[name])
  }
  for (let i = 0; i < N; i++) {
    const total = s.chips[i] + s.grit[i] + s.fines[i] + s.removed[i]
    assert.equal(total, Number(frame.fields.loss[i] >= 0.5))
  }
  const total = names.reduce((v, key) => v + s.totals[key], 0)
  assert.ok(Math.abs(frame.stats.loss - total) <= 1e-14)
}

test('В каждом климате баланс замкнут для каждой ячейки, вынос необратим', () => {
  for (const p of presets) {
    const run = new Experiment(p)
    let past = null
    for (const years of [0, 0.5, 50, 150, 500, 1519, 5000, MAX_YEARS]) {
      const frame = run.sample(years)
      const now = sedimentState(run, frame)
      verify(frame, now)
      if (past) {
        for (let i = 0; i < N; i++) {
          assert.ok(past.removed[i] <= now.removed[i])
          if (past.chips[i] > 0) assert.ok(now.chips[i] <= past.chips[i])
        }
      }
      past = now
    }
  }
})

test('Дата отрыва следует за фактическим порогом утраты в пределах минуты', () => {
  const branch = main.clone()
  branch.change(
    17.21366,
    presets.find((p) => p.id === 'mountain'),
  )
  for (const run of [main, branch]) {
    const s = run.history.at(-1),
      indices = [0, 5, 131, 1290, 2800, 14990]
    const dates = s.model.lossTimes(indices, s.dose, s.start)
    for (const i of indices) {
      const t = dates[i]
      assert.ok(t > s.start && t < MAX_YEARS)
      const before = run.sample(t - HOUR / 60),
        current = run.sample(t)
      assert.ok(before.fields.loss[i] < 0.5 && current.fields.loss[i] >= 0.5)
      const prev = sedimentState(run, before),
        fresh = sedimentState(run, current)
      for (const name of names) assert.equal(prev[name][i], 0)
      assert.ok(fresh.chips[i] > fresh.grit[i] && fresh.grit[i] > fresh.fines[i])
      assert.equal(fresh.removed[i], 0)
      const old = at(run, t + 500)
      assert.ok(old.chips[i] < fresh.chips[i] && old.removed[i] > 0)
      assert.ok(old.grit[i] + old.fines[i] > old.chips[i])
    }
  }
})

test('Клон, перемотка и повторная загрузка восстанавливают все фракции', () => {
  const seed = 356154
  const run = new Experiment({ ...presets[0], seed })
  run.change(30.7321, presets[3])
  run.change(120.137, presets[4])
  const first = at(run, 1519)
  verify(run.sample(1519), first)
  const older = at(run, 50)
  at(run, MAX_YEARS)
  at(run, 0)
  assert.deepEqual(at(run, 1519), first)
  assert.deepEqual(at(run.clone(), 50), older)
  const json = JSON.stringify({ version: 1, years: 1519, runs: [run] })
  const restored = readExperiment(json).runs[0]
  assert.deepEqual(at(restored, 1519), first)
  assert.deepEqual(at(restored, 50), older)
  const copy = at(run, 1519)
  copy.fines.fill(0)
  assert.deepEqual(at(run, 1519), first)
})

test('После ветвления климат действует и на старую крошку, а до него балансы совпадают', () => {
  const cut = 150.25197
  const inherited = at(main, cut)
  const wet = main.clone(),
    dry = main.clone(),
    same = main.clone()
  wet.change(cut, { ...presets[2], rain: 3800, ground: 'stone' })
  dry.change(cut, { ...presets[1], rain: 0, wind: 0, ground: 'stone' })
  same.change(cut, presets[0])
  for (const run of [wet, dry, same]) {
    assert.deepEqual(at(run, cut), inherited)
    assert.deepEqual(at(run, cut - 30), at(main, cut - 30))
  }
  const wetLater = at(wet, cut + 200),
    dryLater = at(dry, cut + 200)
  let compared = 0
  for (let i = 0; i < N; i++) {
    if (inherited.chips[i] <= 0) continue
    assert.equal(dryLater.removed[i], inherited.removed[i])
    assert.ok(wetLater.removed[i] > inherited.removed[i])
    compared++
  }
  assert.ok(compared > 0)
  const unchanged = at(same, cut + 200),
    reference = at(main, cut + 200)
  for (const name of names) assert.ok(Math.abs(unchanged.totals[name] - reference.totals[name]) < 1e-6)
})
