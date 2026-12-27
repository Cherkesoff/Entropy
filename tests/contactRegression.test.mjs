import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { buildGravity, prepareEngine } from '../src/gravitySolver.js'
import { installGravity } from '../src/gravityFrame.js'
import { cellBoxes, shapeOf, solidsFor, bearingHeights } from '../src/erosionShape.js'
import { positionBlocks } from '../src/masonryMotion.js'
import { intrusions } from './intrusions.mjs'
import { shedColumns } from '../src/mineralRunout.js'
import { onset } from './scan.mjs'
import R from '@dimforge/rapier3d-deterministic-compat'
import { projection } from '../src/contactProjection.js'
import { restTravel } from '../src/edgeTravel.js'

test('Две встречные части возвращаются к общему моменту контакта без добавочного импульса', async () => {
  await prepareEngine()
  const world = new R.World({ x: 0, y: 0, z: 0 })
  try {
    const ledger = new Map()
    function piece(sign) {
      const rb = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(sign * 0.065, 0, 0))
      const col = world.createCollider(R.ColliderDesc.cuboid(0.05, 0.035, 0.025).setMass(1), rb)
      const body = {
        rb,
        cols: [col],
        meta: { type: 'brick', mass: 1 },
        before: { p: rb.translation(), q: rb.rotation() },
      }
      ledger.set(col.handle, body)
      // Offset the contact in both tangent directions. Exactly coincident
      // face centres can return a near-zero distance in the query.
      rb.setTranslation({ x: sign * 0.035, y: sign * 0.001, z: sign * 0.003 }, true)
      return body
    }
    const a = piece(-1),
      b = piece(1)
    world.step()
    const gap = () => a.cols[0].contactCollider(b.cols[0], 0.02).distance
    assert.ok(gap() < -0.01)
    const velocities = [a.rb.linvel(), b.rb.linvel()]
    projection(world, ledger, [a, b], () => {})()
    assert.ok(gap() >= -0.00081 && gap() < 0.003)
    assert.ok(Math.abs(a.rb.translation().x + b.rb.translation().x) < 1e-6)
    assert.ok(b.rb.translation().x - a.rb.translation().x > 0.099)
    assert.deepEqual([a.rb.linvel(), b.rb.linvel()], velocities)
  } finally {
    world.free()
  }
})

test('Лёгкая пластинка под кирпичом не вдавливается в неподвижное основание', async () => {
  await prepareEngine()
  const world = new R.World({ x: 0, y: 0, z: 0 })
  try {
    const ledger = new Map()
    function piece(h, y, mass) {
      const rb = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, y, 0))
      const col = world.createCollider(R.ColliderDesc.cuboid(0.05, h, 0.03).setMass(mass), rb)
      const body = { rb, cols: [col], meta: { type: 'brick', mass }, h }
      ledger.set(col.handle, body)
      return body
    }
    const lower = piece(0.004, 0.004, 0.04),
      upper = piece(0.03, 0.036, 2)
    world.step()
    const gap = () => lower.cols[0].contactCollider(upper.cols[0], 0.004).distance
    assert.ok(gap() < -0.0005)
    projection(
      world,
      ledger,
      [lower, upper],
      () => {},
      (s) => s.h - s.rb.translation().y,
    )()
    assert.ok(lower.rb.translation().y >= lower.h - 1e-7)
    assert.ok(gap() >= -0.00027)
  } finally {
    world.free()
  }
})

test('Зажатый кирпич поворачивается в пределах зазора без нового импульса', async () => {
  await prepareEngine()
  let world
  try {
    world = new R.World({ x: 0, y: 0, z: 0 })
    const ledger = new Map()
    function brick(y, active) {
      const rb = world.createRigidBody(
        (active ? R.RigidBodyDesc.dynamic() : R.RigidBodyDesc.fixed()).setTranslation(0, y, 0),
      )
      const col = world.createCollider(R.ColliderDesc.cuboid(0.125, 0.03, 0.06), rb)
      const x = { meta: { type: 'brick', mass: 1 }, rb, cols: [col] }
      ledger.set(col.handle, x)
      return x
    }
    const low = brick(-0.061, false),
      high = brick(0.061, false),
      sample = brick(0, true)
    sample.before = { p: sample.rb.translation(), q: sample.rb.rotation() }
    sample.rb.setRotation({ x: 0, y: 0, z: Math.sin(0.034), w: Math.cos(0.034) }, true)
    world.step()
    function depth() {
      return [low, high].map((s) => sample.cols[0].contactCollider(s.cols[0], 0.02)?.distance)
    }
    assert.ok(depth().every((d) => d < -0.005))
    const before = [sample.rb.linvel(), sample.rb.angvel()]
    projection(world, ledger, [sample], () => {})()
    assert.ok(depth().every((d) => d > -0.00081))
    assert.ok(Math.abs(sample.rb.rotation().z) > 0)
    assert.deepEqual([sample.rb.linvel(), sample.rb.angvel()], before)
  } finally {
    world?.free()
  }
})

test('Стена №358701 на 185-м году теряет локальную опору без общего старта старых обломков', async () => {
  const run = new Experiment({ ...presets[0], seed: 358701, material: 'wall', mortar: 'lime' })
  const table = await buildGravity(run.toJSON())
  installGravity(run, table)
  const episode = table.clips.find(
    (c) => Math.floor(c.years) === 185 && c.events.some((e) => e.type === 'release' && e.index === 7),
  )
  assert.ok(episode)
  const { early, restarted } = onset(episode)
  assert.ok(episode.tail <= restTravel)
  assert.deepEqual(restarted, [])
  assert.ok(early.includes('7.0') && early.length <= 3, early.join(', '))
  const rest = episode.rest.filter(
    (b) => b.type === 'brick' && !episode.records.some((r) => r.initial.index === b.index),
  )
  assert.ok(rest.length >= 5)
  const positions = (fraction) => {
    const f = run.sample(episode.years, { ...episode, fraction })
    return rest
      .map((s) => f.masonry.bodies.find((b) => b.index === s.index && b.part === s.part))
      .map((b) => [b.x, b.y, b.z, ...b.q])
  }
  for (const t of [0.1, 0.5, 1, 0.25]) assert.deepEqual(positions(t), positions(0))
})

test('Повторная осадка от эрозии в высокогорье не выстреливает верхним кирпичом', async () => {
  const run = new Experiment({
    ...presets.find((p) => p.id === 'mountain'),
    seed: 17465,
    material: 'wall',
    mortar: 'lime',
    plaster: 'cement',
  })
  const table = await buildGravity(run.toJSON())
  installGravity(run, table)
  // The event moves in time when a different part of the stack collapses.
  const episode = table.clips
    .filter(
      (c) => !c.events.some((e) => e.type === 'release') && c.records.some((r) => r.initial.type === 'brick'),
    )
    .sort((a, b) => Math.abs(a.years - 198) - Math.abs(b.years - 198))[0]
  assert.ok(episode)
  function top(fraction) {
    const f = run.sample(episode.years, { ...episode, fraction })
    const parts = positionBlocks(f.masonry).filter((b) => b.brick && !b.missing)
    return Math.max(...parts.map((b) => b.y + bearingHeights(b.e, b.cells, b.rot.toArray(), b.offset)[1]))
  }
  const start = top(0)
  // This passive episode used to gain 125 mm in the first 0.41 seconds.
  for (let i = 1; i <= 60; i++) assert.ok(top(i / 60) < start + 15)
})

test('Оболочка расколотой кладки сохраняет опору во всех направлениях', () => {
  const nx = 14,
    ny = 5,
    nz = 8
  const solid = Float32Array.from({ length: nx * ny * nz }, (_, i) =>
    i % 11 === 0 ? 0 : ((17 * i + 39) % 101) / 100,
  )
  const e = { sx: 250, sy: 65, sz: 120, erosion: { solid, nx, ny, nz }, damage: 0.74 }
  const box = cellBoxes(e)
  const selected = Uint16Array.from(Array.from(solid.keys()).filter((i) => i % nx < 9))
  const shape = shapeOf(e, selected)
  const clouds = solidsFor(e, selected, shape)
  for (let j = 0; j < 90; j++) {
    const n = [Math.cos(j * 0.8), Math.sin(j * 0.5), Math.cos(j * 0.1)]
    let target = -Infinity,
      actual = -Infinity
    for (const i of selected) {
      if (solid[i] < 0.055) continue
      let h = 0
      for (let d = 0; d < 3; d++) {
        const r = box[6 * i + 3 + d]
        h += (box[6 * i + d] - shape.offset[d]) * n[d] + Math.abs(n[d]) * (r - Math.min(0.35, 0.5 * r))
      }
      target = Math.max(target, h)
    }
    for (const p of clouds)
      for (let k = 0; k < p.length; k += 3)
        actual = Math.max(actual, 1000 * (p[k] * n[0] + p[k + 1] * n[1] + p[k + 2] * n[2]))
    assert.ok(Math.abs(target - actual) < 0.0001)
  }
})
test('Высокогорье №17465 сохраняет контакт и положение кирпичей между соседними обвалами', async () => {
  const run = new Experiment({
    ...presets.find((p) => p.id === 'mountain'),
    seed: 17465,
    material: 'wall',
    mortar: 'cement',
  })
  const table = await buildGravity(run.toJSON())
  installGravity(run, table)
  let chained = 0,
    checked = 0
  for (const [i, c] of table.clips.entries()) {
    const prev = table.clips[i - 1]
    if (prev && prev.years + prev.duration === c.years) {
      for (const [index, b] of c.anchors.entries())
        if (b && prev.anchors[index]) {
          assert.deepEqual(b, prev.anchors[index])
          chained++
        }
    }
    if (c.years < 65 || c.years > 75) continue
    for (let j = 0; j <= 16; j++) {
      const f = run.sample(c.years, { ...c, fraction: j / 16 })
      assert.equal(intrusions(f), 0)
      checked++
    }
  }
  assert.ok(checked >= 17 && chained > 0)
})
test('Из узкой полости крошка выходит несколькими порциями, не строя новый столб', () => {
  const h = new Float64Array(121),
    free = new Uint8Array(121).fill(1)
  h[60] = 35
  for (const i of [60, 59, 61, 49, 71, 48, 50, 70, 72]) free[i] = 0
  shedColumns(11, 11, 3, free, h, (i, j, f) => {
    const a = h[i] * f
    h[j] += a
    h[i] -= a
  })
  assert.ok(Math.max(...h) < 10)
  assert.ok(Math.abs(35 - h.reduce((s, n) => s + n, 0)) < 1e-8)
  assert.equal(h[59], 0)
})
