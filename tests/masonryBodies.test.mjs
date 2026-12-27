import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Raycaster, Vector3, Quaternion } from 'three'
import { brickPose, positionBlocks } from '../src/masonryMotion.js'
import { createMasonryView } from '../src/masonryView.js'

const options = { mode: 'natural', cut: 'none', depth: 0.5 }
const scales = { damage: { min: 0, max: 1, colors: ['#ffffff', '#ff0000'] } }
const seed = 307197
function make(loss = 0) {
  const block = {
    kind: 'brick',
    id: 0,
    x: 0,
    y: 32.5,
    z: 0,
    sx: 250,
    sy: 65,
    sz: 120,
    drop: 0,
    loss,
    water: 0.12,
    ice: 0,
    damage: 0.24,
    temp: 18,
    stress: 0.18,
    porosity: 0.23,
    fall: 0,
  }
  const frame = {
    material: 'wall',
    years: 125,
    stats: { loss, water: 0.12, ice: 0, deltaLength: 0 },
    masonry: { seed, width: 1030, height: 440, depth: 120, elements: [block], coats: {} },
    weather: { snowCover: 0, rain: 0 },
  }
  const scene = new Scene(),
    view = createMasonryView(scene, scales)
  const render = (extra = {}) => {
    view.update(frame, { ...options, ...extra })
    const g = frame.shards[0].geometry
    const n = g.userData.vertexCount
    const v = g.attributes.position.array.slice(0, 3 * n)
    const p = g.attributes.site.array.slice(0, 3 * n)
    const f = g.attributes.finish.array.slice(0, 4 * n)
    for (const a of Object.values(g.attributes))
      assert.ok(a.array.subarray(0, n * a.itemSize).every(Number.isFinite))
    assert.ok(g.index.array.subarray(0, g.drawRange.count).every((id) => id < n))
    return { n, v, p, f }
  }
  return { frame, block, view, render }
}
function parts(loss, impact = 0) {
  const shrink = Math.cbrt(1 - loss)
  return [1, 2].map((part) => {
    const len = part === 1 ? 100 : 150,
      center = part === 1 ? -75 : 50
    return {
      index: 0,
      part,
      offset: [center, 0, 0],
      x: center * shrink,
      y: 65,
      z: 0,
      q: [0, 0, 0, 1],
      size: [len * shrink, 65 * shrink, 120 * shrink],
      split: true,
      impact,
    }
  })
}

test('Вне списка динамических тел флаг падения не двигает и не дробит кирпич', () => {
  const { frame, block, view, render } = make(0.102)
  const original = render()
  block.fall = 1
  frame.masonry.bodies = []
  assert.deepEqual(render(), original)
  const p = brickPose(block, 0, seed, true)
  const [pose] = positionBlocks(frame.masonry)
  assert.deepEqual([pose.x, pose.y, pose.z], [p.x, p.y, p.z])
  assert.deepEqual(pose.rot.toArray(), p.q)
  assert.deepEqual(pose.size, p.size)
  view.dispose()
})

test('Одна и та же неровная поверхность замыкает две неравные части', () => {
  for (const loss of [0, 0.16, 0.51, 0.83]) {
    const { frame, view, render } = make(loss)
    frame.masonry.bodies = parts(loss, 0.78)
    const { v, n, f, p } = render({ mode: 'damage' })
    const counts = new Map()
    const heights = new Set()
    for (let i = 0; i < n; ++i)
      if (f[4 * i] === -1) {
        const k = Array.from(v.slice(3 * i, 3 * i + 3), (x) => x.toFixed(3)).join('/')
        counts.set(k, (counts.get(k) ?? 0) + 1)
        heights.add(p[i * 3].toFixed(1))
      }
    assert.ok(counts.size > 40)
    assert.ok(heights.size > 10)
    for (const count of counts.values()) assert.equal(count, 2)
    assert.equal(positionBlocks(frame.masonry).length, 2)
    view.dispose()
  }
})

test('Поворот, попадание в обе части и срез в исходных координатах', () => {
  const { frame, view, render } = make(0.18)
  const bodies = (frame.masonry.bodies = parts(0.18, 0.7))
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.55)
  bodies[1].q = q.toArray()
  bodies[0].z = -80
  bodies[1].z = 70
  bodies[1].x += 86
  const saved = render()
  for (const b of bodies) {
    const c = new Vector3(b.x, b.y, b.z).multiplyScalar(0.24)
    const outward = new Vector3(0, 0, 1).applyQuaternion(new Quaternion().fromArray(b.q))
    const [hit] = new Raycaster(c.addScaledVector(outward, 310), outward.negate()).intersectObject(
      view.group,
      true,
    )
    const probe = view.probe(hit)
    assert.equal(probe.index, 0)
    assert.equal(probe.part, b.part)
    assert.ok(Math.abs(probe.point.x - b.offset[0]) < 0.001)
  }
  for (const [axis, cut] of ['x', 'y', 'z'].entries()) {
    const depth = axis === 1 ? 0.11 : 0.5,
      limit = [0, 440 * depth, 0][axis]
    const { p } = render({ cut, depth })
    for (let i = axis; i < p.length; i += 3) if (p[i] > limit + 0.0001) assert.fail('slice leak')
  }
  assert.deepEqual(saved, render())
  view.dispose()
})

test('Осыпь остаётся у контакта при смещении тела и воспроизводится при перемотке', () => {
  const { frame, view, render } = make()
  const b = { ...brickPose(frame.masonry.elements[0], 0, seed, true), index: 0, impact: 0, part: 0 }
  frame.masonry.bodies = [b]
  const plain = render()
  b.impact = 0.83
  b.localContact = [-84, -31, -55]
  b.contact = [-90, 0, -55]
  b.sinceImpact = 0.2
  const impacted = render()
  assert.ok(impacted.n > plain.n)
  assert.notDeepEqual(plain.v, impacted.v.slice(0, plain.v.length))
  b.x += 140
  const shifted = render()
  assert.deepEqual(shifted.v.slice(plain.v.length), impacted.v.slice(plain.v.length))
  b.sinceImpact = 0.01
  assert.notDeepEqual(render().v, shifted.v)
  b.x -= 140
  b.sinceImpact = 0.2
  assert.deepEqual(render(), impacted)
  view.dispose()
})
