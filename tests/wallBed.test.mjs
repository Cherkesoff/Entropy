import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { buildGravity } from '../src/gravitySolver.js'
import { installGravity } from '../src/gravityFrame.js'
import { wallInventory } from '../src/wallMass.js'
import { groundHeight } from '../src/masonryGround.js'
import { assemblyDetails } from '../src/masonryUI.js'

function check(f) {
  const b = f.stats.rubble
  const { initial, released } = wallInventory(f.masonry)
  const { sediment: s, heights, base } = f.masonry.ground
  const total = b.intact + b.kg + b.buried + b.water + b.wind + b.escaped
  assert.ok(Math.abs(total - initial) < 1e-7)
  assert.ok(Math.abs(initial - released - b.intact) < 1e-7)
  assert.ok(Math.abs((s.depth.reduce((a, h) => a + h) * 16.5 ** 2) / 1e6 - b.litres) < 1e-5)
  assert.ok(Math.abs(s.mixedDepth.reduce((a, h) => a + h) * 16.5 ** 2 * 1750e-9 - b.buried) < 0.02)
  assert.ok(
    s.depth.every(
      (h, i) => h >= 0 && s.trapped[i] <= h && heights[i] >= base[i] && heights[i] < base[i] + h + 0.001,
    ),
  )
  assert.ok(heights.every(Number.isFinite))
  return b
}

test('Сухая масса кладки уходит в измеряемую осыпь и грунт при падении, перемотке и старении', async () => {
  const run = new Experiment({ ...presets[0], material: 'wall', mortar: 'lime', seed: 307197 })
  const table = await buildGravity(run.toJSON())
  installGravity(run, table)
  const start = check(run.sample(0))
  assert.ok(Math.abs(start.initial - 96.48396) < 1e-6)
  assert.equal(start.kg + start.buried + start.escaped, 0)
  for (const a of table.beds) {
    assert.ok(Math.abs(a.released - a.kg - a.buried - a.wind - a.water - a.escaped) < 1e-7)
  }
  const early = check(run.sample(100))
  const s = run.sample(500)
  const old = check(s)
  assert.ok(old.kg > early.kg)
  assert.ok(old.peak > early.peak && old.peak > 60)
  assert.ok(old.litres > 20 && old.kg > old.wind)
  assert.ok(s.masonry.elements.some((b) => b.cover > 0 && b.loss < 0.98))
  // The foot records its original bearing datum. A growing bank may now
  // cover it, but must never carry the brick up to its latest height.
  const feet = s.masonry.bodies.map((b) => b.base).filter((a) => a?.point)
  const level = (a) => groundHeight(s.masonry.ground, ...a.point)
  assert.ok(feet.some((a) => level(a) > 20 && a.soil < level(a)))
  assert.ok(feet.every((a) => a.soil <= level(a) + 1e-4))
  // Distinguish an old buried contact from an actual landing on a bank.
  assert.ok(feet.some((a) => a.soil > 0 && a.soil < level(a)))
  assert.ok(table.clips.some((c) => c.rest.some((b) => b.base?.soil > 20)))
  const row = assemblyDetails(run, s.stats, (k, v) => k + ' ' + v)
  assert.match(row, /Баланс сухой массы/)
  assert.match(row, /В осыпи/)
  assert.doesNotMatch(row, /NaN/)
  const e = table.events.find((e) => e.duration && e.kind === 'brick')
  for (const fraction of [0, 0.38, 0.79, 1]) check(run.sample(e.years, { ...e, fraction }))
  const late = run.sample(3000)
  const l = check(late)
  assert.ok(l.buried > l.kg && l.buried > old.buried)
  assert.ok(Math.max(...late.masonry.ground.sediment.mixedDepth) > 30)
  check(run.sample(50000))
  const reverse = run.sample(500)
  assert.deepEqual(reverse.masonry.ground, s.masonry.ground)
  assert.deepEqual(reverse.stats.rubble, old)
})
