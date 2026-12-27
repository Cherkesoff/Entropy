import { test } from 'node:test'
import assert from 'node:assert/strict'
import { grainStructure } from '../src/grains.js'

const X = 50,
  Y = 13,
  Z = 24,
  N = X * Y * Z
const seeds = [0, 1, 42, 0xabcdef, 0x80000000, 0xffffffff]

test('Зерно определяется seed и воспроизводится после вытеснения структуры из кэша', () => {
  const first = grainStructure(0)
  assert.equal(first, grainStructure(0))
  const other = grainStructure(1)
  // Compare physical interfaces even if the labels happen to be permuted.
  const oldFaces = new Set(first.edges.flatMap((e) => e.faces))
  const newFaces = other.edges.flatMap((e) => e.faces)
  const shared = newFaces.filter((f) => oldFaces.has(f)).length
  assert.ok(shared < 0.75 * newFaces.length)
  for (let i = 2; i < 10; i++) grainStructure(i)
  const replay = grainStructure(0)
  assert.notEqual(first, replay)
  assert.deepEqual(first, replay)
})

test('Все 15 600 ячеек принадлежат связным по граням зёрнам с правильным объёмом и центром масс', () => {
  for (const seed of seeds) {
    const { pattern, centers, sizes } = grainStructure(seed)
    assert.ok(pattern instanceof Uint16Array && sizes instanceof Uint16Array)
    assert.equal(pattern.length, N)
    assert.equal(centers.length, sizes.length)
    assert.ok(sizes.length >= 180 && sizes.length <= 320)
    assert.ok(Math.min(...sizes) >= 12 && Math.max(...sizes) <= 450)
    assert.ok(Math.max(...sizes) > 3 * Math.min(...sizes))
    const visited = new Uint8Array(N),
      found = new Set()
    for (let start = 0; start < N; start++) {
      if (visited[start]) continue
      const id = pattern[start]
      assert.ok(id < sizes.length)
      assert.ok(!found.has(id), `У зерна ${id} несколько компонент, seed=${seed}`)
      found.add(id)
      const queue = [start]
      visited[start] = 1
      let sumX = 0,
        sumY = 0,
        sumZ = 0
      function add(j) {
        if (visited[j] || pattern[j] !== id) return
        visited[j] = 1
        queue.push(j)
      }
      for (let k = 0; k < queue.length; k++) {
        const i = queue[k],
          x = i % X,
          y = Math.floor(i / X) % Y,
          z = Math.floor(i / (X * Y))
        sumX += (x + 0.5) * 5 - 125
        sumY += (y + 0.5) * 5
        sumZ += (z + 0.5) * 5 - 60
        if (x > 0) add(i - 1)
        if (x + 1 < X) add(i + 1)
        if (y > 0) add(i - X)
        if (y + 1 < Y) add(i + X)
        if (z > 0) add(i - X * Y)
        if (z + 1 < Z) add(i + X * Y)
      }
      assert.equal(queue.length, sizes[id])
      assert.deepEqual(
        centers[id],
        [sumX, sumY, sumZ].map((s) => s / queue.length),
      )
    }
    assert.equal(found.size, centers.length)
    assert.equal(
      sizes.reduce((a, b) => a + b, 0),
      N,
    )
  }
})

test('Граф содержит ровно одно ребро на соседнюю пару и каждую разделяющую грань ровно один раз', () => {
  for (const seed of seeds) {
    const { pattern, edges, sizes } = grainStructure(seed)
    const faces = new Uint8Array(3 * N)
    const pairs = new Set()
    for (const { a, b, faces: codes } of edges) {
      assert.ok(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < b && b < sizes.length)
      assert.ok(Array.isArray(codes) && codes.length)
      assert.ok(!pairs.has(a * sizes.length + b))
      pairs.add(a * sizes.length + b)
      for (const code of codes) {
        assert.ok(Number.isInteger(code) && code >= 0 && code < faces.length)
        assert.equal(faces[code]++, 0)
        const i = Math.floor(code / 3),
          j = i + [1, X, X * Y][code % 3]
        assert.equal(Math.min(pattern[i], pattern[j]), a)
        assert.equal(Math.max(pattern[i], pattern[j]), b)
      }
    }
    // Outer faces have no neighbour, including the end of each x row.
    for (let z = 0; z < Z; z++) {
      for (let y = 0; y < Y; y++) {
        for (let x = 0; x < X; x++) {
          const i = x + X * (y + Y * z)
          assert.equal(faces[3 * i], +(x + 1 < X && pattern[i] !== pattern[i + 1]))
          assert.equal(faces[3 * i + 1], +(y + 1 < Y && pattern[i] !== pattern[i + X]))
          assert.equal(faces[3 * i + 2], +(z + 1 < Z && pattern[i] !== pattern[i + X * Y]))
        }
      }
    }
  }
})
