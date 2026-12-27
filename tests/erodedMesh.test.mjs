import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3, Quaternion, Raycaster } from 'three'
import { createMasonryView } from '../src/masonryView.js'
import { brickPose } from '../src/masonryMotion.js'
import { shapeOf } from '../src/erosionShape.js'

const nx = 14,
  ny = 5,
  nz = 8,
  count = nx * ny * nz
const ids = Array.from({ length: count }, (_, i) => i)
function block(sample = () => 1) {
  const solid = Float32Array.from(ids, (i) => sample(i % nx, ((i / nx) | 0) % ny, (i / (nx * ny)) | 0))
  const damage = Float32Array.from(ids, (i) => 0.1 + (0.71 * (i % nx)) / (nx - 1))
  const water = Float32Array.from(ids, (i) => 0.22 + (0.42 * (((i / nx) | 0) % ny)) / (ny - 1))
  return {
    kind: 'brick',
    id: 0,
    x: 0,
    y: 32.5,
    z: 0,
    sx: 250,
    sy: 65,
    sz: 120,
    damage: 0.25,
    water: 0.26,
    ice: 0,
    loss: 1 - solid.reduce((a, b) => a + b) / count,
    erosion: { nx, ny, nz, solid, damage, water },
    contacts: [],
  }
}
function prepare(t) {
  const scene = new Scene()
  const view = createMasonryView(scene, { damage: { min: 0, max: 1, colors: ['#aaaabb', '#ee6622'] } })
  const render = (e, extra = {}, options = {}) => {
    const f = {
      material: 'wall',
      years: 125,
      weather: { rain: 0, snowCover: 0 },
      stats: { loss: e.loss, water: 0.1, ice: 0, deltaLength: 0 },
      masonry: { width: 1030, height: 440, depth: 120, seed: 307197, elements: [e], coats: {}, ...extra },
    }
    view.update(f, { mode: 'damage', cut: 'none', depth: 0.5, ...options })
    const g = f.shards[0]?.geometry
    if (!g) return { n: 0 }
    const n = g.userData.vertexCount
    const a = Object.fromEntries(
      Object.entries(g.attributes).map(([k, v]) => [k, v.array.slice(0, n * v.itemSize)]),
    )
    const indices = g.index.array.slice(0, g.drawRange.count)
    assert.ok(indices.every((i) => i < n))
    for (const v of Object.values(a)) assert.ok(v.every(Number.isFinite))
    return { ...a, n, indices }
  }
  t.after(() => view.dispose())
  return { view, render }
}
function body(e, cells, part, move = [0, 0, 0], q = new Quaternion()) {
  const { offset, size } = shapeOf(e, cells)
  const p = new Vector3(...offset).applyQuaternion(q).add(new Vector3(...move))
  return { index: 0, part, cells, offset, size, x: p.x, y: p.y + e.y, z: p.z, q: q.toArray(), split: true }
}
function extremes(data, axis) {
  let min = Infinity,
    max = -Infinity
  for (let i = axis; i < data.length; i += 3) {
    min = Math.min(min, data[i])
    max = Math.max(max, data[i])
  }
  return [min, max]
}

test('Осыпь и упавший повёрнутый фрагмент рассекаются одной мировой плоскостью', (t) => {
  const { render } = prepare(t)
  const e = block()
  e.x = 340
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 2, -3).normalize(), 0.63)
  const fallen = body(e, ids, 4, [0, 100, 0], q)
  const field = () => new Float32Array(9)
  const ground = {
    nx: 3,
    nz: 3,
    base: field(),
    heights: field(),
    width: 900,
    depth: 600,
    tint: -4,
    sediment: { depth: field(), clay: field(), coarse: field(), soil: field(), obstacle: field() },
  }
  const m = { bodies: [fallen], ground }
  for (const [cut, depth, bound] of [
    ['x', 0.5, 0],
    ['y', 0.3, 132],
    ['z', 0.5, 0],
  ]) {
    const axis = 'xyz'.indexOf(cut)
    const result = render(e, m, { cut, depth, mode: 'natural' })
    assert.ok(result.n > 0)
    assert.ok(extremes(result.position, axis)[1] <= bound + 0.001)
    let area = 0
    for (let i = 0; i < result.indices.length; i += 3) {
      const face = result.indices.subarray(i, i + 3)
      if (!face.every((k) => result.normal[k * 3 + axis] > 0.9999 && result.finish[k * 4] === -1)) continue
      const [a, b, c] = Array.from(face, (k) => new Vector3().fromArray(result.position, 3 * k))
      assert.ok(Math.abs(a.getComponent(axis) - bound) < 0.001)
      area += b.sub(a).cross(c.sub(a)).getComponent(axis) / 2
    }
    assert.ok(area > 4800, cut + ' — нет грани среза')
    assert.ok(extremes(result.site, 0)[1] > 200)
  }
})

test('Локальная утрата кромки сохраняет противоположную грань и исходную высоту', (t) => {
  const { render } = prepare(t)
  const whole = render(block()),
    eroded = render(block((x) => (x >= 10 ? 0 : 1)))
  const [a, b] = extremes(whole.site, 0),
    [x, y] = extremes(eroded.site, 0)
  assert.ok(Math.abs(a - x) < 0.5)
  assert.ok(b - y > 65 && b - y < 75)
  const [bottom, top] = extremes(eroded.site, 1)
  assert.ok(bottom < 0.6 && top > 64.4)
  assert.ok(eroded.state.some((d, i) => i % 4 === 2 && d > 0.44))
  assert.ok(eroded.state.some((d, i) => i % 4 === 2 && d < 0.13))
  for (let i = 0; i < eroded.n; i++) assert.equal(eroded.state[i * 4 + 2], eroded.state[i * 4 + 3])
  const wet = render(block(), {}, { mode: 'water' })
  for (let i = 0; i < wet.n; i++) assert.equal(wet.state[i * 4], wet.state[i * 4 + 3])
})

test('Уцелевшая часть одной ячейки остаётся видимой. Исчезнувшая не возвращается', (t) => {
  const { render } = prepare(t)
  const tiny = block((x, y, z) => (x === 9 && y === 3 && z === 5 ? 0.06 : 0))
  assert.ok(render(tiny).n > 0)
  assert.equal(render(block(() => 0)).n, 0)
  assert.equal(render(tiny, { released: [1], bodies: [] }).n, 0)
  assert.equal(render(tiny, { bodies: [body(tiny, [], 3)] }).n, 0)
})

test('Опорная поза смещает только центр масс и учитывает оба угла наклона', () => {
  const e = block((x) => (x > 6 ? 1 : 0))
  e.tilt = 0.08
  e.tiltZ = -0.05
  e.drop = 4
  const p = brickPose(e, 0, 41, true)
  const old = brickPose({ ...e, erosion: undefined, loss: 0 }, 0, 41, true)
  const material = new Vector3(...p.offset).applyQuaternion(new Quaternion(...p.q))
  assert.ok(Math.abs(p.x - old.x - material.x) < 1e-6)
  assert.ok(Math.abs(p.y - old.y - material.y) < 1e-6)
  assert.ok(Math.abs(p.z - old.z - material.z) < 1e-6)
  assert.ok(Math.abs(p.size[0] - 125) < 1e-4)
  assert.ok(p.q[0] !== 0 && p.q[2] !== 0)
})

test('Повторное дробление и зонд сохраняют адрес материала, включая part 65534', (t) => {
  const { render, view } = prepare(t)
  const e = block()
  const left = ids.filter((i) => i % nx < 5)
  const mid = ids.filter((i) => i % nx >= 5 && i % nx < 9)
  const right = ids.filter((i) => i % nx >= 9)
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.24)
  const parts = [
    body(e, left, 32, [-20, 0, 0]),
    body(e, mid, 65534, [0, 45, 0], q),
    body(e, right, 806, [40, 0, 0]),
  ]
  const reference = render(e, { bodies: parts })
  for (const a of parts) {
    const c = new Vector3(a.x, a.y, a.z).multiplyScalar(0.24)
    const [hit] = new Raycaster(c.add(new Vector3(0, 0, 300)), new Vector3(0, 0, -1)).intersectObject(
      view.group,
      true,
    )
    const probe = view.probe(hit)
    assert.equal(probe.index, 0)
    assert.equal(probe.part, a.part)
    assert.ok(a.cells.includes(probe.cell))
  }
  const clipped = render(e, { bodies: parts }, { cut: 'x', depth: 0.5 })
  assert.ok(extremes(clipped.site, 0)[1] < 0.001)
  assert.ok(clipped.n < reference.n)
  const subset = render(e, { bodies: parts.slice(0, 1) })
  assert.ok(extremes(subset.site, 0)[1] < -24)
  const replay = render(e, { bodies: parts })
  assert.deepEqual(replay.position, reference.position)
  assert.deepEqual(replay.indices, reference.indices)
})

test('Неровная общая поверхность стыкуется у двух половин', (t) => {
  const { render } = prepare(t)
  const e = block()
  const left = ids.filter((i) => i % nx < 6 + (((i / (nx * ny)) | 0) % 3))
  const right = ids.filter((i) => !left.includes(i))
  const g = render(e, { bodies: [body(e, left, 4), body(e, right, 500)] })
  const shared = new Map()
  for (let i = 0; i < g.n; i++)
    if (g.finish[i * 4] === -1) {
      const k = Array.from(g.site.slice(i * 3, i * 3 + 3)).join('/')
      shared.set(k, (shared.get(k) ?? 0) + 1)
    }
  assert.ok(shared.size > 60)
  for (const n of shared.values()) assert.equal(n, 2)
})

test('Сечение не меняет неотсечённый контакт раствора с двумя настоящими поверхностями', (t) => {
  const { render } = prepare(t)
  const lower = block(),
    upper = block()
  upper.id = 1
  upper.y += 75
  upper.contacts = [{ id: 0, retainedSpan: 1, mortarLo: -125, mortarHi: 125 }]
  const e = {
    id: 2,
    kind: 'mortar',
    vertical: false,
    owners: [1],
    localLoss: 0,
    retainedSpan: 1,
    x: 0,
    y: 70,
    z: 0,
    sx: 250,
    sy: 10,
    sz: 120,
    water: 0.12,
    ice: 0,
    adhesion: 1,
    loss: 0,
    damage: 0.02,
  }
  const extra = { elements: [lower, upper, e] }
  const all = render(lower, extra)
  const slice = render(lower, extra, { cut: 'x', depth: 0.5 })
  const joints = (g) => {
    const heights = []
    for (let i = 0; i < g.n; i++) if (g.finish[i * 4] === 1) heights.push(g.position[i * 3 + 1])
    return heights
  }
  for (const q of [all, slice]) {
    const h = joints(q)
    assert.ok(h.length > 130)
    assert.ok(Math.min(...h) < 65.5 && Math.max(...h) > 74.5)
  }
  assert.ok(extremes(slice.site, 0)[1] <= 0.0001)
})
