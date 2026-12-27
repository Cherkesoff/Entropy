import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { fractureState, updateDeposits } from '../src/fractureMotion.js'
import { visibleBreaks } from '../src/fractureEvents.js'
import { media } from '../src/materialLayer.js'
import { PITCH } from '../src/depositBed.js'
import { wallInventory } from '../src/wallMass.js'
import { wallHistory } from '../src/wallHistory.js'
import { litter } from '../src/birchLitter.js'

const specimen = (material) => new Experiment({ ...presets[0], material, seed: 307197 })
const close = (a, b, tol = 1e-7) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b)
function render(r, t, review) {
  const f = r.sample(t)
  f.fractures = fractureState(r, f, review)
  updateDeposits(r, f)
  return f
}
test('Четыре образца сохраняют исходное вещество, уплотнение и уклон сохраняют каждую фракцию', () => {
  for (const kind of ['brick', 'birch', 'steel', 'concrete']) {
    const r = specimen(kind)
    const f = render(r, 100)
    const s = f.stats.rubble,
      b = f.depositBed
    close(s.intact + s.kg + s.film + s.buried + s.decayed + s.wind + s.water, s.initial)
    close(s.initial, media[kind].rho * 0.00195)
    assert.ok(s.peak > 0 && s.litres > 0 && s.kg > 0)
    const volume = (field) => field.reduce((n, x) => n + x, 0) * PITCH ** 2 * 1e-6
    for (const key of ['chips', 'grit', 'fines']) close(volume(b[key]) / 1.95, f.sediment.totals[key])
    close(volume(b.loose), s.litres)
    close(volume(b.surface), s.litres + volume(b.soil))
    close(volume(b.soil) / media[kind].mixed / 1.95, f.sediment.totals.soil)
    assert.ok(b.surface.every((h, i) => h >= 0 && Number.isFinite(h) && b.terrain[i] <= h + 1e-5))
    if (kind === 'steel') assert.ok(s.film > 0)
    if (kind === 'birch') assert.ok(s.buried > 0 && s.decayed > 0)
    const old = render(r, 500)
    assert.ok(old.stats.rubble.buried > 0)
    const replay = render(r, 100)
    assert.deepEqual(replay.depositBed.surface, b.surface)
    assert.deepEqual(replay.stats.rubble, s)
  }
})
test('Перегной усиливает размягчение во влажном климате, не переносит будущую погоду назад', () => {
  const r = specimen('birch')
  const base = r.at(100).model.sample(100),
    coupled = r.sample(100)
  assert.ok(coupled.stats.water > base.stats.water)
  assert.ok(coupled.stats.strength < base.stats.strength)
  const branch = r.clone()
  branch.change(100, { ...presets[1], rain: 0, humidity: 5 })
  assert.equal(litter(branch, 130).dose, litter(r, 100).dose)
  assert.deepEqual(branch.sample(40), r.sample(40))
})
test('Повтор скола не двигает старую осыпь под летящим обломком', () => {
  const r = specimen('brick')
  const e = visibleBreaks(r).find((a) => a.years > 100)
  const frame = (fraction) => render(r, e.years, { ...e, fraction })
  const a = frame(0.1),
    b = frame(0.8)
  assert.deepEqual(a.depositBed.surface, b.depositBed.surface)
  assert.deepEqual(a.stats.rubble, b.stats.rubble)
})
test('Все пять граней штукатурки и керамика участвуют в общем балансе', () => {
  const run = specimen('plastered')
  const z = run.sample(0)
  const initial = wallInventory(z.masonry).initial
  close(initial, 1.95 * 1.8 + (2 * (250 + 120) * 65 + 250 * 120) * 10 * 1510e-9)
  const table = wallHistory(run, z.masonry, { brickYears: [Infinity] })
  const f = run.sample(55)
  table.advance(f, [])
  const b = f.stats.rubble
  close(b.initial, b.intact + b.kg + b.buried + b.wind + b.water + b.escaped)
  assert.ok(b.kg > 0 && b.litres > 0 && b.peak > 0)
})
