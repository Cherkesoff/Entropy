import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fragmentSurfaces } from '../src/brickSurface.js'

// Synthetic graph snapshots isolate geometry tests from weather and fracture
// thresholds. The labels include curved branches, junctions and a small island.
const size = 50 * 13 * 24
const solid = new Uint8Array(size)
const split = new Uint8Array(size)
const full = new Uint8Array(size)
const pattern = new Uint16Array(size)
const intact = new Float32Array(3 * size)
for (let i = 0; i < size; i++) {
  const x = i % 50,
    y = ((i / 50) | 0) % 13,
    z = (i / 650) | 0
  pattern[i] = (x >> 2) + 13 * (y >> 2) + 52 * (z >> 2)
  const col = Math.max(0, Math.min(4, Math.floor((x + (z % 6 < 3 ? 1 : -1) + Math.floor(y / 5)) / 10)))
  const row = Math.max(0, Math.min(2, Math.floor((z + ((x >> 2) % 3) - 1) / 8)))
  full[i] = col + 5 * row
  split[i] = col >= 2 ? 1 : 0
}
full[16 + 50 * 6 + 650 * 5] = 15
full[18 + 50 * 5 + 650 * 11] = 16

function sample(ids, { seed = 102, cracks = intact, aged = false } = {}) {
  const d = Float32Array.from(ids, (_, i) => (aged ? 0.96 * ((((i / 50) | 0) % 13) / 12) ** 4 : 0))
  const loss = Float32Array.from(d, (x) => Math.min(1, Math.max(0, (x - 0.63) * 4)))
  return {
    fields: {
      temp: new Float32Array(size).fill(28),
      porosity: new Float32Array(size).fill(0.24),
      ice: new Float32Array(size),
      damage: d,
      loss,
      water: new Float32Array(size).fill(0.25),
    },
    stats: { loss: loss.filter((v) => v >= 0.5).length / size },
    fractures: { ids, seed, cracks, pattern },
  }
}
const view = { cut: 'none', depth: 0.5, mode: 'natural' }
const active = (pieces) => pieces.filter((g) => g?.drawRange.count)
const components = ['position', 'normal', 'clay', 'fault', 'tear', 'crack']

// A closed oriented surface must use each edge once in each direction.
// Accumulate the signed volume independently of the fragment transform.
function inspect(g) {
  const count = g.userData.vertexCount
  assert.ok(count > 0 && count <= g.attributes.position.count)
  assert.ok(g.drawRange.count <= g.index.count)
  for (const name of components) {
    const a = g.attributes[name]
    assert.ok(a && a.version > 0, name)
    assert.ok(a.array.subarray(0, count * a.itemSize).every(Number.isFinite), name)
  }
  const pos = g.attributes.position.array
  const indices = g.index.array
  const edges = new Map()
  let volume = 0
  for (let i = 0; i < g.drawRange.count; i++) {
    const start = indices[i],
      end = indices[i % 3 === 2 ? i - 2 : i + 1]
    if (start === end || start >= count || end >= count) assert.fail('Out-of-range or collapsed edge')
    const key = Math.min(start, end) * count + Math.max(start, end)
    edges.set(key, (edges.get(key) ?? 0) + (start < end ? 1 : 65536))
    if (i % 3) continue
    const a = start * 3,
      b = end * 3,
      c = indices[i + 2] * 3
    volume +=
      pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) +
      pos[a + 1] * (pos[b + 2] * pos[c] - pos[b] * pos[c + 2]) +
      pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c])
  }
  for (const incidence of edges.values()) {
    if (incidence !== 65537) assert.fail('Unpaired or multiply used triangle edge')
  }
  assert.ok(volume > 0, 'Outward normals')
  return volume / 6
}

test('Метки графа задают замкнутые куски с сохранением общего объёма', () => {
  const renderer = fragmentSurfaces()
  const [whole] = renderer.update(sample(solid), view)
  const volume = inspect(whole)
  const n = whole.userData.vertexCount
  assert.ok(whole.attributes.tear.array.subarray(0, n).every((x) => x === 100))
  assert.ok(whole.attributes.crack.array.subarray(0, n).every((x) => x === 0))
  const halves = active(renderer.update(sample(split), view))
  assert.equal(halves.length, 2)
  assert.ok(halves.every((g) => g.attributes.tear.array.subarray(0, g.userData.vertexCount).includes(0)))
  assert.ok(Math.abs(halves.map(inspect).reduce((a, b) => a + b) / volume - 1) < 0.001)
  const pieces = active(renderer.update(sample(full), view))
  assert.equal(pieces.length, 17)
  const total = pieces.map(inspect).reduce((a, b) => a + b)
  assert.ok(Math.abs(total / volume - 1) < 0.008)
  renderer.dispose()
})

test('Полная сетка 320 фрагментов, разреженные метки и возврат к одному телу', () => {
  const renderer = fragmentSurfaces()
  const ids = new Uint16Array(size)
  // 10 × 4 × 8 labelled blocks. Every inner grid junction joins eight bodies.
  for (let i = 0; i < size; i++) {
    const x = i % 50,
      y = ((i / 50) | 0) % 13,
      z = (i / 650) | 0
    ids[i] = Math.floor(x / 5) + 10 * Math.floor((y * 4) / 13) + 40 * Math.floor(z / 3)
  }
  const pieces = renderer.update(sample(ids), view)
  assert.equal(pieces.length, 320)
  assert.equal(active(pieces).length, 320)
  for (const id of [0, 31, 32, 255, 256, 319]) inspect(pieces[id])
  let disposed = false
  pieces[319].addEventListener('dispose', () => {
    disposed = true
  })
  const back = renderer.update(sample(solid), view)
  assert.equal(back.length, 1)
  assert.ok(disposed)
  const choices = [0, 31, 32, 256, 319, 320, 511, 512]
  const spread = Uint16Array.from(
    ids,
    (_, i) => choices[Number(i % 50 > 24) + 2 * Number(((i / 50) | 0) % 13 > 6) + 4 * Number(i >= 12 * 650)],
  )
  const sparse = renderer.update(sample(spread), view)
  assert.equal(sparse.length, 513)
  assert.equal(active(sparse).length, 8)
  assert.equal(sparse[2], undefined)
  for (const id of choices) inspect(sparse[id])
  renderer.dispose()
})

test('Обе стороны внутренних разломов имеют совпадающие треугольники с противоположным обходом', () => {
  const renderer = fragmentSurfaces()
  const parts = active(renderer.update(sample(full), view))
  const faces = new Map()
  // The undamaged body has a clean interior. Any triangle at least 5 mm
  // from its skin lies on a fracture, including three-piece junctions.
  for (const g of parts) {
    const p = g.attributes.position.array,
      t = g.index.array
    const interior = (i) =>
      Math.abs(p[i * 3]) < 120 && Math.abs(p[i * 3 + 1] - 32.5) < 27.5 && Math.abs(p[i * 3 + 2]) < 55
    const point = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]].join(',')
    for (let i = 0; i < g.drawRange.count; i += 3) {
      if (!interior(t[i]) || !interior(t[i + 1]) || !interior(t[i + 2])) continue
      const a = point(t[i]),
        b = point(t[i + 1]),
        c = point(t[i + 2])
      const key = [a, b, c].sort().join(';')
      const inversions = Number(a > b) + Number(b > c) + Number(a > c)
      faces.set(key, (faces.get(key) ?? 0) + (inversions % 2 ? 1 : 65536))
    }
  }
  assert.ok(faces.size > 1000)
  for (const incidence of faces.values()) if (incidence !== 65537) assert.fail('Unmatched fracture triangle')
  renderer.dispose()
})

test('При старении и сечении каждая видимая часть закрыта отсечённой поверхностью', () => {
  const renderer = fragmentSurfaces()
  for (const [axis, cut] of ['x', 'y', 'z'].entries()) {
    const depth = 0.43
    const plane = [250 * depth - 125, 65 * depth, 120 * depth - 60][axis]
    const parts = active(renderer.update(sample(full, { aged: true }), { mode: 'damage', cut, depth }))
    assert.ok(parts.length > 1)
    let cap = false
    for (const g of parts) {
      inspect(g)
      const upper = g.boundingBox.max[cut]
      assert.ok(upper <= plane + 0.0001, 'Section leaked')
      if (Math.abs(upper - plane) < 0.0001) cap = true
    }
    assert.ok(cap)
  }
  renderer.dispose()
})

test('Повтор движения, смена карты и перемотка не переносят геометрию между опытами', () => {
  const one = fragmentSurfaces(),
    two = fragmentSurfaces()
  const frame = sample(split)
  const original = one.update(frame, view)[0]
  const n = original.userData.vertexCount
  const vertices = original.attributes.position.array.slice(0, n * 3)
  const version = original.attributes.position.version
  const clayVersion = original.attributes.clay.version
  two.update(sample(full, { aged: true }), { ...view, cut: 'x' })
  const replay = one.update(sample(split), view)[0]
  assert.equal(replay.attributes.position.version, version)
  assert.equal(replay.attributes.clay.version, clayVersion)
  const thermal = one.update(frame, { ...view, mode: 'temp' })[0]
  assert.equal(thermal.attributes.position.version, version)
  assert.ok(thermal.attributes.clay.version > clayVersion)
  assert.deepEqual(thermal.attributes.position.array.slice(0, 3 * n), vertices)
  assert.equal(active(one.update(frame, { ...view, cut: 'y', depth: 0 })).length, 0)
  assert.equal(active(one.update({ ...frame, stats: { loss: 1 } }, view)).length, 0)
  assert.equal(active(one.update(sample(solid), view)).length, 1)
  const back = one.update(frame, view)[0]
  assert.deepEqual(back.attributes.position.array.slice(0, 3 * n), vertices)
  one.dispose()
  two.dispose()
})

test('У клонов одинаковая кромка, смена зерна меняет её и профиль излома', () => {
  const one = fragmentSurfaces(),
    two = fragmentSurfaces()
  function coordinates(r, seed) {
    const [g] = r.update(sample(split, { seed }), view)
    const shape = [],
      tear = []
    for (let i = 0; i < g.userData.vertexCount; i++) {
      const t = g.attributes.tear.array[i] === 0 ? tear : shape
      t.push(...g.attributes.position.array.subarray(i * 3, i * 3 + 3))
    }
    return { shape, tear }
  }
  const first = coordinates(one, 523),
    other = coordinates(one, 423)
  assert.notDeepEqual(first.shape, other.shape)
  assert.notDeepEqual(first.tear, other.tear)
  assert.deepEqual(first, coordinates(two, 523))
  assert.deepEqual(first, coordinates(one, 523))
  one.dispose()
  two.dispose()
})

test('Узкое соединение толщиной в одну ячейку не рвётся при сглаживании', () => {
  const renderer = fragmentSurfaces()
  const ids = new Uint8Array(size)
  for (let x = 3; x < 45; x++) ids[x + 6 * 50 + 11 * 650] = 1
  for (let y = 2; y <= 6; y++) ids[44 + y * 50 + 11 * 650] = 1
  for (let z = 11; z <= 19; z++) ids[44 + 2 * 50 + z * 650] = 1
  const [, g] = renderer.update(sample(ids), view)
  inspect(g)
  const n = g.userData.vertexCount
  const parent = Uint32Array.from({ length: n }, (_, i) => i)
  function root(i) {
    while (parent[i] !== i) i = parent[i]
    return i
  }
  const tri = g.index.array
  for (let i = 0; i < g.drawRange.count; i += 3) {
    const r = root(tri[i])
    parent[root(tri[i + 1])] = r
    parent[root(tri[i + 2])] = r
  }
  assert.ok(parent.every((v) => root(v) === root(0)))
  renderer.dispose()
})

test('Сила трещины следует повреждённой связи без образования произвольных щелей', () => {
  const renderer = fragmentSurfaces()
  const [whole] = renderer.update(sample(solid), view)
  const version = whole.attributes.position.version
  const p = whole.attributes.position.array
  const dims = [0, 32.5, 0]
  for (let axis = 0; axis < 3; axis++) {
    for (const level of [0.25, 0.75, 1, 0]) {
      const cracks = new Float32Array(size * 3)
      for (let i = 0; i < size; i++) {
        const at = [i % 50, ((i / 50) | 0) % 13, (i / 650) | 0]
        if (at[axis] === [24, 5, 11][axis]) cracks[i * 3 + axis] = level
      }
      const [g] = renderer.update(sample(solid, { cracks }), view)
      assert.equal(g.attributes.position.version, version)
      let peak = 0
      for (let i = 0; i < g.userData.vertexCount; i++) {
        const point = p[i * 3 + axis]
        const d = Math.abs(point - (axis === 1 ? 30 : dims[axis]))
        const value = g.attributes.crack.array[i]
        if (value < 0 || value > level + 0.00001 || (d > 2.51 && value > 0.0001))
          assert.fail('Incorrect crack amplitude or location')
        peak = Math.max(peak, value)
      }
      assert.ok(Math.abs(level - peak) < 0.01)
    }
  }
  renderer.dispose()
})
