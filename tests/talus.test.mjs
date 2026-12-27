import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addTalus, advanceTalus, createTalus, readTalus } from '../src/talus.js'

const nx = 83,
  nz = 53,
  pitch = 16.5
const centre = (nx * nz - 1) / 2
const grass = { rain: 650, temp: 6, wet: 0.7, wind: 3, grass: 1, ground: 'grass' }
const dry = { rain: 0, temp: 20, wet: 0, wind: 0, grass: 0, ground: 'stone' }
const patch = () => createTalus(nx, nz, pitch)
const plain = () => new Float32Array(nx * nz)

function balance(t, released) {
  const s = readTalus(t)
  const sum = s.kg + s.buried + s.escaped + s.water + s.wind
  assert.ok(Math.abs(sum - released) < 1e-9, [sum, released].join(' / '))
  assert.ok(t.columns.every((kg) => kg >= 0))
  assert.ok(s.depth.every((h) => h >= 0))
  assert.ok(s.mixedDepth.every((h) => h >= 0))
  for (const field of [s.clay, s.coarse, s.soil]) assert.ok(field.every((value) => value >= 0 && value <= 1))
  const mixedKg = s.mixedDepth.reduce((sum, h) => sum + h * pitch ** 2 * 1750e-9, 0)
  assert.ok(Math.abs(mixedKg - s.buried) < 1e-6)
  return s
}

test('Осыпь образует растущий склон и сохраняет объём после растекания', () => {
  const t = patch()
  addTalus(t, 0, 0, 1, 'brick')
  advanceTalus(t, 0, grass)
  const first = balance(t, 1)
  addTalus(t, 0, 0, 9, 'brick')
  advanceTalus(t, 0, grass)
  const last = balance(t, 10)
  assert.ok(first.peak > 30 && last.peak > 2 * first.peak)
  assert.ok(Math.abs(last.litres / first.litres - 10) < 1e-5)
  assert.ok(last.depth.every((h, i) => !h || last.clay[i] === 1))
  for (let i = nx; i < nx * (nz - 1); i++) {
    assert.ok(Math.abs(last.depth[i] - last.depth[i + 1]) < pitch * 0.78)
    assert.ok(Math.abs(last.depth[i] - last.depth[i + nx]) < pitch * 0.78)
  }
})

test('Подошва упавшего кирпича удерживает старый слой, свежая крошка ссыпается с края', () => {
  const t = patch(),
    base = plain(),
    solid = plain()
  addTalus(t, 0, 0, 0.5, 'brick')
  advanceTalus(t, 0, grass, base, solid)
  const old = balance(t, 0.5)
  const trapped = plain()
  solid[centre] = 100
  trapped[centre] = old.depth[centre]
  addTalus(t, 0, 0, 0.1, 'mortar')
  advanceTalus(t, 50, grass, base, solid, trapped)
  const next = balance(t, 0.6)
  assert.ok(Math.abs(next.depth[centre] - trapped[centre]) < 1e-4)
  assert.equal(next.mixedDepth[centre], 0)
  assert.ok(next.depth.some((h, i) => h > old.depth[i] + 1 && next.clay[i] < 1))
})

test('Ветер подхватывает пыль, влажная трава удерживает частицы, крупные зёрна остаются', () => {
  function storm(c) {
    const t = patch()
    addTalus(t, 0, 0, 1, 'brick')
    advanceTalus(t, 0, c)
    advanceTalus(t, 0.5, c)
    return balance(t, 1)
  }
  const bare = storm({ ...dry, wind: 15 })
  const meadow = storm({ ...grass, wind: 15 })
  assert.ok(bare.wind > 0.01 && bare.wind < 0.071)
  assert.ok(bare.wind > meadow.wind * 4)
  assert.equal(bare.buried + bare.water, 0)
  assert.ok(bare.kg > 0.929)
})

test('Осыпь из нижнего шва выходит сбоку и не переносится на крышу стопки', () => {
  const t = patch(),
    wall = plain()
  for (let i = 0; i < wall.length; i++) {
    const x = (i % nx) - (nx - 1) / 2,
      z = ((i / nx) | 0) - (nz - 1) / 2
    if (Math.abs(x) < 20 && Math.abs(z) < 5) wall[i] = 415
  }
  addTalus(t, 0, 0, 0.4, 'mortar')
  advanceTalus(t, 0, grass, plain(), wall, plain())
  const b = balance(t, 0.4)
  assert.ok(b.peak > 0)
  assert.ok(b.depth.every((h, i) => !wall[i] || h === 0))
})

test('Открытая песчаная поверхность переносит зёрна по ветру до выхода, укрытие сохраняет массу', () => {
  const c = { ...dry, wind: 6, ground: 'sand' }
  function run(wind, locked = false) {
    const t = patch(),
      trapped = plain()
    // Only sand, no suspended dust or fresh debris.
    t.columns[centre * 8 + 1] = 0.001
    if (locked) trapped[centre] = 10
    advanceTalus(t, 80, { ...c, wind }, plain(), plain(), trapped)
    const mean = t.depth.reduce((sum, h, i) => sum + h * ((i % nx) - (nx - 1) / 2), 0)
    const early = balance(t, 0.001)
    advanceTalus(t, 2000, { ...c, wind }, plain(), plain(), trapped)
    return { mean, early, late: balance(t, 0.001) }
  }
  const windy = run(6),
    calm = run(0),
    locked = run(6, true)
  assert.ok(windy.mean > 0 && windy.early.wind < 0.0001)
  assert.ok(windy.late.wind > 0.0009)
  assert.equal(calm.mean, 0)
  assert.equal(calm.late.wind, 0)
  assert.equal(locked.late.wind, 0)
  assert.equal(locked.mean, 0)
})

test('Ливень переносит мелкие частицы под уклон и через границу участка', () => {
  const t = patch(),
    slope = plain()
  for (let i = 0; i < slope.length; i++) slope[i] = 5 * (nx - 1 - (i % nx))
  const rainy = { ...dry, rain: 2000, wet: 0.9 }
  addTalus(t, pitch * 39, 0, 0.001, 'plaster')
  advanceTalus(t, 0, rainy, slope)
  assert.equal(balance(t, 0.001).depth[centre + 40], 0)
  advanceTalus(t, 30, rainy, slope)
  const after = balance(t, 0.001)
  assert.ok(after.depth[centre + 40] > 0 && after.water > 0)
  assert.equal(after.escaped + after.wind + after.buried, 0)
})

test('Переход в грунт сохраняет рельеф, с годами холм расплывается, история не мутирует', () => {
  const t = patch()
  addTalus(t, 0, 0, 5, 'brick')
  addTalus(t, 900, 0, 2, 'mortar')
  advanceTalus(t, 0, grass)
  const first = balance(t, 7)
  const original = first.depth.slice()
  assert.equal(first.escaped, 2)
  advanceTalus(t, 500, grass)
  const early = balance(t, 7)
  assert.ok(first.litres > early.litres && early.buried > 0)
  advanceTalus(t, 2500, grass)
  const late = balance(t, 7)
  assert.ok(late.buried > late.kg && late.soil[centre] > 0.95)
  assert.ok(late.mixedDepth[centre] > late.depth[centre])
  advanceTalus(t, 47000, grass)
  const ancient = balance(t, 7)
  assert.ok(ancient.mixedDepth[centre] < late.mixedDepth[centre])
  assert.ok(ancient.escaped > late.escaped)
  assert.deepEqual(first.depth, original)
})
