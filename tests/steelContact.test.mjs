import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { fractureState, updateDeposits } from '../src/fractureMotion.js'
import { fragmentSurfaces } from '../src/brickSurface.js'
import { PITCH } from '../src/depositBed.js'

const run = new Experiment({ ...presets[0], material: 'steel', seed: 307197 })
const view = { mode: 'natural', cut: 'none', depth: 0.5 }
function frame(year) {
  const f = run.sample(year)
  f.fractures = fractureState(run, f)
  updateDeposits(run, f)
  return f
}

test('Продукты коррозии подходят к отступившей нижней кромке видимого стального бруска', (t) => {
  const mesh = fragmentSurfaces()
  t.after(() => mesh.dispose())
  for (const year of [50, 100, 500]) {
    const f = frame(year),
      bed = f.depositBed
    const g = mesh.update(f, view)[0],
      p = g.attributes.position,
      normal = g.attributes.normal
    const [left, right, bottom, , back, front] = f.fields.depths
    const ymin = g.boundingBox.min.y
    let near = 0,
      touch = 0
    // Sample the rounded lip of the rendered solid, excluding interior
    // pits, upright flanks and points away from the moving lower edge.
    for (let i = 0; i < g.userData.vertexCount; i++) {
      const ny = normal.getY(i)
      if (ny < -0.95 || ny > -0.42) continue
      const x = p.getX(i),
        z = p.getZ(i),
        h = p.getY(i)
      const u = Math.min(49, Math.max(0, Math.floor((x + 125) / 5)))
      const v = Math.min(12, Math.max(0, Math.floor(h / 5)))
      const w = Math.min(23, Math.max(0, Math.floor((z + 60) / 5)))
      if (h - bottom[u + w * 50] > 2.35) continue
      const margin = Math.min(
        125 - x - right[v + 13 * w],
        125 + x - left[v + 13 * w],
        60 - z - front[u + 50 * v],
        60 + z - back[u + 50 * v],
      )
      if (Math.abs(margin) > 2.5) continue
      near++
      if (h - ymin <= bed.height(x, z) + 0.1) touch++
    }
    assert.ok(near > 200)
    assert.ok(touch / near > (year === 500 ? 0.65 : 0.88), year + ' ' + touch + '/' + near)
  }
})

test('Уплотнение у стали сохраняет объём фракций, опору, массу и форму при перемотке', () => {
  const first = frame(100).depositBed.surface.slice()
  for (const year of [0, 5, 50, 100, 500, 1500, 5000, 10000, 50000, 100]) {
    const f = frame(year),
      bed = f.depositBed
    const sum = (field) => field.reduce((s, n) => s + n, 0) * PITCH ** 2
    for (const name of ['chips', 'grit', 'fines']) {
      assert.ok(bed[name].every((x) => Number.isFinite(x) && x >= 0))
      assert.ok(Math.abs(sum(bed[name]) / 1950000 - f.sediment.totals[name]) < 1e-7)
    }
    assert.ok(bed.terrain.every((h, i) => h >= 0 && h <= bed.surface[i] + 1e-5))
    assert.ok(Math.abs(sum(bed.surface) - sum(bed.soil) - sum(bed.loose)) < 0.05)
    if (year === 100) assert.deepEqual(first, bed.surface)
  }
})
