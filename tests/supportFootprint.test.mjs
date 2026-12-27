import { test } from 'node:test'
import assert from 'node:assert/strict'
import { supportFootprint, supportMargin, carries, supportName } from '../src/supportFootprint.js'

test('Две опоры несут разные доли веса, а опорная отметка высоты независима', () => {
  const a = 20 * 65536,
    b = 21 * 65536
  const footprint = supportFootprint(
    [
      {
        key: a,
        force: 3,
        points: [
          [-90, -50],
          [-90, 50],
        ],
      },
      { key: b, force: 12, points: [[10, -50]] },
      { key: b, force: 15, points: [[10, 50]] },
      { key: 0, force: 0, points: [[0, 100]] },
    ],
    [0, 0],
    184,
  )
  const base = { key: a, footprint }
  assert.equal(footprint.total, 30)
  assert.deepEqual(
    footprint.reactions.map((r) => [r.key, r.share]),
    [
      [b, 0.9],
      [a, 0.1],
    ],
  )
  assert.equal(footprint.margin, 10)
  assert.ok(carries(base, b) && carries(base, a))
  assert.equal(carries(base, 0), false)
  assert.equal(supportName(b + 2), '21.2')
})

test('Уход дополнительной опоры не нарушает оставшуюся площадку', () => {
  const footprint = supportFootprint(
    [
      {
        key: 0,
        force: 90,
        points: [
          [-10, -10],
          [10, -10],
          [10, 10],
          [-10, 10],
        ],
      },
      { key: 1, force: 10, points: [[12, 0]] },
    ],
    [0, 0],
    10,
  )
  const base = { key: 0, footprint }
  assert.equal(carries(base, 1), false)
  assert.equal(carries(base, 0), true)
  assert.equal(supportFootprint([], [0, 0], 0), null)
  assert.equal(supportName(null), 'грунт')
})
test('Знак расстояния учитывает обе координаты и вырожденный контакт', () => {
  const contacts = [
    [0, 0],
    [12, 0],
    [12, 10],
    [0, 10],
    [12, 10],
    [3, 4],
  ]
  assert.equal(supportMargin(contacts, [6, 4]), 4)
  assert.equal(supportMargin(contacts.reverse(), [15, 14]), -5)
  assert.equal(supportMargin(contacts, [12, 6]), 0)
  assert.equal(
    supportMargin(
      [
        [1, 0],
        [1, 0],
      ],
      [1, 2],
    ),
    -2,
  )
  assert.equal(
    supportMargin(
      [
        [0, 0],
        [10, 0],
        [5, 0],
      ],
      [5, 2],
    ),
    -2,
  )
  assert.equal(supportMargin([], [0, 0]), null)
})
