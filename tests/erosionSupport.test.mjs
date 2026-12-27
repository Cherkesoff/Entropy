import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bearingPatches } from '../src/jointLoss.js'
import { contactLoads, exhaustedSupport } from '../src/masonryBonds.js'
import { groundHeight, settleSupports, terrain } from '../src/masonryGround.js'
import { rubble } from '../src/masonryRubble.js'

const nx = 14,
  ny = 5,
  nz = 8,
  count = nx * ny * nz
const close = (x, y, error = 1e-5) => assert.ok(Math.abs(x - y) < error, `${x} ≠ ${y}`)
function unit(retained = () => 1) {
  const solid = Float32Array.from({ length: count }, (_, i) =>
    retained(i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))),
  )
  const loss = 1 - solid.reduce((a, b) => a + b) / count
  return {
    id: 0,
    row: 0,
    kind: 'brick',
    x: 0,
    y: 32.5,
    z: 0,
    sx: 250,
    sy: 65,
    sz: 120,
    bed: -1,
    loss,
    damage: loss,
    eccentricity: 0,
    contacts: [],
    exposure: 0,
    fallYear: Infinity,
    fall: 0,
    water: 0.21,
    ice: 0,
    porosity: 0.24,
    erosion: { nx, ny, nz, solid, damage: solid.map((v) => 1 - v) },
  }
}
const layout = { wall: true, brickCount: 1 }

test('Пятно опоры учитывает незатронутые и утраченные участки именно на сопряжённых гранях', () => {
  const s = { id: 0, lo: -125, hi: 125 }
  const lower = unit((x, y) => +(y !== 4 || x < 7))
  const other = unit((x, y) => +(y !== 0 || x >= 7))
  const full = unit()
  const patch = bearingPatches(s, full, lower)
  close(patch.area, 15000)
  close(patch.centreX, -62.5)
  close(patch.centreZ, 0)
  close(patch.hi, 0)
  close(bearingPatches(s, other, lower).area, 0)
  const hidden = unit((x, y) => +(y !== 2 || x < 7))
  close(hidden.loss, lower.loss)
  close(bearingPatches(s, full, hidden).area, 30000)
  full.id = 1
  full.row = 1
  full.contacts = [s]
  full.eccentricity = 1
  function unstable(base) {
    const pair = [base, full]
    return exhaustedSupport(
      full,
      'lime',
      0,
      1,
      0,
      (i) => 1 - pair[i].loss,
      null,
      (i) => pair[i],
    )
  }
  assert.equal(unstable(lower), true)
  assert.equal(unstable(hidden), false)
})

test('Усилия и осадка следуют за смещением массы и реальным низом блока', () => {
  const right = unit((x) => +(x >= 7))
  contactLoads(layout, [right], 'lime', 0)
  close(right.resultantX, 62.5)
  const head = unit((x, y) => +(y < 4))
  const foot = unit((x, y) => +(y > 0))
  const config = { ground: 'grass', seed: 9 }
  settleSupports(layout, [head], config)
  settleSupports(layout, [foot], config)
  close(head.loss, foot.loss)
  close(head.drop, 0)
  close(foot.drop, 13)
  close(foot.tilt, 0)
  close(foot.tiltZ, 0)
})

test('Основание непрерывно переходит в нулевую плоскость, твёрдый грунт сохраняет форму', () => {
  const make = (ground, exposure, seed = 307199) => {
    const e = unit()
    e.exposure = exposure
    const grid = settleSupports(layout, [e], { ground, seed })
    return { grid, e }
  }
  const start = make('grass', 0),
    aged = make('grass', 1),
    hard = make('stone', 1)
  assert.equal(terrain({ ground: aged.grid }), aged.grid)
  assert.equal(groundHeight(null, 0, 0), 0)
  assert.equal(groundHeight(aged.grid, 1500, 0), 0)
  assert.ok(start.grid.heights.every((v) => v === 0))
  assert.ok(aged.grid.heights.every((v) => v >= 0))
  assert.ok(Math.max(...hard.grid.heights) < 0.4)
  assert.ok(Math.abs(aged.e.tilt) + Math.abs(aged.e.tiltZ) > 0)
  assert.ok(aged.e.groundBearing > 0 && aged.e.groundBearing < 30000)
  const { width, depth, nx, nz, heights } = aged.grid
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const actual = groundHeight(aged.grid, width * (i / (nx - 1) - 0.5), depth * (j / (nz - 1) - 0.5))
      close(actual, heights[j * nx + i])
      if (!i || !j || i === nx - 1 || j === nz - 1) close(actual, 0)
    }
  const field = { width: 2, depth: 2, nx: 2, nz: 2, heights: new Float32Array([0, 2, 4, 10]) }
  close(groundHeight(field, -0.5, -0.5), 1.5)
  close(groundHeight(field, 0.5, 0.5), 6.5)
  assert.deepEqual(make('grass', 1).grid, aged.grid)
  assert.notDeepEqual(make('grass', 1, 42).grid.heights, aged.grid.heights)
})

test('После повторного раскола пыль следует местам потери вещества, включая исчезнувшую часть', () => {
  const e = unit(() => 0.3)
  const indices = Uint16Array.from({ length: count }, (_, i) => i)
  function piece(part, x, cells) {
    return {
      index: 0,
      part,
      x,
      y: 20,
      z: 75,
      cells,
      q: [0, 0, 0, 1],
      initialLoss: 0,
      offset: [Math.sign(x) * 62.5, 0, 0],
      size: [125, 65, 120],
    }
  }
  const left = piece(
    3,
    -380,
    indices.filter((i) => i % nx < nx / 2),
  )
  const right = piece(
    4,
    380,
    indices.filter((i) => i % nx >= nx / 2),
  )
  const m = {
    elements: [e],
    bodies: [right],
    debrisHistory: [left],
    released: [1],
    releases: [{ years: 10, loss: 0, solid: new Float32Array(count).fill(1) }],
  }
  function show() {
    const trace = []
    const out = {
      count: 0,
      used: 0,
      index: new Uint32Array(150000),
      lookup: new Int32Array(50000),
      vertex(...v) {
        this.count++
        assert.ok(v.every(Number.isFinite))
        if (v[13] === 3 && v[14] >= 0 && v[15] > 0.015) trace.push(v[0])
      },
      quad() {},
    }
    rubble(out, [{ i: 0, e, brick: true }], m, true, { mode: 'natural', cut: 'none' }, 307197, {
      years: 85,
      stats: { water: 0.1, ice: 0 },
    })
    return trace
  }
  const first = show()
  assert.ok(first.some((x) => x < -300) && first.some((x) => x > 300))
  assert.ok(first.every((x) => Math.abs(x) > 120))
  m.debrisHistory.push(right)
  m.bodies = []
  assert.deepEqual(show(), first)
  m.releases[0].solid = e.erosion.solid.slice()
  const earlier = show()
  assert.ok(earlier.length > 0 && earlier.every((x) => Math.abs(x) < 260))
})
