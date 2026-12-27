import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { fragmentBatch } from '../src/fragmentBatch.js'

test('Осыпь для общего вызова отрисовки сохраняет положение, форму и исходные координаты', () => {
  const group = new T.Group()
  const pieces = new T.Group()
  const original = new T.MeshStandardMaterial()
  const batch = fragmentBatch(group, pieces, original)
  const geom = new T.BoxGeometry(2, 7, 5)
  const n = geom.attributes.position.count
  geom.userData.vertexCount = n
  geom.setDrawRange(0, geom.index.count)
  for (const [k, s] of Object.entries({ clay: 4, fault: 3, tear: 1, crack: 1 })) {
    geom.setAttribute(k, new T.BufferAttribute(new Float32Array(n * s).fill(0.25), s))
  }
  for (let i = 0; i < 36; i++) {
    const m = new T.Mesh(geom, original)
    m.position.set(i * 2.7, i * 0.4, 8 - i * 0.8)
    m.rotation.set(i * 0.3, 1.3, -0.4)
    pieces.add(m)
  }
  batch.update(true)
  const draw = group.children[0]
  assert.equal(pieces.visible, false)
  assert.equal(draw.visible, true)
  const copy = draw.geometry
  const p = new T.Vector3(),
    q = new T.Vector3()
  for (let j = 0; j < 36; j++) {
    const m = pieces.children[j]
    for (let i = 0; i < n; i++) {
      const index = j * n + i
      p.fromBufferAttribute(geom.attributes.position, i)
      assert.ok(q.fromBufferAttribute(copy.attributes.materialPoint, index).equals(p))
      p.applyQuaternion(m.quaternion).add(m.position)
      assert.ok(q.fromBufferAttribute(copy.attributes.position, index).distanceTo(p) < 1e-5)
      assert.equal(copy.attributes.tear.getX(index), 0.25)
    }
  }
  batch.update(false)
  assert.equal(pieces.visible, true)
  assert.equal(draw.visible, false)
  pieces.children.slice(10).forEach((m) => {
    m.visible = false
  })
  batch.update(true)
  assert.equal(draw.visible, false)
  assert.equal(pieces.visible, true)
  batch.dispose()
  geom.dispose()
  original.dispose()
})
