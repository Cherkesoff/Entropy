import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { compact } from '../src/gravityFrame.js'
import { bearingHeights, shapeOf } from '../src/erosionShape.js'
import { brickPose } from '../src/masonryMotion.js'
import { restrictSettlement } from '../src/settlement.js'

test('Наклон и выкрашивание швов не поднимают всю кладку над исходной отметкой', () => {
  const run = new Experiment({ ...presets[0], material: 'wall', mortar: 'lime', seed: 115444 })
  for (const years of [0, 5, 50, 100, 115]) {
    const m = run.sample(years).masonry
    const bands = []
    for (let i = 0; i < m.brickCount; i++) {
      const e = m.elements[i],
        p = brickPose(e, i, m.seed, true)
      const [lo, hi] = bearingHeights(e, null, p.q, p.offset)
      bands.push([lo + p.y, hi + p.y])
      if (e.row) {
        for (const patch of e.contacts) assert.ok(bands[patch.id][1] <= bands[i][0] + 1e-4)
        assert.ok(bands[i][1] <= e.y + e.sy / 2 + 1e-4)
      }
    }
    if (!years) assert.equal(Math.round(Math.max(...bands.map((b) => b[1]))), 440)
  }
})
function brick(id, loss = 0) {
  return {
    id,
    kind: 'brick',
    sx: 80,
    sy: 40,
    sz: 40,
    loss,
    fall: 1,
    mass: 1 - loss,
    erosion: { nx: 2, ny: 1, nz: 1, solid: new Float32Array(2).fill(1 - loss) },
  }
}
function piece(e, x, y) {
  const shape = shapeOf(e)
  return {
    type: 'brick',
    index: e.id,
    part: 0,
    x,
    y,
    z: 0,
    q: [0, 0, 0, 1],
    offset: shape.offset,
    size: shape.size,
    vertical: [-20, 20],
    cells: null,
    mass: e.mass,
  }
}
test('Контакт проверяется на сохранившихся ячейках опоры и не сдвигает соседнюю часть', () => {
  const elements = [brick(0), brick(1)]
  const m = { width: 1030, brickCount: 2, elements }
  const lower = piece(elements[0], 0, 20)
  const upper = piece(elements[1], 0, 39)
  upper.base = { key: 0, supportIndex: 0 }
  const raw = new Map([
    [0, { ...lower, y: 21 }],
    [65536, { ...upper }],
  ])
  restrictSettlement([upper, lower], m, raw)
  assert.equal(upper.y, 40)
  assert.equal(lower.y, 20)
  assert.equal(raw.get(65536).y, 39)
  upper.y = 39
  upper.cells = [0]
  lower.cells = [1]
  restrictSettlement([upper, lower], m, raw)
  assert.equal(upper.y, 39)
})
test('Потеря одной опоры не позволяет оседающему фрагменту провалиться во вторую', () => {
  const a = brick(0),
    b = brick(1),
    c = brick(2)
  const m = { width: 1030, brickCount: 3, elements: [a, b, c] }
  const left = piece(a, -40, 20),
    right = piece(b, 40, 20),
    bridge = piece(c, 0, 60)
  bridge.base = { key: 0, supportIndex: 0, height: 40, span: 40, parentY: 20, top: 20 }
  left.base = { key: null, height: 0, soil: 16, point: [0, 0] }
  // Recession under one end of the upper brick. The second landing
  // patch is outside its original primary support.
  left.y = 36
  bridge.y = 76
  bridge.base.height = 56
  bridge.base.parentY = 36
  right.y = 32
  const pile = [bridge, left, right]
  const grid = {
    width: 100,
    depth: 100,
    nx: 2,
    nz: 2,
    heights: new Float32Array(4),
    sediment: {},
    amplitude: 0,
  }
  const out = compact(pile, { ...m, ground: grid }, [])
  assert.equal(out[1].y, 20)
  assert.equal(out[0].y, 72)
  assert.equal(out[2].y, 32)
  assert.deepEqual(compact(pile.slice().reverse(), { ...m, ground: grid }, []).reverse(), out)
  assert.equal(bridge.y, 76)
})
test('Утративший опору обломок не возвращается к исходной высоте другого кирпича', () => {
  const a = brick(0),
    b = brick(1)
  a.y = 330
  a.drop = 0
  const m = { width: 1030, brickCount: 2, elements: [a, b] }
  const upper = piece(b, 0, 66)
  upper.base = { key: 1, supportIndex: 0, height: 46, span: 40, parentY: 26, top: 20 }
  const result = compact([upper], m, [])
  assert.equal(result[0].y, 66)
  const lower = piece(a, 0, 31)
  upper.base.key = 0
  assert.equal(compact([upper, lower], m, [])[0].y, 66)
})
