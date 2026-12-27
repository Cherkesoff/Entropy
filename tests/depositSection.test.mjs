import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Scene, Vector3 } from 'three'
import { createSpecimen } from '../src/brick.js'
import { Experiment } from '../src/experiment.js'
import { fractureState } from '../src/fractureMotion.js'
import { createDeposits } from '../src/deposits.js'
import { WIDTH, DEPTH, PITCH } from '../src/depositBed.js'
import { recolonize, shootCount } from '../src/talusGrass.js'
import { presets } from '../src/model.js'

// A gently sloping column over a dark 4 mm soil layer. Intersections away
// from grid points have a closed form in both horizontal directions.
function fixture() {
  const field = (v) => new Float32Array(WIDTH * DEPTH).fill(v)
  const height = (x, z) => 24 + x * 0.02 + z * 0.01
  const surface = Float32Array.from(field(0), (_, i) =>
    height(((i % WIDTH) - (WIDTH - 1) / 2) * PITCH, (((i / WIDTH) | 0) - (DEPTH - 1) / 2) * PITCH),
  )
  const bed = {
    soil: field(4),
    age: field(0.89),
    chips: field(3),
    grit: field(2),
    fines: field(2),
    surface,
    height,
    sample(x, z, out) {
      return Object.assign(out, {
        height: height(x, z),
        chips: 3,
        grit: 2,
        fines: 2,
        age: this.age[0],
        soil: this.soil[0],
      })
    },
    rebuild() {
      assert.fail('precomputed bed must not be changed by drawing')
    },
  }
  return {
    material: 'birch',
    stats: { water: 0.1 },
    weather: { rain: 0, snowCover: 0 },
    sediment: { totals: { chips: 0.03, grit: 0.03, fines: 0.03, soil: 0.4 } },
    depositBed: bed,
    fractures: { seed: 42 },
  }
}
const view = { cut: 'none', mode: 'natural', depth: 0.5 }

test('Осыпь одиночного образца проходит через все оси разреза без пересчёта её запаса', (t) => {
  const root = new Group()
  const layer = createDeposits(root, null, null)
  t.after(() => layer.dispose())
  const f = fixture()
  const [group] = root.children
  const [skin, coarse] = group.children
  const geometry = skin.geometry
  const p = geometry.attributes.position
  for (const material of ['brick', 'birch', 'concrete', 'steel']) {
    f.material = material
    layer.update(f, view, presets[0])
    assert.ok(group.visible && coarse.count > 0)
    const a = coarse.instanceMatrix.array.slice(0, 16 * coarse.count)
    const surface = p.array.slice()
    for (const [cut, depth, max] of [
      ['z', 0.56, 7.2],
      ['x', 0.49, -2.5],
      ['y', 0.3, 19.5],
    ]) {
      layer.update(f, { ...view, cut, depth }, presets[0])
      const axis = 'xyz'.indexOf(cut)
      let edge = 0
      for (let i = 0; i < p.count; i++) {
        const value = p.getComponent(i, axis)
        assert.ok(value < max + 0.0001)
        if (Math.abs(value - max) < 0.0001) edge++
      }
      assert.ok(edge > 0)
      const cap = group.getObjectByName('Разрез осыпи')
      if (cut === 'y') {
        assert.ok(!cap.visible)
        assert.equal(layer.height(0, 0), max)
      } else {
        assert.ok(cap.visible)
        const { position, profile } = cap.geometry.attributes
        const n = cut === 'z' ? WIDTH : DEPTH
        for (let i = 0; i < n; i++) {
          const j = i * 2 + 1
          const x = position.getX(j),
            z = position.getZ(j)
          assert.ok(Math.abs(position.getComponent(j, axis) - max) < 0.00001)
          assert.ok(Math.abs(position.getY(j) - f.depositBed.height(x, z)) < 0.00001)
          assert.equal(profile.getX(j), 4)
        }
        assert.equal(layer.height(10, 10), 0)
      }
    }
    layer.update(f, view, presets[0])
    assert.deepEqual(p.array, surface)
    assert.deepEqual(coarse.instanceMatrix.array.slice(0, 16 * coarse.count), a)
    layer.update(f, { ...view, mode: 'xray' }, presets[0])
    assert.ok(!group.visible)
  }
})

test('Перегной остаётся на месте и зарастает после распада щепок', (t) => {
  const root = new Group()
  const layer = createDeposits(root, null, null)
  t.after(() => layer.dispose())
  const f = fixture()
  f.sediment.totals = { chips: 0, grit: 0, fines: 0, soil: 0.3 }
  layer.update(f, view, presets[0])
  assert.equal(layer.height(5, 5), f.depositBed.height(5, 5))
  assert.ok(root.children[0].visible)
  assert.equal(root.children[0].children[1].count, 0)
  const mesh = { instanceMatrix: { array: new Float32Array(16 * shootCount) } }
  const grow = recolonize(mesh, (x) => (x > 0 ? 60 : 0))
  const sample = () => {
    grow(f, presets[0], view)
    return mesh.instanceMatrix.array.slice(0, 16 * mesh.count)
  }
  const first = sample()
  assert.ok(mesh.count > 10)
  for (let i = 12; i < first.length; i += 16) {
    const x = first[i],
      z = first[i + 2]
    assert.ok(x < 0)
    assert.ok(Math.abs(first[i + 1] + 0.14 - f.depositBed.height(x, z)) < 0.0001)
  }
  f.depositBed.age.fill(0)
  assert.equal(sample().length, 0)
  f.depositBed.age.fill(0.89)
  assert.deepEqual(sample(), first)
  grow(f, presets[1], view)
  assert.equal(mesh.count, 0)
})

test('Разрез повёрнутых фрагментов берёзы сохраняет высоту опоры и координаты зонда', (t) => {
  const scene = new Scene()
  const run = new Experiment({ ...presets[0], material: 'birch', seed: 307197 })
  const f = run.sample(55)
  f.fractures = fractureState(run, f)
  const obj = createSpecimen(scene, 'birch')
  t.after(() => obj.dispose())
  obj.update(f, view)
  const bases = f.shards.map((s) => s.position.y)
  const v = new Vector3()
  for (const [cut, depth, bound] of [
    ['z', 0.53, 3.6],
    ['x', 0.49, -2.5],
    ['y', 0.5, 32.5],
  ]) {
    obj.update(f, { ...view, cut, depth })
    let onPlane = 0
    for (const [id, s] of f.shards.entries()) {
      if (!s.visible) continue
      assert.equal(s.position.y, bases[id])
      const { geometry: g } = s
      const { position, materialPoint } = g.attributes
      for (let j = 0; j < g.userData.vertexCount; j++) {
        v.fromBufferAttribute(position, j).applyMatrix4(s.matrixWorld)
        assert.ok(v[cut] < bound + 0.0002)
        if (Math.abs(v[cut] - bound) < 0.0002) onPlane++
        v.fromBufferAttribute(materialPoint, j)
        assert.ok(Number.isFinite(v.lengthSq()))
      }
    }
    assert.ok(onPlane > 8, cut)
  }
  obj.update(f, view)
  assert.deepEqual(
    f.shards.map((s) => s.position.y),
    bases,
  )
})
