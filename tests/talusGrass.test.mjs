import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, PerspectiveCamera } from 'three'
import { createNature } from '../src/nature.js'
import { presets, createModel } from '../src/model.js'
import { recolonize, shootCount } from '../src/talusGrass.js'

const view = { mode: 'natural', cut: 'none' }
const meadow = presets[0]
function mound() {
  const field = (x) => new Float32Array(83 * 53).fill(x)
  const sediment = {
    soil: field(1),
    mixedDepth: field(0),
    obstacle: field(0),
    trapped: field(0),
    depth: field(45),
    coarse: field(0.3),
  }
  const ground = { nx: 83, nz: 53, width: 1353, depth: 858, base: field(6), sediment }
  return { material: 'wall', masonry: { ground }, shards: [] }
}

test('Осыпь зарастает по мере созревания почвы и воспроизводит поляну после перемотки', () => {
  const frame = mound(),
    grid = frame.masonry.ground,
    s = grid.sediment
  const a = new Float32Array(shootCount * 16)
  const mesh = { instanceMatrix: { array: a } }
  let blocked = false
  const grow = recolonize(mesh, (x) => (blocked && x > 0 ? 50 : 0))
  const inspect = (config = meadow, mode = view) => {
    grow(frame, config, mode)
    return a.slice(0, mesh.count * 16)
  }
  const full = inspect()
  assert.ok(mesh.count > 150 && mesh.count < shootCount)
  for (let i = 13; i < full.length; i += 16) assert.ok(Math.abs(full[i] - (51 * 0.24 - 0.14)) < 1e-5)
  s.soil.fill(0)
  assert.equal(inspect().length, 0)
  s.soil.fill(0.44)
  const partial = inspect()
  assert.ok(partial.length > 0 && partial.length < full.length)
  s.soil.fill(1)
  blocked = true
  const left = inspect()
  assert.ok(left.length > 0 && left.length < full.length)
  for (let i = 12; i < left.length; i += 16) assert.ok(left[i] <= 0)
  blocked = false
  assert.deepEqual(inspect(), full)
  for (const c of [presets[1], presets[3], { ...meadow, rain: 0 }]) assert.equal(inspect(c).length, 0)
  assert.equal(inspect(meadow, { ...view, cut: 'x' }).length, 0)
  assert.equal(inspect(meadow, { ...view, mode: 'xray' }).length, 0)
  s.obstacle.fill(60)
  s.trapped.fill(41)
  assert.equal(inspect().length, 0)
  s.trapped.fill(0)
  const covered = inspect()
  assert.equal(covered.length, full.length)
  assert.ok(Math.abs(covered[13] - full[13] - 60 * 0.24) < 1e-5)
  s.obstacle.fill(0)
  s.soil.fill(0)
  s.mixedDepth.fill(6)
  assert.equal(inspect().length, 0)
  s.depth.fill(0)
  s.soil.fill(1)
  assert.equal(inspect().length, full.length)
})

test('Зимнее укрытие травы на осыпи и переход к другому материалу', () => {
  const scene = new Scene(),
    camera = new PerspectiveCamera(36, 1, 0.5, 6000)
  camera.position.set(125, 170, 400)
  camera.lookAt(0, 30, 0)
  const renderer = {
    getDrawingBufferSize: (s) => s.set(390, 844),
    getRenderTarget: () => null,
    setRenderTarget() {},
    compile() {},
    render() {},
  }
  const nature = createNature(scene, renderer)
  const model = createModel(meadow)
  const shoots = scene.getObjectByName('Трава на осыпи')
  const check = (t, wall) => {
    const sample = model.sample(t)
    nature.update(wall ? { ...sample, ...mound() } : sample, meadow, view)
    for (let i = 0; i < 100; i++) nature.tick(1 / 60, camera, i / 60)
    return shoots.visible
  }
  assert.ok(shoots.isInstancedMesh)
  assert.ok(check(0, true))
  assert.ok(!check(0.6737443, true))
  assert.ok(check(0, true))
  assert.ok(!check(0, false))
  nature.dispose()
})
