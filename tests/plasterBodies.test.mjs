import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { plasterBodies } from '../src/plasterBodies.js'
import { drawCoat, panels } from '../src/masonryCoat.js'

const close = (x, y, eps = 1e-5) => assert.ok(Math.abs(x - y) < eps, `${x} ≈ ${y}`)
const full = [Infinity, Infinity, Infinity]
const view = { mode: 'water', cut: 'none' }

test('Физические пластины соответствуют всем участкам сцепления и сохраняют объём материала', () => {
  for (const material of ['wall', 'plastered']) {
    const run = new Experiment({ ...presets[0], material, plaster: 'lime', seed: 307199 })
    const m = run.sample(100).masonry
    const entries = plasterBodies(m)
    const seen = new Set()
    const ids = new Set()
    assert.ok(entries.length > 10)
    let volume = 0,
      retained = 0,
      nominal = 0
    for (const body of entries) {
      const coat = m.coats[body.face]
      assert.ok(Number.isInteger(body.id) && !ids.has(body.id))
      ids.add(body.id)
      assert.ok(body.corners instanceof Float32Array && body.corners.length % 6 === 0)
      assert.ok(body.cells.length > 0 && body.corners.length >= 24)
      assert.equal(Math.hypot(...body.normal), 1)
      close(body.drop, m.elements[body.baseId].drop)
      for (let k = 0; k < 3; k++) {
        const coords = body.corners.filter((_, i) => i % 3 === k)
        close(Math.max(...coords) - Math.min(...coords), body.size[k], 0.0001)
        close(body.center[k] + (Math.max(...coords) + Math.min(...coords)) / 2, body.boxCenter[k], 0.0001)
        if (body.normal[k]) close(body.size[k], coat.thickness)
      }
      for (const i of body.cells) {
        const token = body.face + '/' + i
        assert.ok(!seen.has(token))
        seen.add(token)
        assert.equal(coat.groupId[i], body.id)
        assert.equal(coat.baseId[i], body.baseId)
        assert.equal(coat.fallYear[i], body.fallYear)
        assert.equal(coat.loss[i], body.loss)
      }
      volume += body.volume
      retained += body.volume * (1 - body.loss)
    }
    const areas = {
      front: m.width * m.height,
      back: m.width * m.height,
      top: m.width * m.depth,
      left: m.height * m.depth,
      right: m.height * m.depth,
    }
    let count = 0
    for (const [face, coat] of Object.entries(m.coats)) {
      count += coat.nx * coat.ny
      nominal +=
        (areas[face] * coat.thickness * coat.loss.reduce((s, loss) => s + 1 - loss, 0)) / coat.loss.length
    }
    assert.equal(seen.size, count)
    close(retained, nominal)
    close(volume, material === 'wall' ? 4532000 : 781000)
    assert.deepEqual(
      plasterBodies(run.sample(0).masonry).map((b) => b.id),
      entries.map((b) => b.id),
    )
  }
})

function pair() {
  const coat = {
    thickness: 10,
    nx: 2,
    ny: 1,
    groupId: new Uint16Array([0, 3]),
    baseId: new Uint16Array([0, 1]),
    fallYear: [12, 12],
    fall: [0.5, 0.5],
    loss: [0.1, 0.2],
    adhesion: [0, 0],
    water: [0.31, 0.68],
    damage: [0.72, 0.91],
    ice: [0, 0],
  }
  return {
    width: 1030,
    height: 440,
    depth: 120,
    plaster: 'lime',
    seed: 1,
    coats: { front: coat },
    coat,
    elements: [
      { x: -257.5, y: 220, z: 0, drop: 2 },
      { x: 257.5, y: 220, z: 0, drop: 3 },
    ],
  }
}

function mesh(m, limit = full, cache = []) {
  const out = {
    count: 0,
    vertices: [],
    quads: [],
    edges: [],
    vertex(...v) {
      assert.ok(v.every(Number.isFinite))
      this.vertices.push(v)
      this.count++
    },
    quad(a, b, c, d, forward, id) {
      this.quads.push({ indices: [a, b, c, d], forward, id })
    },
    edge(a, b, c, d, forward, id) {
      this.edges.push({ indices: [a, b, c, d], forward, id })
    },
  }
  drawCoat(out, cache, m, panels.indexOf('front'), m.coat, limit, true, view)
  return out
}

test('Две пластины одного времени падения независимо следуют позам, зонд остаётся в исходных координатах', () => {
  const m = pair(),
    bodies = plasterBodies(m)
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 2, -3).normalize(), 1.24)
  m.plates = [
    { id: 3, x: -171, y: 120, z: 62, scale: 0.68, q: q.toArray(), impact: 0.8 },
    { id: 0, x: 572, y: 83, z: 682, scale: 0.81, q: [0, 0, 0, 1], impact: 0.1 },
  ]
  const cache = [],
    out = mesh(m, full, cache)
  assert.ok(out.quads.length && out.edges.length)
  const used = new Set()
  for (const face of out.quads) {
    const index = -face.id - 1
    used.add(index)
    const body = bodies.find((b) => b.id === m.coat.groupId[index])
    const pose = m.plates.find((p) => p.id === body.id)
    const rotation = new Quaternion().fromArray(pose.q)
    for (const i of face.indices) {
      const a = out.vertices[i]
      const site = new Vector3().fromArray(a, 6)
      const point = site
        .clone()
        .sub(new Vector3(...body.center))
        .multiplyScalar(pose.scale)
        .applyQuaternion(rotation)
        .add(new Vector3(pose.x, pose.y, pose.z))
      close(point.distanceTo(new Vector3().fromArray(a)), 0)
      const n = new Vector3().fromArray(a, 3)
      close(n.length(), 1)
      close(Math.abs(n.dot(new Vector3(...body.normal).applyQuaternion(rotation))), 1)
      assert.equal(a[9], m.coat.water[index])
      assert.equal(a[12], m.coat.water[index])
    }
  }
  assert.deepEqual([...used].sort(), [0, 1])
  m.coat.fall = [0.999, 0.01]
  m.coat.fallYear = [500, 300]
  m.plates.reverse()
  assert.deepEqual(mesh(m, full, cache).vertices, out.vertices)
})

test('Покрытие повторяет просадку опоры, срез и выщелачивание, без дополнительной траектории', () => {
  const m = pair()
  m.coat.fall.fill(0)
  m.coat.loss[1] = 1
  const out = mesh(m)
  assert.ok(out.vertices.length > 0)
  for (const v of out.vertices) {
    close(v[1], Math.max(0, v[7] - 2))
    close(v[0], v[6])
    close(v[2], v[8])
  }
  assert.ok(out.quads.every((q) => q.id === -1))
  assert.equal(mesh(m, [Infinity, Infinity, 60]).count, 0)
  const cut = mesh(m, [-95, 173, 64])
  assert.ok(cut.count > 0 && cut.vertices.every((v) => v[6] <= -95 && v[7] <= 173 && v[8] <= 64))
  m.elements[0].fall = 0.3
  m.bodies = [{ index: 0, x: -251.5, y: 199, z: 22, q: [0, 0, 0, 1] }]
  for (const v of mesh(m).vertices) {
    close(v[0], v[6] + 6)
    close(v[1], v[7] - 21)
    close(v[2], v[8] + 22)
  }
  m.coat.loss.fill(1)
  assert.equal(mesh(m).count, 0)
  assert.deepEqual(plasterBodies({ width: 1030, height: 440, depth: 120 }), [])
})
