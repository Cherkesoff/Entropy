import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3 } from 'three'
import { presets } from '../src/model.js'
import { createMasonryModel } from '../src/masonryModel.js'
import { createMasonryView } from '../src/masonryView.js'
import { scalesFor } from '../src/brick.js'

const wall = createMasonryModel({
  ...presets[0],
  material: 'wall',
  mortar: 'lime',
  plaster: 'none',
  seed: 307197,
})
// A diagnostic view suppresses grit which intentionally shares its source ID.
const whole = { mode: 'damage', cut: 'none', depth: 0.5 }
const state = (moved = []) => {
  const brickYears = new Float64Array(27).fill(Infinity)
  for (const id of moved) brickYears[id] = 115
  return { brickYears, plateYears: new Float64Array(0) }
}

// Read the actual triangles and their picking IDs from the batched GPU mesh.
function ranges(renderer, f, view = whole) {
  renderer.update(f, view)
  const mesh = f.shards[0],
    g = mesh.geometry
  const { site, position, finish, normal } = g.attributes
  const byId = new Map(),
    vertices = new Set()
  const face = {},
    weights = new Vector3(1, 0, 0)
  const hit = { object: mesh, face, barycoord: weights }
  for (let i = 0; i < g.drawRange.count; i += 3) {
    const a = g.index.getX(i)
    if (finish.getX(a) !== 1) continue
    face.a = a
    face.b = g.index.getX(i + 1)
    face.c = g.index.getX(i + 2)
    hit.faceIndex = i / 3
    const id = renderer.probe(hit).index
    if (f.masonry.elements[id].kind !== 'mortar') continue // fragments in the debris layer
    if (!byId.has(id)) byId.set(id, [])
    for (const v of [face.a, face.b, face.c]) {
      if (vertices.has(v)) continue
      vertices.add(v)
      const coords = [site.getX(v), site.getY(v), site.getZ(v)]
      const n = [normal.getX(v), normal.getY(v), normal.getZ(v)]
      assert.ok([...coords, ...n, position.getY(v)].every(Number.isFinite))
      byId.get(id).push(coords)
    }
  }
  return byId
}

test('Верхний шов №69 заканчивается над оставшейся опорой и не восстанавливается от разреза', () => {
  const view = createMasonryView(new Scene(), scalesFor('wall'))
  const frame = wall.sample(120, null, 0, null, state([21]))
  try {
    const fresh = ranges(view, wall.sample(0, null, 0, null, state()))
    assert.equal(fresh.size, 21 + 23) // 21 head joints and 23 bedding runs
    const f0 = fresh.get(69).map((p) => p[0])
    assert.ok(Math.max(...f0) - Math.min(...f0) > 250)
    const current = ranges(view, frame)
    const xs = current.get(69).map((p) => p[0])
    const [live, gone] = frame.masonry.elements[25].contacts
    assert.equal(gone.retainedSpan, 0)
    assert.ok(Math.min(...xs) >= live.mortarLo - 0.001 && Math.max(...xs) <= live.mortarHi + 0.001)
    assert.ok(Math.max(...xs) - Math.min(...xs) > 88)
    const moments = JSON.stringify(frame.stats)
    for (const [cut, depth, bound] of [
      ['z', 0.51, 1.2],
      ['x', 0.71, 216.3],
      ['y', 0.84, 369.6],
    ]) {
      const rows = ranges(view, frame, { ...whole, mode: 'water', cut, depth })
      const axis = 'xyz'.indexOf(cut)
      assert.ok(rows.size)
      for (const points of rows.values())
        for (const p of points) assert.ok(p[axis] <= bound + 0.001, cut + ' section')
      assert.equal(JSON.stringify(frame.stats), moments)
    }
    assert.deepEqual(ranges(view, frame).get(69), current.get(69))
    assert.equal(ranges(view, wall.sample(120, null, 0, null, state([20, 21]))).has(69), false)
    assert.deepEqual(ranges(view, wall.sample(0, null, 0, null, state())).get(69), fresh.get(69))
  } finally {
    view.dispose()
  }
})
