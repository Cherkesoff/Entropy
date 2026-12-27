import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { Experiment, MAX_YEARS } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { sedimentState } from '../src/sediment.js'
import { createDeposits } from '../src/deposits.js'
import { createBed, PITCH } from '../src/depositBed.js'

const N = 50 * 13 * 24
const seed = 307199
const mid = new Experiment({ ...presets[0], seed, material: 'birch' })
const names = ['chips', 'grit', 'fines', 'removed']
const at = (experiment, years) => sedimentState(experiment, experiment.sample(years))

test('Берёза сохраняет баланс отделившейся древесины при перемотке в разных климатах', () => {
  for (const config of presets) {
    const run = new Experiment({ ...config, seed, material: 'birch' })
    let prior
    for (const years of [0, 10, 50, 150, 1000, MAX_YEARS]) {
      const frame = run.sample(years),
        inventory = sedimentState(run, frame)
      const { chips, grit, fines, removed } = inventory
      for (let i = 0; i < N; i++) {
        assert.ok(chips[i] >= 0 && grit[i] >= 0 && fines[i] >= 0 && removed[i] >= 0)
        assert.equal(chips[i] + grit[i] + fines[i] + removed[i], Number(frame.fields.loss[i] >= 0.5))
        if (prior) assert.ok(removed[i] >= prior[i])
      }
      prior = removed
      for (const key of names) {
        assert.equal(inventory.totals[key], inventory[key].reduce((x, y) => x + y, 0) / N)
      }
    }
    assert.deepEqual(at(run, 50), at(run.clone(), 50))
  }
})

test('Влажное тепло ускоряет распад уже отделившихся волокон, сохраняется история до развилки', () => {
  const cut = 50
  const wet = mid.clone(),
    dry = mid.clone()
  wet.change(cut, { ...presets[2], rain: 2100, wind: 0 })
  dry.change(cut, { ...presets[1], rain: 0, wind: 0 })
  const first = at(mid, cut)
  assert.ok(first.totals.chips > 0 && first.totals.fines > 0)
  assert.deepEqual(at(wet, cut), first)
  assert.deepEqual(at(dry, cut), first)
  const a = at(wet, cut + 10),
    b = at(dry, cut + 10)
  let compared = 0
  for (let i = 0; i < N; i++) {
    if (first.chips[i] < 0.01) continue
    assert.ok(a.removed[i] > b.removed[i])
    assert.equal(b.removed[i], first.removed[i])
    compared++
  }
  assert.ok(compared > 0)
})

test('Замена образца с тем же номером переключает осыпь и восстанавливает кирпич без следов щепок', () => {
  const parent = new Group(),
    bed = createBed(),
    layer = createDeposits(parent, null, null)
  const [group] = parent.children
  const [skin, coarse, fine] = group.children
  const view = { mode: 'natural', cut: 'none' }
  const frame = mid.sample(50)
  frame.sediment = sedimentState(mid, frame)
  // Coincident origins let us compare placement and appearance at exactly
  // equal amounts. They also decouple the check from fracture motion.
  const origins = new Float32Array(2 * N)
  for (let i = 0; i < N; i++) {
    origins[2 * i] = 5 * (i % 50) - 122.5
    origins[2 * i + 1] = 5 * Math.floor(i / 650) - 57.5
  }
  frame.fractures = { seed, origins }
  function show(material) {
    frame.material = material
    layer.update(frame, view, { ...presets[0], material })
    bed.rebuild(frame)
    for (const name of names.slice(0, 3)) {
      const v = (bed[name].reduce((a, b) => a + b) * PITCH ** 2) / (125 * N)
      assert.ok(Math.abs(v - frame.sediment.totals[name]) < 1e-6)
    }
    return {
      terrain: skin.geometry.attributes.position.array.slice(),
      matrices: coarse.instanceMatrix.array.slice(0, 16 * coarse.count),
      colors: coarse.instanceColor.array.slice(0, 3 * coarse.count),
    }
  }
  const clay = show('brick'),
    original = coarse.geometry
  const woody = show('birch')
  assert.notDeepEqual(woody.terrain, clay.terrain)
  assert.notDeepEqual(woody.colors, clay.colors)
  assert.notEqual(coarse.geometry, original)
  assert.ok(coarse.visible && fine.visible && group.visible)
  assert.equal(group.children.length, 3)
  assert.equal(coarse.geometry.attributes.position.count, original.attributes.position.count)
  for (let i = 0; i < woody.matrices.length; i += 16) {
    const m = woody.matrices
    const length = Math.hypot(m[i], m[i + 1], m[i + 2])
    const width = Math.hypot(m[i + 8], m[i + 9], m[i + 10])
    assert.ok(length > width * 3)
    assert.ok(bed.height(m[i + 12], m[i + 14]) > 0)
  }
  assert.deepEqual(show('brick'), clay)
  assert.equal(coarse.geometry, original)
  assert.deepEqual(show('birch'), woody)
  const fresh = mid.sample(0)
  fresh.sediment = sedimentState(mid, fresh)
  layer.update(fresh, view, presets[0])
  assert.equal(group.visible, false)
  assert.equal(layer.height(0, 0), 0)
  layer.dispose()
  assert.equal(parent.children.length, 0)
})
