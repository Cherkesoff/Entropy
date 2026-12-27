import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diagnose } from './diagnostics.mjs'
import { comparison } from './auditReport.mjs'
import { probeBed } from './bedSweep.mjs'

test('Проверка видит провал в последней точке повтора при неизменном максимуме', () => {
  const run = {
    sample: (_, r) => ({
      stats: { rubble: { peak: 20 } },
      masonry: {
        ground: {
          base: [0, 0],
          sediment: { depth: [20, r.fraction === 1 ? 2 : 14], obstacle: [0, 0] },
        },
      },
    }),
  }
  const result = probeBed(run, { years: 12, duration: 1 / 31536000, seconds: 1 })
  assert.equal(result.steps, 60)
  assert.equal(result.stepPeak, 0)
  assert.equal(result.peakStep, 0)
  assert.equal(result.skinStep, 12)
  assert.equal(result.skinCell, 1)
  assert.equal(result.skinTime, 1)
})

test('Сравнение связывает отметки с текущими кадрами и отклоняет другую структуру материала', () => {
  const first = { id: 'wall-mid-lime-none', config: { material: 'wall', seed: 42 }, frames: 120, flags: [] }
  const now = {
    ...first,
    frames: 134,
    flags: [
      { i: 7, code: 'high', value: 8.1 },
      { i: 35, code: 'high', value: 11.2 },
    ],
  }
  const html = comparison([first], [now])
  assert.match(html, /wall-mid-lime-none.html#f35/)
  assert.match(html, /wall-mid-lime-none.html#f7/)
  assert.throws(
    () => comparison([first], [{ ...now, config: { ...now.config, seed: 1 } }]),
    /Different experiment/,
  )
})

test('Высокий угол и подъём центра стены различаются', () => {
  const ref = { initial: 1, intact: 1, top: 440, center: 220, bottom: 0, years: 0, peak: 0, litres: 0, kg: 0 }
  const d = diagnose({
    config: { material: 'wall' },
    frames: [
      ref,
      { ...ref, years: 20, index: 1, fraction: 0 },
      { ...ref, years: 20, index: 1, fraction: 0.25, top: 470, center: 211 },
      { ...ref, years: 20, index: 1, fraction: 1, top: 445, center: 225 },
    ],
    repeat: [],
  })
  assert.deepEqual(
    d.flags.filter((x) => x.code === 'lift').map((x) => x.i),
    [3],
  )
  assert.deepEqual(
    d.flags.filter((x) => x.code === 'jump').map((x) => x.i),
    [2],
  )
})
const original = { initial: 1, intact: 1, top: 65, bottom: 0, years: 0, peak: 0, litres: 0, kg: 0 }
const check = (frames, repeat = []) =>
  diagnose({
    config: { material: 'brick' },
    frames: [original, ...frames.map((f) => ({ ...original, ...f }))],
    repeat,
  })
test('Незавершённое движение отмечается независимо от высоты', () => {
  const d = check([
    { years: 15, tail: 8.5 },
    { years: 18, tail: 0.4 },
  ])
  assert.equal(d.maxTail, 8.5)
  assert.deepEqual(
    d.flags.map((x) => [x.code, x.i]),
    [['unsettled', 1]],
  )
})

test('Крошка в полёте учитывается в балансе ещё до появления слоя', () => {
  const airborne = { years: 1, intact: 0.8, kg: 0.2, inFlight: 0.2 }
  assert.equal(check([airborne]).errors, 0)
  assert.ok(check([{ ...airborne, inFlight: 0 }]).flags.some((x) => x.code === 'empty'))
})
test('Контроль массы, высоты, взаимопроникновения и повтора срабатывает на внесённых ошибках', () => {
  const d = check(
    [
      { years: 1, index: 0, fraction: 0, childY: 20 },
      { years: 1, index: 0, fraction: 1, top: 76, childY: 31, overlap: 4, intact: 0.9 },
    ],
    [2],
  )
  for (const code of ['balance', 'rise', 'high', 'jump', 'overlap', 'repeat'])
    assert.ok(d.flags.some((x) => x.code === code && x.i === 2))
  assert.equal(d.errors, 2)
})
test('Учитывается повторный рост осыпи после первого спада', () => {
  const d = check(
    [4, 0.5, 3, 0.2].map((peak, i) => ({
      years: i + 1,
      peak,
      litres: peak / 10,
      kg: peak / 10,
      intact: 0.6,
      wind: 0,
      buried: 0.4 - peak / 10,
    })),
  )
  assert.equal(d.errors, 0)
  assert.equal(d.peakYear, 1)
  assert.equal(d.below1, 4)
  assert.equal(d.halfDown, 4)
})
