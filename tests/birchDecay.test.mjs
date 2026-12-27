import { test } from 'node:test'
import assert from 'node:assert/strict'
import { weakestCut } from '../src/faults.js'
import { Experiment, readExperiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { birchCohesion } from '../src/birchModel.js'
import { fractureMap } from '../src/fractureEvents.js'
import { fragmentSurfaces } from '../src/brickSurface.js'

const wood = (c) => new Experiment({ ...c, material: 'birch', seed: 307197 })
const dry = { ...presets[1], rain: 0, humidity: 12 }

test('Усыхание в сухом климате не считается гнилью, потеря прочности от сырости сохраняется после высыхания', () => {
  const control = wood(dry).sample(20)
  assert.ok(control.stats.damage > 0)
  assert.equal(control.stats.colonization, 0)
  assert.equal(control.stats.strength, 1)
  const run = wood(presets[0])
  const t = 8.23
  const wet = run.sample(t)
  assert.ok(wet.stats.colonization > 0)
  assert.ok(wet.stats.strength < 1)
  assert.ok(wet.fields.colonization.every((x) => x >= 0 && x <= 1))
  assert.ok(wet.fields.strength.every((x) => x >= 0 && x <= 1))
  run.change(t, dry)
  assert.deepEqual(run.sample(t).fields.strength, wet.fields.strength)
  assert.deepEqual(run.sample(t).fields.colonization, wet.fields.colonization)
  const after = run.sample(t + 0.9)
  for (let i = 0; i < after.fields.loss.length; i++) {
    if (after.fields.loss[i] >= 0.5) continue
    assert.equal(after.fields.strength[i], wet.fields.strength[i])
    assert.equal(after.fields.colonization[i], wet.fields.colonization[i])
  }
  run.sample(50000)
  const saved = readExperiment(JSON.stringify({ version: 1, runs: [run], years: t + 0.9 })).runs[0]
  assert.deepEqual(saved.sample(t + 0.9), after)
})

test('Ослабление связей вызывает излом при постоянном весе и нулевом росте внешней нагрузки', () => {
  const links = [
    { a: 0, b: 1, capacity: 10 },
    { a: 1, b: 2, capacity: 12 },
  ]
  const gravity = [5, -2, -3],
    velocity = [0, 0, 0]
  assert.equal(weakestCut(3, links, gravity, velocity, 100), null)
  const wet = (e, t) => e.capacity * birchCohesion((e.a === 0 ? 0.02 : 0.005) * t)
  const cut = weakestCut(3, links, gravity, velocity, 100, wet)
  assert.ok(cut.time > 0 && cut.time < 100)
  assert.ok(Math.abs(wet(links[0], cut.time) - 5) < 1e-7)
  assert.deepEqual([...cut.side], [1, 0, 0])
  assert.equal(weakestCut(3, links, gravity, velocity, cut.time - 0.01, wet), null)
})

test('Поле поражения попадает на открытые волокна и внутренний разрез, перемотка ничего не меняет', (t) => {
  const run = wood(presets[0])
  const surface = fragmentSurfaces()
  t.after(() => surface.dispose())
  function mesh(years) {
    const f = run.sample(years)
    f.fractures = fractureMap(run, f, 0)
    assert.equal(f.fractures.checks.colonization, f.fields.colonization)
    const [g] = surface.update(f, { mode: 'natural', cut: 'z', depth: 0.54 })
    return Float32Array.from({ length: g.userData.vertexCount }, (_, i) => g.attributes.fault.getZ(i))
  }
  const old = mesh(8)
  assert.ok(old.some((v) => v > 0.15))
  assert.ok(old.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
  assert.ok(mesh(0).every((v) => v === 0))
  assert.deepEqual(mesh(8), old)
})
