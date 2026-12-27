import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Worker as Thread } from 'node:worker_threads'
import { buildSync } from 'esbuild'
import { fragmentSurfaces } from '../src/brickSurface.js'
import { createMeshClient } from '../src/meshClient.js'

const view = { mode: 'natural', cut: 'none', depth: 0.5 }
const size = 50 * 13 * 24
function sample(seed) {
  const arr = (x) => new Float32Array(size).fill(x)
  return {
    fields: {
      water: arr(0.1),
      ice: arr(0),
      porosity: arr(0.25),
      temp: arr(11),
      damage: arr(0),
      loss: arr(0),
    },
    stats: { loss: 0 },
    fractures: {
      seed,
      ids: Uint8Array.from({ length: size }, (_, i) => Number(i % 50 > 24)),
      pattern: new Uint16Array(size),
      cracks: new Float32Array(3 * size),
      poses: [() => {}],
    },
    history() {},
    shards: [{ uncloneable() {} }],
  }
}
function call(client, frames, options = view, accept = true) {
  return new Promise((resolve) =>
    client.prepare(frames, options, (result) => {
      resolve(result)
      return accept
    }),
  )
}

test('Отсутствие Worker или отказ CSP не мешают синхронному запуску', async (t) => {
  const disabled = createMeshClient()
  assert.equal(disabled.available, false)
  assert.equal(await call(disabled, []), null)
  disabled.dispose()
  globalThis.__ENTROPY_MESH_WORKER__ = 'blocked'
  globalThis.Worker = class {
    constructor() {
      throw Error('CSP')
    }
  }
  t.after(() => {
    delete globalThis.Worker
    delete globalThis.__ENTROPY_MESH_WORKER__
  })
  const blocked = createMeshClient()
  assert.equal(blocked.available, false)
  assert.equal(await call(blocked, []), null)
  blocked.dispose()
})

test('Фоновая сборка эквивалентна синхронной, сохраняет поля и не затрагивает текущую сцену', async (t) => {
  // Execute the same classic worker bundle on a real second thread. Actual
  // structured cloning and transfer lists catch detached buffer regressions.
  globalThis.__ENTROPY_MESH_WORKER__ = buildSync({
    entryPoints: ['src/meshWorker.js'],
    format: 'iife',
    bundle: true,
    minify: true,
    target: 'es2020',
    write: false,
  }).outputFiles[0].text
  globalThis.Worker = class {
    constructor(url) {
      assert.match(url, /^blob:/)
      const wrapper = `
        const {parentPort} = require('node:worker_threads')
        globalThis.self = {postMessage: (data,list) => parentPort.postMessage(data,list)}
        parentPort.on('message', data => self.onmessage({data}));
      `
      this.thread = new Thread(wrapper + globalThis.__ENTROPY_MESH_WORKER__, { eval: true })
      this.thread.on('message', (data) => this.onmessage({ data }))
      this.thread.on('error', (e) => {
        console.error(e.message)
        this.onerror(e)
      })
    }
    postMessage(data, transfer) {
      this.thread.postMessage(data, transfer)
    }
    terminate() {
      this.thread.terminate()
    }
  }
  const client = createMeshClient(),
    sync = fragmentSurfaces()
  t.after(() => {
    client.dispose()
    sync.dispose()
    delete globalThis.Worker
    delete globalThis.__ENTROPY_MESH_WORKER__
  })
  assert.equal(client.available, true)
  const frames = [1, 2, 3, 4].map(sample)
  frames[3].material = 'birch'
  frames[3].fractures.checks = {
    side: Int8Array.from({ length: size }, (_, i) => (i < 12 * 650 ? -1 : 1)),
    drive: new Float32Array(size).fill(0.74),
  }
  const pending = call(client, frames)
  assert.equal(client.busy, true)
  const meshes = await pending
  assert.equal(client.busy, false)
  assert.equal(meshes?.length, 4)
  function compare(frame, actual, options) {
    const expected = sync.update(frame, options)
    assert.equal(frame.fields.water.byteLength, size * 4)
    assert.equal(frame.fractures.cracks.byteLength, size * 12)
    assert.equal(actual.length, expected.length)
    for (let id = 0; id < expected.length; id++) {
      if (!expected[id]?.drawRange.count) {
        assert.ok(!actual[id]?.drawRange.count)
        continue
      }
      const g = actual[id],
        e = expected[id],
        n = e.userData.vertexCount
      assert.equal(g.userData.vertexCount, n)
      assert.deepEqual(g.boundingBox, e.boundingBox)
      assert.deepEqual(g.boundingSphere, e.boundingSphere)
      assert.deepEqual(g.drawRange, e.drawRange)
      assert.deepEqual(g.index.array.slice(0, g.drawRange.count), e.index.array.slice(0, e.drawRange.count))
      for (const [k, a] of Object.entries(e.attributes)) {
        assert.deepEqual(g.attributes[k].array.slice(0, n * a.itemSize), a.array.slice(0, n * a.itemSize))
      }
    }
  }
  frames.forEach((f, i) => compare(f, meshes[i], view))
  const clip = { ...view, mode: 'temp', cut: 'z' }
  const one = frames.slice(0, 1)
  const old = meshes[0][0]
  await call(client, one, clip, false)
  await call(client, one, clip, false)
  compare(frames[0], meshes[0], view)
  const accepted = await call(client, one, clip)
  compare(frames[0], accepted[0], clip)
  const replay = await call(client, one)
  assert.equal(replay[0][0], old)
  compare(frames[0], replay[0], view)
  // Shrink the bank that displayed the high IDs, keeping the other bank
  // live until it is superseded. No retired pieces may survive a rewind.
  const many = sample(1)
  many.fractures.ids = Uint16Array.from(
    { length: size },
    (_, i) => [0, 31, 32, 256, 319][Math.floor((i % 50) / 10)],
  )
  const high = await call(client, [many])
  compare(many, high[0], view)
  assert.equal(high[0].length, 320)
  let retired = false
  high[0][319].addEventListener('dispose', () => {
    retired = true
  })
  const firstBack = await call(client, one)
  compare(one[0], firstBack[0], view)
  assert.equal(retired, false)
  const secondBack = await call(client, one)
  assert.equal(retired, true)
  assert.equal(secondBack[0].length, 2)
  compare(one[0], secondBack[0], view)
  const bad = { ...one[0], fields: { ...one[0].fields, water: () => {} } }
  assert.equal(await call(client, [bad]), null)
  assert.equal(client.available, false)
  assert.equal(client.busy, false)
  compare(frames[0], replay[0], view)
})
