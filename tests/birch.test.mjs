import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presets } from '../src/model.js'
import { Experiment, readExperiment } from '../src/experiment.js'
import { grainStructure } from '../src/grains.js'
import { birchExposure } from '../src/birchExposure.js'
import { birchAnatomy, grainTraits } from '../src/birchAnatomy.js'
import { visibleBreaks } from '../src/fractureEvents.js'
import { fragmentSurfaces } from '../src/brickSurface.js'
import { fractureState } from '../src/fractureMotion.js'

test('У щепы №307197 линия трещины следует расчётным связям и раскрывается неравномерно', () => {
  const run = new Experiment({ ...presets[0], material: 'birch', seed: 307197 })
  const t = 10 + 22 / 365
  const event = visibleBreaks(run)[0]
  assert.ok(t < event.years)
  const at = (years) => {
    const f = run.sample(years)
    f.fractures = fractureState(run, f)
    return f
  }
  const f = at(t)
  const { side, drive } = f.fractures.checks
  const young = at(8).fractures.checks
  const endpoints = new Set()
  for (let i = 0; i < side.length; i++) {
    for (const [axis, offset] of [1, 50, 650].entries()) {
      if (!f.fractures.cracks[i * 3 + axis]) continue
      assert.equal(side[i] * side[i + offset], -1)
      assert.notEqual(event.ids[i], event.ids[i + offset])
      endpoints.add(i)
      endpoints.add(i + offset)
    }
  }
  assert.ok(endpoints.size > 0)
  for (let i = 0; i < drive.length; i++) {
    assert.ok(young.drive[i] <= drive[i])
    if (!endpoints.has(i)) assert.equal(drive[i], 0)
  }
  // Coordinates on the exposed upper edge, near its tip and across the grain.
  const row = 23 * 650 + 11 * 50
  assert.ok(drive[row] > drive[row + 12] && drive[row + 12] > drive[row + 14])
  const mesh = fragmentSurfaces()
  const [g] = mesh.update(f, { mode: 'natural', cut: 'none', depth: 0.5 })
  const { fault, crack } = g.attributes
  const signs = new Set()
  for (let i = 0; i < g.userData.vertexCount; i++) {
    if (crack.getX(i) > 0.65) signs.add(Math.sign(fault.getY(i)))
  }
  assert.ok(signs.has(-1) && signs.has(1))
  mesh.dispose()
  at(event.years + 0.01)
  assert.deepEqual(at(t).fractures.checks, f.fractures.checks)
})

test('Замена материала пересчитывает всю ветку при неизменной погоде и дате перехода', () => {
  const brick = new Experiment()
  brick.change(0.47, presets[3])
  brick.change(2.42, presets[1])
  const wood = brick.withSpecimen('birch')
  assert.equal(brick.material, 'brick')
  assert.equal(wood.material, 'birch')
  assert.equal(wood.seed, brick.seed)
  const db = JSON.stringify({ version: 1, years: 8.5, runs: [brick, wood] })
  const copy = readExperiment(db)
  for (const t of [0, 0.28, 0.47, 1.8, 2.42, 8.5]) {
    assert.deepEqual(wood.sample(t).weather, brick.sample(t).weather)
    assert.deepEqual(copy.runs[1].sample(t), wood.sample(t))
    assert.deepEqual(copy.runs[0].sample(t), brick.sample(t))
    assert.deepEqual(wood.withSpecimen('brick').sample(t), brick.sample(t))
  }
  const raw = JSON.parse(db)
  raw.runs[1][1].config.material = 'brick'
  assert.throws(() => readExperiment(JSON.stringify(raw)))
  assert.throws(() => new Experiment({ ...presets[0], material: 'unknown' }))
  const legacy = JSON.parse(db)
  legacy.runs.pop()
  for (const s of legacy.runs[0]) delete s.config.material
  assert.equal(readExperiment(JSON.stringify(legacy)).runs[0].material, 'brick')
})

test('Посерение зависит от солнца и дождя на всей истории образца', () => {
  const run = new Experiment({ ...presets[0], material: 'birch' })
  const cut = 1.44,
    branch = run.clone()
  branch.change(cut, { ...presets[1], rain: 0, sun: 0 })
  assert.deepEqual(birchExposure(run, 0), { sun: 0, wet: 0 })
  const base = birchExposure(run, cut)
  assert.ok(base.sun > 0 && base.wet > 0)
  for (const k of ['sun', 'wet']) {
    assert.ok(Math.abs(birchExposure(branch, cut)[k] - base[k]) < 1e-10)
    assert.ok(Math.abs(birchExposure(branch, 25)[k] - base[k]) < 1e-10)
    assert.ok(birchExposure(run, 25)[k] > base[k])
  }
  assert.deepEqual(birchExposure(branch, 0.5), birchExposure(run, 0.5))
})

test('У годичных колец, сучков и структуры общая пространственная основа', () => {
  for (const seed of [1, 42, 307197, 356154]) {
    const tree = birchAnatomy(seed)
    assert.deepEqual(tree, birchAnatomy(seed))
    const [offset, dy, dz, radius] = tree.sproutA
    const x = offset + 0.32 * 50
    const y = tree.stem[0] + x * tree.figure[2] + dy * 50
    const z = tree.stem[1] + x * tree.figure[3] + (dz * 50) / 0.945
    assert.ok(grainTraits(tree, x, y, z).knot > 0.3)
    assert.ok(grainTraits(tree, x + 55, y, z).knot < 0.15)
    assert.ok(radius > 0)
  }
})

test('Продольные пучки волокон и расчётные разломы отличаются от керамики', () => {
  const seed = 307199
  const g = grainStructure(seed, 'birch')
  assert.notDeepEqual(g.pattern, grainStructure(seed).pattern)
  let x = 0,
    z = 0
  for (const e of g.edges)
    for (const face of e.faces) {
      if (face % 3 === 0) x++
      if (face % 3 === 2) z++
    }
  assert.ok(z > 2 * x)
  const wood = new Experiment({ ...presets[0], material: 'birch', seed })
  const events = visibleBreaks(wood)
  assert.ok(events.length > 0)
  assert.ok(events.slice(0, 8).some((e) => Math.abs(e.normal[0]) < 0.4))
  const surface = fragmentSurfaces()
  function shape(run) {
    const f = run.sample(0)
    f.fractures = fractureState(run, f)
    const [g] = surface.update(f, { mode: 'natural', cut: 'none', depth: 0.5 })
    return g.attributes.position.array.slice(0, g.userData.vertexCount * 3)
  }
  const original = shape(wood)
  assert.notDeepEqual(shape(wood.withSpecimen('brick')), original)
  assert.deepEqual(original, shape(wood))
  surface.dispose()
})
