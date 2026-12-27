import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { Group, ShaderLib } from 'three'
import { Experiment, MAX_YEARS, readExperiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { createBed, PITCH } from '../src/depositBed.js'
import { createDeposits } from '../src/deposits.js'
import { sedimentState } from '../src/sediment.js'

const N = 50 * 13 * 24
const seed = 307199
const run = new Experiment({ ...presets[0], material: 'steel', seed })
const bins = ['adherent', 'chips', 'grit', 'fines', 'removed']
const at = (experiment, t) => sedimentState(experiment, experiment.sample(t))

test('Окисление учитывается с первой доли ячейки, без порога утраты кирпича', () => {
  for (const config of presets) {
    const r = new Experiment({ ...config, material: 'steel', seed })
    let prior
    for (const year of [0, 0.12, 1, 5, 50, 500, 1519, 5000, MAX_YEARS]) {
      const f = r.sample(year),
        s = sedimentState(r, f)
      const { adherent, chips, grit, fines, removed } = s
      for (let i = 0; i < N; i++) {
        const loss = f.fields.loss[i]
        assert.equal(adherent[i] + chips[i] + grit[i] + fines[i] + removed[i], loss)
        if (loss === 1) assert.equal(adherent[i], 0)
        if (prior) assert.ok(removed[i] >= prior[i])
      }
      for (const key of bins) {
        const field = s[key]
        assert.ok(field instanceof Float32Array && field.every((x) => x >= 0 && x <= 1))
        assert.equal(field.reduce((a, b) => a + b, 0) / N, s.totals[key])
      }
      const total = bins.reduce((sum, key) => sum + s.totals[key], 0)
      assert.ok(Math.abs(total - f.stats.loss) < 1e-12)
      prior = removed
    }
  }
  const fresh = run.sample(1)
  assert.ok(Math.max(...fresh.fields.loss) < 0.5)
  const annual = sedimentState(run, fresh)
  assert.ok(annual.totals.adherent > 0 && annual.totals.fines > 0)
  assert.equal(at(run, MAX_YEARS).totals.removed, 1)
})

test('Смыв прежнего оксида продолжается после смены климата, перемотка воспроизводима', () => {
  const cut = 53.8531
  const wet = run.clone(),
    dry = run.clone(),
    same = run.clone()
  wet.change(cut, { ...presets[0], rain: 3100, ground: 'stone' })
  dry.change(cut, { ...presets[0], rain: 0, wind: 0 })
  same.change(cut, presets[0])
  const initial = at(run, cut)
  for (const r of [wet, dry, same]) {
    assert.ok(isDeepStrictEqual(at(r, cut), initial))
    assert.ok(isDeepStrictEqual(at(r, cut - 7), at(run, cut - 7)))
  }
  const later = cut + 24
  const washed = at(wet, later)
  assert.ok(isDeepStrictEqual(at(dry, later).removed, initial.removed))
  assert.ok(washed.totals.removed > initial.totals.removed)
  assert.ok(isDeepStrictEqual(at(same, later), at(run, later)))
  at(wet, MAX_YEARS)
  at(wet, 0)
  assert.ok(isDeepStrictEqual(at(wet, later), washed))
  const saved = JSON.stringify({ version: 1, years: later, runs: [wet] })
  assert.ok(isDeepStrictEqual(at(readExperiment(saved).runs[0], later), washed))
})

test('Ржавчина оставляет низкий след и тонкие чешуйки без массива мест падения кирпичной крошки', () => {
  const bed = createBed(),
    parent = new Group()
  const deposits = createDeposits(parent, null, null)
  const [group] = parent.children
  const [skin, flakes, particles] = group.children
  const shader = { ...ShaderLib.standard, uniforms: {} }
  skin.material.onBeforeCompile(shader)
  const view = { mode: 'natural', cut: 'none' }
  const f = run.sample(100)
  f.fractures = { seed }
  f.sediment = sedimentState(run, f)
  bed.rebuild(f)
  deposits.update(f, view, run.at(0).config)
  assert.ok(group.visible && flakes.visible && particles.visible)
  assert.equal(shader.uniforms.rustBed.value, true)
  assert.equal(skin.material.transparent, true)
  assert.equal(skin.material.depthWrite, false)
  const oxideGeometry = flakes.geometry
  const transforms = flakes.instanceMatrix.array.slice(0, flakes.count * 16)
  assert.ok(Math.max(...bed.surface) < 4.6)
  let outside = 0
  for (let i = 0; i < transforms.length; i += 16) {
    const x = transforms[i + 12],
      z = transforms[i + 14]
    if (Math.abs(x) > 125 || Math.abs(z) > 60) outside++
    assert.ok(deposits.height(x, z) > 0)
    assert.equal(bed.height(x, z), bed.sample(x, z, {}).height)
    const length = Math.hypot(transforms[i], transforms[i + 1], transforms[i + 2])
    const thickness = Math.hypot(transforms[i + 4], transforms[i + 5], transforms[i + 6])
    assert.ok(thickness < length * 0.28)
  }
  assert.ok(outside > 0)
  for (const key of ['chips', 'grit', 'fines']) {
    const mass = (bed[key].reduce((a, b) => a + b, 0) * PITCH ** 2) / (125 * N)
    assert.ok(Math.abs(mass - f.sediment.totals[key]) < 1e-7)
  }
  // Keep the content and seed fixed while reusing the display slot.
  const origins = new Float32Array(N * 2)
  for (const material of ['brick', 'birch']) {
    deposits.update({ ...f, material, fractures: { seed, origins } }, view, presets[0])
    assert.equal(shader.uniforms.rustBed.value, false)
    assert.equal(skin.material.transparent, false)
    assert.equal(shader.uniforms.birchBed.value, material === 'birch')
    assert.notEqual(flakes.geometry, oxideGeometry)
  }
  deposits.update(f, view, run.at(0).config)
  assert.equal(oxideGeometry, flakes.geometry)
  assert.ok(isDeepStrictEqual(transforms, flakes.instanceMatrix.array.slice(0, flakes.count * 16)))
  for (const year of [0, MAX_YEARS]) {
    const frame = run.sample(year)
    frame.sediment = sedimentState(run, frame)
    deposits.update(frame, view, run.at(year).config)
    assert.equal(group.visible, false)
    assert.equal(deposits.height(0, 0), 0)
  }
  deposits.dispose()
  assert.equal(parent.children.length, 0)
})
