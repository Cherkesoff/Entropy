import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SEED, presets } from '../src/model.js'
import { Experiment, HOUR, MAX_YEARS } from '../src/experiment.js'
import { fractureEvents, fractureMap, MAX_PARTS } from '../src/fractureEvents.js'
import { grainStructure } from '../src/grains.js'
import { weakestCut } from '../src/faults.js'

const X = 50,
  Y = 13,
  XY = X * Y,
  N = XY * 24
const main = new Experiment()
const desert = presets.find((p) => p.id === 'sahara')
const samples = [main, ...[1, 42, 2147483647].map((seed) => new Experiment({ ...presets[0], seed }))]

function snapshot(run, years) {
  const count = fractureEvents(run).filter((event) => event.years <= years).length
  return fractureMap(run, run.sample(years), count)
}

// Check the final 3D labels directly. Diagonal contact or adjacency of the
// flattened array across a row boundary must never hold a fragment together.
function checkConnected(ids, count) {
  assert.equal(ids.length, N)
  const visited = new Uint8Array(N),
    queue = new Uint16Array(N),
    volumes = new Uint16Array(count)
  let tail = 0
  function visit(i, id) {
    if (visited[i] || ids[i] !== id) return
    visited[i] = 1
    queue[tail++] = i
  }
  for (let start = 0; start < N; start++) {
    if (visited[start]) continue
    const id = ids[start]
    assert.ok(id < count)
    assert.equal(volumes[id], 0, 'Один номер присвоен несвязанным кускам')
    const first = tail
    visit(start, id)
    for (let k = first; k < tail; k++) {
      const i = queue[k],
        x = i % X,
        y = Math.floor(i / X) % Y
      if (x > 0) visit(i - 1, id)
      if (x + 1 < X) visit(i + 1, id)
      if (y > 0) visit(i - X, id)
      if (y + 1 < Y) visit(i + X, id)
      if (i >= XY) visit(i - XY, id)
      if (i < N - XY) visit(i + XY, id)
    }
    volumes[id] = tail - first
  }
  assert.ok(volumes.every((n) => n > 0))
  assert.equal(
    volumes.reduce((a, b) => a + b, 0),
    N,
  )
  return volumes
}

test('Слабейшее сечение небольшого графа совпадает с полным перебором разделений', () => {
  const links = [
    [0, 1, 4],
    [1, 2, 1.5],
    [0, 3, 0.6],
    [1, 3, 0.75],
    [2, 3, 2.8],
    [2, 4, 3.2],
    [3, 4, 2],
  ].map(([a, b, capacity]) => ({ a, b, capacity }))
  const initial = [0.2, 0.1, -0.3, 0, 0]
  for (const rate of [
    [2, 1, -1, -1, -1],
    [1, 0, 0, 2, -3],
    [-1, 3, -1, 0, -1],
  ]) {
    let best = Infinity,
      partition
    for (let mask = 1; mask < (1 << rate.length) - 1; mask++) {
      const side = Uint8Array.from(rate, (_, i) => (mask >> i) & 1)
      const slope = rate.reduce((sum, v, i) => sum + v * side[i], 0)
      if (slope <= 0) continue
      const base = initial.reduce((sum, v, i) => sum + v * side[i], 0)
      const capacity = links.reduce((sum, e) => sum + (side[e.a] === side[e.b] ? 0 : e.capacity), 0)
      const time = (capacity - base) / slope
      if (time < best) {
        best = time
        partition = side
      }
    }
    const cut = weakestCut(rate.length, links, initial, rate, best * 2)
    assert.ok(Math.abs(cut.time - best) < 1e-8)
    assert.deepEqual(cut.side, partition)
    assert.equal(weakestCut(rate.length, links, initial, rate, best * 0.9), null)
  }
})

test('У разных образцов меняются зёрна и действительные грани будущего излома', () => {
  const imprints = []
  for (const run of samples) {
    const { pattern, edges } = grainStructure(run.seed)
    const first = fractureEvents(run)[0]
    assert.ok(first && first.years > 0)
    const early = snapshot(run, first.years * 0.25)
    const late = snapshot(run, first.years * 0.75)
    assert.equal(early.seed, run.seed)
    assert.deepEqual(early.pattern, pattern)
    assert.ok(early.ids.every((id) => id === 0))
    assert.equal(late.cracks.length, 3 * N)
    const seam = new Uint8Array(3 * N)
    for (const { faces } of edges) {
      for (const code of faces) {
        const a = Math.floor(code / 3),
          b = a + [1, X, XY][code % 3]
        if (first.ids[a] !== first.ids[b]) seam[code] = 1
      }
    }
    assert.ok(seam.some(Boolean))
    for (let i = 0; i < seam.length; i++) {
      if (seam[i]) {
        assert.ok(early.cracks[i] > 0 && early.cracks[i] < late.cracks[i] && late.cracks[i] <= 1)
      } else {
        assert.equal(early.cracks[i], 0)
        assert.equal(late.cracks[i], 0)
      }
    }
    for (const other of imprints) {
      assert.notDeepEqual(pattern, other.pattern)
      assert.notDeepEqual(seam, other.seam)
    }
    imprints.push({ pattern, seam })
  }
})

test('Каждое событие делит один кусок по контактам зёрен, все новые куски связны по граням', () => {
  for (const run of [...samples, ...presets.slice(1).map((p) => new Experiment(p))]) {
    const events = fractureEvents(run)
    const { pattern, sizes } = grainStructure(run.seed)
    let before = new Uint8Array(N)
    let volumes = [N],
      previous = 0
    assert.ok(events.length > 0 && events.length < MAX_PARTS)
    for (const [index, e] of events.entries()) {
      // Instantaneous cascading splits are allowed at a common time.
      assert.ok(e.years >= previous && e.years <= MAX_YEARS)
      assert.equal(e.child, index + 1)
      assert.ok(e.parent >= 0 && e.parent < e.child)
      assert.ok(e.point.every(Number.isFinite))
      assert.ok(Math.abs(Math.hypot(...e.normal) - 1) < 1e-6)
      const owner = new Int16Array(sizes.length).fill(-1)
      for (let i = 0; i < N; i++) {
        const id = e.ids[i],
          grain = pattern[i]
        if (owner[grain] < 0) owner[grain] = id
        assert.equal(owner[grain], id)
        assert.equal(before[i], id === e.child ? e.parent : id)
      }
      const after = checkConnected(e.ids, e.child + 1)
      assert.equal(after[e.child], e.cells)
      assert.equal(after[e.child] + after[e.parent], volumes[e.parent])
      assert.ok(Math.abs(after[e.child] / volumes[e.parent] - e.rel) < 1e-8)
      assert.ok(after[e.child] <= after[e.parent])
      before = e.ids
      previous = e.years
      volumes = after
    }
    assert.deepEqual(snapshot(run, events.at(-1).years).ids, before)
  }
})

test('Перемотка, клон и повторное создание образца воспроизводят изломы и карты', () => {
  const run = samples[1]
  const events = fractureEvents(run)
  const copy = run.clone()
  const recreated = new Experiment({ ...presets[0], seed: run.seed })
  assert.deepEqual(fractureEvents(copy), events)
  assert.deepEqual(fractureEvents(recreated), events)
  const t = (events[0].years + events.at(-1).years) / 2
  const forward = snapshot(run, t)
  snapshot(run, MAX_YEARS)
  snapshot(run, 0)
  assert.deepEqual(snapshot(run, t), forward)
  assert.deepEqual(snapshot(copy, t), forward)
  assert.deepEqual(snapshot(recreated, t), forward)
})

test('Разный климат меняет хронологию при одном образце, новая ветвь сохраняет прошлое', () => {
  const dry = new Experiment({ ...desert, seed: DEFAULT_SEED })
  const original = fractureEvents(main),
    slower = fractureEvents(dry)
  assert.deepEqual(snapshot(main, 0).pattern, snapshot(dry, 0).pattern)
  assert.ok(slower[0].years > original[0].years)
  const branch = main.clone()
  const cut = original[2].years + (2 * HOUR) / 60
  const prior = original.filter((e) => e.years <= cut)
  const before = snapshot(branch, cut)
  branch.change(cut, desert)
  const changed = fractureEvents(branch)
  const retained = changed.filter((e) => e.years <= cut)
  assert.equal(retained.length, prior.length)
  for (let i = 0; i < prior.length; i++) {
    assert.ok(Math.abs(retained[i].years - prior[i].years) <= HOUR / 60)
    assert.deepEqual(retained[i].ids, prior[i].ids)
    assert.deepEqual(retained[i].point, prior[i].point)
    assert.deepEqual(retained[i].normal, prior[i].normal)
  }
  assert.deepEqual(snapshot(branch, cut).ids, before.ids)
  assert.ok(changed[prior.length].years > original[prior.length].years)
  assert.deepEqual(fractureEvents(main), original)
})

test('История продолжается за прежним пределом 16 разделений и за 255 метками', () => {
  const events = fractureEvents(main)
  const late = events.filter((e) => e.visible >= 4 && e.years > 150 && e.years < 500)
  assert.ok(late.length > 1)
  assert.ok(events.some((e) => e.visible >= 4 && e.years > 500))
  const last = events.at(-1)
  assert.ok(last.child > 255)
  assert.ok(last.ids.includes(last.child))
  assert.equal(last.child + 1, grainStructure(main.seed).sizes.length)
  assert.deepEqual(snapshot(main, late[0].years).ids, late[0].ids)
})

test('Без осадков и перепадов температуры воздуха кирпич остаётся целым', () => {
  const quiet = new Experiment({
    ...presets[0],
    min: 20,
    max: 20,
    wind: 0,
    sun: 0,
    humidity: 0,
    rain: 0,
    ground: 'stone',
  })
  assert.deepEqual(fractureEvents(quiet), [])
  assert.ok(snapshot(quiet, MAX_YEARS).ids.every((id) => id === 0))
})
