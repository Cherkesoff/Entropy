import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTalus, addTalus, advanceTalus, readTalus } from '../src/talus.js'
import { bedSnapshot, readBed, scheduleRunout } from '../src/wallBed.js'
import { talusTop } from '../src/talusSurface.js'

const nx = 83,
  nz = 53,
  pitch = 16.5
const n = nx * nz,
  centre = (n - 1) / 2
const plane = () => new Float32Array(n)
const fresh = () => ({
  years: 0,
  stats: {},
  masonry: {
    width: 1030,
    elements: [{ kind: 'brick', sx: 250, sy: 65, sz: 120, loss: 0.1 }],
    ground: { nx, nz, width: (nx - 1) * pitch, depth: (nz - 1) * pitch, amplitude: 0, heights: plane() },
  },
})
const sum = (a) => a.reduce((x, y) => x + y, 0)
function step(a) {
  let worst = 0
  for (let i = nx; i < n - nx; i++) {
    if (!(i % nx) || !((i + 1) % nx)) continue
    worst = Math.max(worst, a[i] - Math.min(a[i - 1], a[i + 1], a[i - nx], a[i + nx]))
  }
  return worst
}

test('Раствор отделяется раньше, чем достигает поверхности, и не увеличивает массу старой осыпи дважды', () => {
  const begin = fresh(),
    end = fresh()
  begin.masonry.elements[0].loss = 0
  const t = createTalus(nx, nz, pitch)
  const first = bedSnapshot(0, begin.masonry, readTalus(t), plane(), plane())
  addTalus(t, 0, 0, 0.351, 'mortar')
  advanceTalus(t, 0, {})
  const sec = 1 / 31536000
  const last = bedSnapshot(sec, end.masonry, readTalus(t), plane(), plane())
  last.arrivals = [{ start: 0, flight: 0.25, kg: 0.351 }]
  function at(time) {
    const f = fresh()
    readBed(f, [first, last], sec * time)
    const b = f.stats.rubble
    assert.ok(Math.abs(b.kg + b.intact - b.initial) < 1e-8)
    return b
  }
  const start = at(0.1),
    middle = at(0.4),
    finish = at(1)
  assert.equal(start.peak, 0)
  assert.ok(start.inFlight > 0.35 && middle.inFlight > 0 && middle.inFlight < start.inFlight)
  assert.ok(middle.peak > 0 && middle.peak < finish.peak)
  assert.equal(finish.inFlight, 0)
  assert.deepEqual(at(0.4), middle)
})

test('Перенос старого слоя идёт непрерывно даже при исчезающе малой потере массы', () => {
  const first = fresh(),
    last = fresh()
  last.masonry.elements[0].loss += 1e-8
  const a = createTalus(nx, nz, pitch),
    b = createTalus(nx, nz, pitch)
  addTalus(a, -2 * pitch, 0, 0.351, 'mortar')
  addTalus(b, 2 * pitch, 0, 0.351 + 3.51e-8, 'mortar')
  advanceTalus(a, 0, {})
  advanceTalus(b, 0, {})
  const sec = 1 / 31536000
  const start = 284
  const beds = [
    bedSnapshot(start, first.masonry, readTalus(a), plane(), plane()),
    bedSnapshot(start + 0.18 * sec, last.masonry, readTalus(b), plane(), plane()),
  ]
  const clip = { seconds: 0.18, years: start, duration: 0.18 * sec }
  const stock = beds.map((s) => s.depth.slice())
  scheduleRunout(beds, [clip])
  assert.equal(clip.motionSeconds, 0.18)
  const at = (fraction) => {
    const f = fresh()
    readBed(f, beds, start + fraction * clip.duration)
    assert.ok(Math.abs(f.stats.rubble.kg - 0.351) < 1e-7)
    assert.ok(
      Math.abs(f.stats.rubble.litres - (sum(f.masonry.ground.sediment.depth) * pitch ** 2) / 1e6) < 1e-5,
    )
    return talusTop(f.masonry.ground)
  }
  let prev = at(0)
  const middle = at(0.5)
  assert.notDeepEqual(prev, middle)
  const steps = Math.ceil(60 * clip.seconds)
  for (let i = 1; i <= steps; i++) {
    const now = at(i / steps)
    assert.ok(now.every((x, j) => Math.abs(x - prev[j]) < 5))
    prev = now
  }
  assert.deepEqual(at(0.5), middle)
  assert.deepEqual(
    beds.map((s) => s.depth),
    stock,
  )
})

test('При каскаде следующий удар не ждёт окончания осыпания', () => {
  const sec = 1 / 31536000
  const clips = [0, 0.15].map((t) => ({ years: t * sec, duration: 0.15 * sec, seconds: 0.15 }))
  const beds = [0, 0.15, 0.3].map((t, i) => ({ years: t * sec, depth: [i * 50] }))
  scheduleRunout(beds, clips)
  assert.equal(clips[0].duration, 0.15 * sec)
  assert.equal(clips[1].years, 0.15 * sec)
  assert.ok(beds[1].settled > beds[1].years && beds[2].settled > beds[1].settled)
  assert.equal(clips[1].duration, beds[2].settled - clips[1].years)
})

test('Осыпь не заполняет замкнутую щель до верха кирпичной стены', () => {
  const talus = createTalus(nx, nz, pitch)
  const solid = plane(),
    base = plane(),
    trapped = plane()
  for (let x = -7; x <= 7; x++) for (let z = -3; z <= 3; z++) solid[centre + x + z * nx] = 390
  solid[centre] = 0
  addTalus(talus, 0, 0, 0.25, 'brick')
  addTalus(talus, pitch, 0, 0.26, 'mortar')
  advanceTalus(talus, 0, {}, base, solid)
  assert.ok(talus.level.every(Number.isFinite))
  const result = readTalus(talus)
  assert.equal(result.depth[centre], 0)
  assert.ok(result.depth.some((v, i) => v > 0 && !solid[i]))
  assert.ok(Math.abs(result.kg - 0.51) < 1e-10)
  assert.ok(result.peak < 100)
  advanceTalus(talus, 150, {}, base, solid, trapped)
  const aged = readTalus(talus)
  assert.ok(Math.abs(aged.kg + aged.buried + aged.water + aged.wind + aged.escaped - 0.51) < 1e-10)
  assert.equal(aged.depth[centre], 0)
})

test('Тонкий налёт не поднимает всю поверхность до крыши кладки и не меняет сетку опор', () => {
  const talus = createTalus(nx, nz, pitch)
  addTalus(talus, 0, 0, 0.351, 'brick')
  advanceTalus(talus, 0, {})
  const a = readTalus(talus)
  const solid = plane(),
    trapped = plane()
  solid[centre] = 396
  trapped[centre] = a.depth[centre] - 1
  const first = bedSnapshot(0, fresh().masonry, a, solid, trapped)
  solid[centre] = 0
  const later = bedSnapshot(0.6, fresh().masonry, a, solid, plane())
  for (const time of [0, 0.3, 0.6, 0.3]) {
    const solver = fresh(),
      display = fresh()
    readBed(solver, [first, later], time, false)
    readBed(display, [first, later], time)
    const g = display.masonry.ground
    assert.deepEqual(g.heights, solver.masonry.ground.heights)
    assert.ok(g.heights.every(Number.isFinite))
    assert.ok(step(g.heights) <= pitch)
    assert.ok(step(talusTop(g)) < pitch * 1.35)
    assert.ok(Math.abs(sum(g.sediment.depth) - sum(a.depth)) < 0.001)
  }
})

test('При обрушении соседней опоры зажатая крошка ссыпается с сохранением объёма и массы', () => {
  const t = createTalus(nx, nz, pitch)
  const solid = plane(),
    trapped = plane()
  solid[centre] = 140
  trapped[centre] = 1000
  addTalus(t, 0, 0, 0.12, 'brick')
  advanceTalus(t, 0, {})
  const a = readTalus(t)
  const stock = new Float64Array(8)
  for (let i = 0; i < t.columns.length; i++) stock[i % 8] += t.columns[i]
  t.columns.fill(0)
  t.columns.set(stock, centre * 8)
  advanceTalus(t, 0, {}, plane(), solid, trapped)
  const b = readTalus(t)
  assert.ok(b.peak < 45)
  assert.ok(Math.abs(a.kg - b.kg) < 1e-10)
  assert.ok(Math.abs(a.litres - b.litres) < 1e-6)
})
