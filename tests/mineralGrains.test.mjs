import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { createGrit } from '../src/grit.js'

// Keep the fixture entirely in the original sample's millimetres. Neither
// the plant cover nor the lighting should move the surface particles.
function fixture(t) {
  const scene = new Group()
  const grit = createGrit(scene)
  t.after(() => grit.dispose())
  const bed = {
    height: (x, z) => 83 + 0.25 * x - 0.18 * z,
    sample(x, z, dst) {
      Object.assign(dst, { height: this.height(x, z), chips: 4, grit: 2, fines: 1, soil: 0, age: 0.16 })
    },
  }
  const snapshot = (material) => {
    const frame = {
      material,
      fractures: { seed: 307197 },
      sediment: { totals: { chips: 4, grit: 2, fines: 1 } },
    }
    grit.update(frame, bed)
    return scene.children.map((mesh) => mesh.instanceMatrix.array.slice(0, mesh.count * 16))
  }
  return { snapshot, bed }
}

test('Щебень и керамика погружены в склон и не следуют за сменой образца', (t) => {
  const { snapshot, bed } = fixture(t)
  for (const kind of ['concrete', 'brick']) {
    const first = snapshot(kind)
    for (const m of first) {
      assert.ok(m.length > 100)
      for (let i = 0; i < m.length; i += 16) {
        const x = m[i + 12],
          y = m[i + 13],
          z = m[i + 14]
        // Tangents parallel to the slope, summit above it and basal vertex
        // inside it. All checks use the plane at each displaced sample.
        for (const k of [i, i + 8]) {
          assert.ok(Math.abs(m[k + 1] - 0.25 * m[k] + 0.18 * m[k + 2]) < 1e-5)
        }
        const rise = m[i + 5] - 0.25 * m[i + 4] + 0.18 * m[i + 6]
        const lift = y - bed.height(x, z)
        assert.ok(rise > 0 && lift - 0.45 * rise < 0 && lift + 0.27 * rise > 0)
      }
    }
    snapshot('birch')
    snapshot('steel')
    assert.deepEqual(snapshot(kind), first)
  }
})
