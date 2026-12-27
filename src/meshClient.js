import { geometry, mark } from './brickSurface.js'

// Exclude scene nodes, histories, poses and other UI-owned state. These
// arrays are cloned by structured clone, never detached from the solver.
function request(frame, view, previous) {
  if (frame.masonry) return null
  const { ids, pattern, seed, cracks, checks } = frame.fractures
  const { water, ice, damage, loss, porosity } = frame.fields
  const fields = { water, ice, damage, loss, porosity }
  if (frame.fields.aggregate) {
    fields.aggregate = frame.fields.aggregate
    fields.itz = frame.fields.itz
  }
  if (frame.fields.depths) fields.depths = frame.fields.depths
  if (frame.fields.coating) fields.coating = frame.fields.coating
  if (frame.fields[view.mode]) fields[view.mode] = frame.fields[view.mode]
  return {
    ids: ids === previous?.ids ? null : ids,
    pattern: pattern === previous?.pattern ? null : pattern,
    seed,
    material: frame.material,
    // The wood mesher needs only the two compact fields, not every bond.
    cracks: checks ? null : cracks,
    checks,
    fields,
    lost: frame.stats.loss,
  }
}

function release(pieces) {
  for (const g of pieces) g?.dispose()
}

function upload(bank, meshes) {
  while (bank.length > meshes.length) release(bank.pop())
  for (let i = 0; i < meshes.length; i++) {
    const row = meshes[i]
    const pieces = (bank[i] ??= new Array(row.length))
    while (pieces.length > row.length) pieces.pop()?.dispose()
    pieces.length = row.length
    for (let j = 0; j < row.length; j++) {
      const data = row[j]
      let g = pieces[j]
      if (!data) {
        if (g) {
          g.setDrawRange(0, 0)
          g.userData.vertexCount = 0
          g.boundingBox.makeEmpty()
          g.boundingSphere.makeEmpty()
        }
        continue
      }
      const { n, attrs, index, min, max } = data
      if (!g || n > g.attributes.position.count || index.length > g.index.count) {
        g?.dispose()
        pieces[j] = g = geometry(n, index.length)
      }
      for (const k in attrs) {
        const a = g.attributes[k]
        a.array.set(attrs[k])
        mark(a, n)
      }
      g.index.array.set(index)
      mark(g.index, index.length)
      g.setDrawRange(0, index.length)
      g.userData.vertexCount = n
      g.boundingBox.min.fromArray(min)
      g.boundingBox.max.fromArray(max)
      g.boundingBox.getBoundingSphere(g.boundingSphere)
    }
  }
}

export function createMeshClient() {
  // Never touch the displayed bank until a later result has been accepted.
  // The consumer returns false if a seek or pause superseded the request.
  const banks = [[], []]
  let back = 0,
    worker = null,
    pending = null,
    buffer = null,
    previous = []
  let url, timeout
  function revoke() {
    if (url) URL.revokeObjectURL(url)
    url = null
  }
  function stop() {
    clearTimeout(timeout)
    worker?.terminate()
    worker = null
    pending = null
    previous = []
    buffer = null
    revoke()
  }
  function failed(event) {
    event?.preventDefault?.()
    const cb = pending
    stop()
    cb?.(null)
  }
  function receive({ data }) {
    if (!pending) return
    if (!data || !Array.isArray(data.meshes)) return failed()
    clearTimeout(timeout)
    revoke()
    try {
      buffer = data.buffer
      upload(banks[back], data.meshes)
    } catch {
      return failed()
    }
    const cb = pending
    pending = null
    if (cb(banks[back]) !== false) back ^= 1
  }
  if (typeof Worker === 'function' && typeof __ENTROPY_MESH_WORKER__ === 'string') {
    try {
      const src = new Blob([__ENTROPY_MESH_WORKER__], { type: 'text/javascript' })
      url = URL.createObjectURL(src)
      worker = new Worker(url, { name: 'Entropy mesh' })
      worker.onmessage = receive
      worker.onerror = worker.onmessageerror = failed
    } catch {
      stop()
    }
  }
  function prepare(frames, view, callback) {
    if (!worker || pending) return callback(null)
    pending = callback
    try {
      const { mode, cut, depth } = view
      const batch = frames.map((f, i) => request(f, view, previous[i]))
      previous = frames.map(
        ({ fractures }) => fractures && { ids: fractures.ids, pattern: fractures.pattern },
      )
      timeout = setTimeout(failed, 10000)
      // Natural views clip after the full body settles, in scene space.
      worker.postMessage(
        { frames: batch, view: { mode, cut: mode === 'natural' ? 'none' : cut, depth }, buffer },
        buffer ? [buffer] : [],
      )
      buffer = null
    } catch {
      failed()
    }
  }
  function dispose() {
    stop()
    for (const bank of banks) {
      for (const pieces of bank) release(pieces)
      bank.length = 0
    }
  }
  return {
    get available() {
      return !!worker
    },
    get busy() {
      return !!pending
    },
    prepare,
    dispose,
  }
}
