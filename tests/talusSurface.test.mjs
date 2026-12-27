import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3 } from 'three'
import { createMasonryView } from '../src/masonryView.js'
import { talusTop } from '../src/talusSurface.js'

function setup(t) {
  const nx = 15,
    nz = 11,
    n = nx * nz
  const field = (x) => new Float32Array(n).fill(x)
  const sediment = {
    depth: field(0),
    clay: field(0.82),
    soil: field(0.13),
    coarse: field(0.67),
    mixedDepth: field(4),
    obstacle: field(0),
    trapped: field(0),
  }
  for (let k = 0; k < n; k++) {
    const r = Math.hypot((k % nx) - 7, Math.floor(k / nx) - 5)
    sediment.depth[k] = Math.max(0, 68 - r * 14)
  }
  const grid = {
    nx,
    nz,
    width: 231,
    depth: 165,
    base: field(6),
    heights: field(8),
    tint: -4,
    sediment,
  }
  const frame = {
    material: 'wall',
    years: 500,
    stats: { loss: 1, water: 0.17, ice: 0 },
    masonry: { seed: 307197, width: 1030, height: 440, depth: 120, elements: [], ground: grid },
    weather: {},
  }
  const view = createMasonryView(new Scene(), {})
  t.after(() => view.dispose())
  function render(cut = 'none', depth = 1) {
    view.update(frame, { mode: 'natural', cut, depth })
    const mesh = frame.shards[0]
    const g = mesh.geometry,
      count = g.userData.vertexCount
    for (const a of Object.values(g.attributes))
      assert.ok(a.array.subarray(0, count * a.itemSize).every(Number.isFinite))
    const { position: p, finish: f, normal } = g.attributes
    return { mesh, p, f, normal, count, ids: g.index.array.slice(0, g.drawRange.count) }
  }
  return { grid, view, render }
}

test('Рельеф совпадает с объёмом из расчёта, а зернистость не меняет его при перемотке', (t) => {
  const { grid, view, render } = setup(t)
  const { nx, nz, sediment } = grid
  const { ids, p, f, mesh, count } = render()
  const original = p.array.slice(0, count * 3)
  const volume = () => {
    let sum = 0
    for (let j = 0; j < ids.length; j += 3) {
      const a = ids[j],
        b = ids[j + 1],
        c = ids[j + 2]
      if (Math.max(a, b, c) >= nx * nz) continue
      sum += ((p.getY(a) + p.getY(b) + p.getY(c)) / 3 - 6) * 0.5 * 16.5 ** 2
    }
    return sum
  }
  const expected = sediment.depth.reduce((a, b) => a + b) * 16.5 ** 2
  assert.ok(Math.abs(volume() - expected) < 0.1)
  assert.equal(p.getY(7 + nx * 5), 74)
  assert.ok(f.getX(count - 1) === 6)
  for (const a of [0, count - 1]) assert.equal(view.probe({ object: mesh, faceIndex: 0, face: { a } }), null)
  render('z', 0.5)
  const replay = render()
  assert.deepEqual(replay.ids, ids)
  assert.deepEqual(replay.p.array.slice(0, count * 3), original)
})

test('Срез осыпи проходит через заданную точку по всем осям и открывает грунт', (t) => {
  const { render, grid } = setup(t)
  for (const [cut, depth, bound] of [
    ['x', 0.51, 10.3],
    ['z', 0.45, -6],
    ['y', 0.05, 22],
  ]) {
    const axis = 'xyz'.indexOf(cut)
    const { ids, p, f, normal, count } = render(cut, depth)
    for (let i = 0; i < count; i++) assert.ok(p.getComponent(i, axis) <= bound + 0.0001)
    if (cut === 'y') {
      assert.equal(p.getY(7 + grid.nx * 5), bound)
      continue
    }
    let faces = 0
    for (let j = 0; j < ids.length; j += 3) {
      const a = ids[j]
      if (f.getX(a) !== 5) continue
      assert.ok(Math.abs(p.getComponent(a, axis) - bound) < 0.0001)
      assert.equal(normal.getComponent(a, axis), 1)
      const points = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(p, ids[j + k]))
      const n = points[1].sub(points[0]).cross(points[2].sub(points[0]))
      assert.ok(n.getComponent(axis) >= 0)
      if (n.length() > 0) faces++
    }
    assert.ok(faces >= 20)
  }
  grid.sediment.depth.fill(0)
  const aged = render('z', 0.5)
  assert.ok(aged.ids.some((i) => aged.f.getX(i) === 5 && aged.p.getY(i) === 6))
  assert.ok(aged.ids.every((i) => aged.f.getX(i) !== 6))
})

test('Слой над кирпичом и под ним не образует в разрезе цельного столба осыпи', (t) => {
  const { grid, render } = setup(t)
  const { sediment } = grid
  sediment.depth.fill(30)
  sediment.obstacle.fill(55)
  sediment.trapped.fill(8)
  const dst = new Float32Array(grid.base.length)
  assert.equal(talusTop(grid, dst), dst)
  assert.equal(dst[0], 91)
  const { ids, p, f } = render('z', 0.5)
  const bands = new Set()
  for (let j = 0; j < ids.length; j += 3) {
    if (f.getX(ids[j]) !== 5) continue
    const h = [0, 1, 2].map((k) => p.getY(ids[j + k]))
    assert.ok(Math.max(...h) <= 14 || Math.min(...h) >= 69)
    for (const y of h) bands.add(y)
  }
  assert.deepEqual(bands, new Set([0, 14, 69, 91]))
  sediment.depth.fill(0)
  assert.equal(talusTop(grid)[0], 6)
})
