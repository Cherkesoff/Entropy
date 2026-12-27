import { test } from 'node:test'
import assert from 'node:assert/strict'
import { intrusions } from './intrusions.mjs'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { buildGravity } from '../src/gravitySolver.js'
import { installGravity } from '../src/gravityFrame.js'
import { talusTop } from '../src/talusSurface.js'
import { contactGround } from '../src/contactGround.js'
import { groundHeight } from '../src/masonryGround.js'
import { masonryEvents } from '../src/masonryModel.js'

test('Подошва уже лежащего обломка ограничивает высоту контакта до первого шага', () => {
  const heights = new Float32Array(81).fill(60)
  const grid = { width: 160, depth: 160, nx: 9, nz: 9, amplitude: 60, heights }
  const brick = {
    points: [1],
    meta: { size: [80, 20, 80] },
    rb: { translation: () => ({ x: 0, y: 0.02, z: 0 }), rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }) },
    cols: [
      {
        vertices: () =>
          new Float32Array([-0.04, -0.01, -0.04, 0.04, -0.01, -0.04, 0.04, -0.01, 0.04, -0.04, -0.01, 0.04]),
        indices: () => [0, 1, 2, 2, 3, 0],
      },
    ],
  }
  const fit = contactGround(grid, 2, [brick])
  assert.equal(groundHeight(grid, 0, 0), 60)
  assert.ok(groundHeight(fit, 0, 0) <= 10.05)
  assert.ok(groundHeight(fit, 80, 80) > 50)
  assert.ok(heights.every((h) => h === 60))
})

test('Стена №115444 на извести не выстреливает вверх из осыпи и воспроизводит контакты', async () => {
  const r = new Experiment({ ...presets[0], material: 'wall', mortar: 'lime', plaster: 'none', seed: 115444 })
  const table = await buildGravity(r.toJSON())
  installGravity(r, table)
  assert.equal(
    masonryEvents(r).some((e) => e.secondary),
    table.summary.secondary > 0,
  )
  for (const clip of table.clips)
    for (const release of clip.events.filter((e) => e.type === 'release' && e.cause === 'impact')) {
      assert.ok(
        clip.events.some((e) => e.type === 'hit' && e.other === release.index && e.t <= release.t + 0.0001),
      )
    }
  const saved = 177.81247693056122
  const before = r.sample(saved)
  for (const age of [177, saved, 215]) {
    assert.equal(intrusions(r.sample(age)), 0)
  }
  // Keep the original window and also test the largest fall, which can
  // occur earlier or later when a neighbouring bearing is lost.
  const falls = table.events.filter((e) => e.kind === 'brick')
  const largest = falls.slice().sort((a, b) => b.travel - a.travel)[0]
  assert.ok(largest?.travel > 50)
  const window = falls.filter((e) => e.years > 180 && e.years < 250)
  assert.ok(window.length)
  for (const collapse of new Set([...window, largest]))
    for (const fraction of [0, 0.16, 0.31, 0.52, 0.85, 1]) {
      const f = r.sample(collapse.years, { ...collapse, fraction })
      assert.ok(intrusions(f) < 8)
      const g = f.masonry.ground,
        h = talusTop(g)
      for (let i = g.nx; i < h.length - g.nx; i++) {
        if (i % g.nx === 0 || (i + 1) % g.nx === 0) continue
        assert.ok(h[i] - Math.min(h[i - 1], h[i + 1], h[i - g.nx], h[i + g.nx]) < 30)
      }
    }
  for (const c of table.clips)
    for (const rec of c.records) {
      const a = rec.keys
      assert.ok(a.every(Number.isFinite))
      // At 120 Hz the fault lifted a brick by 266 mm in a single step.
      for (let i = 8; i < a.length; i += 8) {
        const dt = a[i] - a[i - 8]
        assert.ok(a[i + 2] - a[i - 6] < 1 + dt * 1500)
      }
    }
  assert.deepEqual(r.sample(saved).masonry.bodies, before.masonry.bodies)
})
