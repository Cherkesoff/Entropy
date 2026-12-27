import { test } from 'node:test'
import assert from 'node:assert/strict'
import { edgeTravel, restWindow, restTravel } from '../src/edgeTravel.js'

const point = new Float32Array([0.125, 0, 0])
const key = (t, x, angle = 0) => [t, x, 0, 0, 0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]
test('Центр остался на месте, но длинный край продолжает движение', () => {
  const keys = [...key(0, 0), ...key(restWindow, 0, Math.PI / 6)]
  const distance = edgeTravel(keys, [point])
  assert.ok(Math.abs(distance - 250 * Math.sin(Math.PI / 12)) < 1e-5)
  assert.ok(distance > restTravel)
  assert.equal(edgeTravel(keys, []), 0)
})
test('Измерение использует только последние шаги и не зависит от знака кватерниона', () => {
  const keys = [...key(0, -100), ...key(1, 10), ...key(1 + restWindow, 11.5)]
  for (let i = keys.length - 4; i < keys.length; i++) keys[i] *= -1
  assert.equal(edgeTravel(keys, [point]), 1.5)
  assert.equal(edgeTravel(key(0, 1), [point]), 0)
})
test('Смещение после поворота учитывает все части оболочки', () => {
  const keys = [...key(0, 0), ...key(restWindow, 10, Math.PI)]
  const left = new Float32Array([-0.125, 0, 0])
  assert.equal(edgeTravel(keys, [point, left]), 260)
  assert.equal(edgeTravel(keys, [left, point]), 260)
})
