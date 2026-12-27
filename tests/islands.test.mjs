import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import { geometry } from '../src/brickSurface.js'
import { settleIslands, probeOffset } from '../src/islands.js'

const pose = () => ({ q: new Quaternion(), p: new Vector3(3, 5, -12) })
const close = (x, y) => assert.ok(Math.abs(x - y) < 0.00005, `${x} ≠ ${y}`)

// Use the renderer's actual overallocated geometry. Each tetrahedron has
// four indexed vertices and outward normals, except the interior voids.
function sample(specs) {
  const g = geometry(4 * specs.length, 12 * specs.length)
  let at = 0
  for (const [j, [x, y, z, s, hole]] of specs.entries()) {
    const base = 4 * j
    g.attributes.position.array.set([x, y, z, x + s, y, z, x, y + s, z, x, y, z + s], 3 * base)
    const faces = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]
    if (hole) faces.reverse()
    for (const i of faces) g.index.array[at++] = base + i
  }
  g.setDrawRange(0, at)
  g.userData.vertexCount = specs.length * 4
  return g
}

function floor(result, pose, body) {
  const p = new Vector3()
  let y = Infinity
  for (let i = 4 * body; i < 4 * body + 4; i++) {
    p.fromBufferAttribute(result.geometry.attributes.position, i).applyQuaternion(pose.q)
    y = Math.min(y, p.y + result.baseY)
  }
  return y
}

test('Отдельные оболочки опираются на землю в мировой системе координат, полости остаются внутри', () => {
  const g = sample([
    [-39, 38, 0, 5],
    [5, 6, 8, 24],
    [7, 9, 10, 4, true],
    [-38, 39, 1, 1, true],
    [114, 55, 24, 0.14],
  ])
  const original = g.attributes.position.array.slice()
  const t = pose()
  t.q.setFromAxisAngle(new Vector3(0.44, 1, -0.5).normalize(), 1.28)
  const out = settleIslands(g, t, 14)
  assert.notEqual(out.geometry, g)
  close(floor(out, t, 1), 14)
  close(floor(out, t, 0), 0)
  close(floor(out, t, 4), 0)
  assert.ok(floor(out, t, 2) > 14 && floor(out, t, 3) > 0)
  assert.equal(probeOffset(out.geometry, 8), 0)
  assert.equal(probeOffset(out.geometry, 12), probeOffset(out.geometry, 0))
  assert.equal(probeOffset(out.geometry, 4), 0)
  assert.equal(probeOffset(g, 0), 0)
  for (let i = 0; i < g.userData.vertexCount; i++) {
    const v = new Vector3().fromBufferAttribute(out.geometry.attributes.position, i)
    assert.ok(out.geometry.boundingBox.containsPoint(v))
    assert.ok(out.geometry.boundingSphere.containsPoint(v))
    v.applyQuaternion(t.q)
    v.y -= probeOffset(out.geometry, i)
    v.applyQuaternion(t.q.clone().invert())
    close(v.distanceTo(new Vector3().fromArray(original, 3 * i)), 0)
  }
  for (const name in g.attributes)
    if (name !== 'position') assert.equal(out.geometry.attributes[name], g.attributes[name])
  assert.equal(out.geometry.index, g.index)
  assert.deepEqual(out.geometry.drawRange, g.drawRange)
  t.q.identity()
  const landed = settleIslands(g, t)
  for (const i of [0, 1, 4]) close(floor(landed, t, i), 0)
  assert.deepEqual(g.attributes.position.array, original)
  assert.deepEqual(t.p.toArray(), [3, 5, -12])
  g.dispose()
})

test('Кэш учитывает версии координат и индексов, обновление влажности и освобождение геометрии', () => {
  const g = sample([
    [0, 4, 0, 12],
    [20, 32, 0, 8],
  ])
  const t = pose()
  const out = settleIslands(g, t)
  const copy = out.geometry
  const version = copy.attributes.position.version
  assert.equal(out.baseY, -4)
  assert.equal(probeOffset(copy, 4), -28)
  g.attributes.clay.setX(4, 0.75)
  g.attributes.clay.needsUpdate = true
  assert.equal(settleIslands(g, t).geometry, copy)
  assert.equal(copy.attributes.clay.getX(4), 0.75)
  assert.equal(copy.attributes.position.version, version)
  g.attributes.position.setY(4, 19)
  g.attributes.position.needsUpdate = true
  assert.equal(settleIslands(g, t).geometry, copy)
  assert.ok(copy.attributes.position.version > version)
  assert.equal(probeOffset(copy, 4), -15)
  // The mesher reuses its index buffer. Replacing the second island with
  // indices of the first should take us back to the original geometry.
  g.index.array.copyWithin(12, 0, 12)
  g.index.needsUpdate = true
  assert.equal(settleIslands(g, t).geometry, g)
  let disposed = 0
  copy.addEventListener('dispose', () => disposed++)
  g.dispose()
  assert.equal(disposed, 1)
  assert.equal(probeOffset(copy, 4), 0)
})

test('Цельная поверхность, включая замкнутую пору, не требует копии', () => {
  const g = sample([
    [-5, 18, 8, 21],
    [0, 20, 10, 5, true],
  ])
  const t = pose()
  const out = settleIslands(g, t, 7)
  assert.equal(out.geometry, g)
  assert.equal(out.baseY, -11)
  assert.equal(probeOffset(g, 7), 0)
  g.dispose()
  const cube = new BoxGeometry(18, 26, 5)
  assert.equal(settleIslands(cube, t).geometry, cube)
  assert.equal(settleIslands(cube, t).baseY, 13)
  cube.dispose()
})
