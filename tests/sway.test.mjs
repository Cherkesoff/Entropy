import { test } from 'node:test'
import assert from 'node:assert/strict'
import { meadowMotion, meadowDormancy } from '../src/sway.js'
import { presets, createModel } from '../src/model.js'
import { createNature } from '../src/nature.js'
import { Scene, PerspectiveCamera } from 'three'

test('Анимация ветра сохраняет темп и при частых, и при редких кадрах', () => {
  function step(hz) {
    const m = meadowMotion()
    m.aim(1, 0, 0)
    m.aim(7, 1, 0.6)
    for (let n = 0; n < hz; n++) m.advance(1 / hz)
    return [m.wind.value, m.cover.value, m.winter.value]
  }
  const ref = step(60)
  for (const hz of [20, 30, 90, 120, 144])
    step(hz).forEach((value, i) => assert.ok(Math.abs(value - ref[i]) < 1e-8))
})
test('Смена времени года и скачки ветра не переставляют траву за один кадр', () => {
  const m = meadowMotion()
  m.aim(3, 0.1, 0.6)
  for (let i = 0; i < 960; i++) {
    const prev = [m.wind.value, m.cover.value, m.winter.value]
    const high = Math.floor(i / 7) % 2
    m.aim(high * 30, high, 1 - high)
    assert.deepEqual([m.wind.value, m.cover.value, m.winter.value], prev)
    m.advance(1 / 60)
    assert.ok(Math.abs(m.wind.value - prev[0]) < 0.31)
    assert.ok(Math.abs(m.cover.value - prev[1]) < 0.07)
    assert.ok(Math.abs(m.winter.value - prev[2]) < 0.07)
  }
  m.aim(0, 0, 0)
  for (let i = 0; i < 300; i++) m.advance(1 / 60)
  assert.equal(m.moving, false)
})

test('Осень, снег и возврат луга в том же климате после перемотки', () => {
  const mid = presets[0]
  const climate = createModel(mid)
  const state = (t) => meadowDormancy(t, mid, climate.weather(t).snowCover)
  assert.equal(state(0), 0)
  assert.ok(state(0.3258) > 0.25 && state(0.35868) > state(0.3258))
  assert.equal(state(0.6737443), 1)
  assert.equal(state(0.8379), 1)
  assert.ok(state(0.91758) < 0.45)
  assert.equal(state(1), 0)
  assert.equal(
    meadowDormancy(
      0.6737443,
      presets.find((c) => c.id === 'tropics'),
      0,
    ),
    0,
  )
  assert.equal(meadowDormancy(0, mid, 1), 1)
  assert.equal(state(5000), 0)
})

test('Снег закрывает обе группы травы, остаются шесть стеблей без цветов', () => {
  const scene = new Scene(),
    camera = new PerspectiveCamera(36, 1, 0.5, 6000)
  camera.position.set(125, 170, 400)
  camera.lookAt(0, 30, 0)
  const renderer = {
    getDrawingBufferSize: (s) => s.set(390, 844),
    getRenderTarget: () => null,
    setRenderTarget() {},
    compile() {},
    render(far) {
      this.far = far
    },
  }
  const environment = createNature(scene, renderer)
  const model = createModel(presets[0])
  function check(t) {
    environment.update(model.sample(t), presets[0], { mode: 'natural', cut: 'none' })
    for (let i = 0; i < 100; i++) environment.tick(1 / 60, camera, i / 60)
    let blades = 0,
      stems = 0,
      heads = 0,
      flat = 0
    for (const root of [scene, renderer.far])
      root.traverseVisible((mesh) => {
        const attr = mesh.geometry?.attributes
        if (!attr?.blade) return
        const state = mesh.material.uniforms.stemState.value
        for (let i = 0; i < attr.blade.count; i++) {
          const type = attr.blade.getZ(i)
          if (type === 0) {
            blades++
            if (attr.blade.getY(i) === 1 && attr.laid.getY(i) < 3 && state.y > 0.7) flat++
          }
          if (type === 3) heads++
          if (
            type === 5 &&
            attr.blade.getY(i) === 1 &&
            attr.blade.getX(i) === 1 &&
            attr.laid.getY(i) > state.x * (12 + 5 * attr.laid.getW(i))
          )
            stems++
        }
      })
    return { blades, heads, stems: stems / 2, flat }
  }
  const summer = check(0)
  assert.ok(summer.blades > 10000 && summer.heads > 0)
  assert.ok(check(0.35868).flat > 1000)
  assert.deepEqual(check(0.6737443), { blades: 0, heads: 0, stems: 6, flat: 0 })
  assert.deepEqual(check(0.8379), { blades: 0, heads: 0, stems: 6, flat: 0 })
  assert.deepEqual(check(0), summer)
  environment.dispose()
})
