import { fragmentSurfaces } from './brickSurface.js'

// Each slot keeps the original topology references across successive frames.
// The mesher's WeakMap can then reuse its refined label field during playback.
const slots = []
function mesh(request, i, view) {
  const slot = (slots[i] ??= { surface: fragmentSurfaces() })
  if (!request) return []
  if (request.ids) slot.ids = request.ids
  if (request.pattern) slot.pattern = request.pattern
  const { fields, seed, cracks, lost, material } = request
  const fractures = { seed, cracks, checks: request.checks, ids: slot.ids, pattern: slot.pattern }
  return slot.surface.update({ fields, fractures, material, stats: { loss: lost } }, view)
}

// The transfer buffer is separate from cached meshes. The worker can keep
// its arrays for the next update, including when only the colour map changes.
function send(sets, buffer) {
  let bytes = 0
  for (const pieces of sets) {
    for (const g of pieces) {
      if (!g?.drawRange.count) continue
      for (const a of Object.values(g.attributes)) bytes += g.userData.vertexCount * a.itemSize * 4
      bytes += Math.ceil((g.drawRange.count * g.index.array.BYTES_PER_ELEMENT) / 4) * 4
    }
  }
  if (!buffer || buffer.byteLength < bytes) buffer = new ArrayBuffer(Math.ceil(bytes / 262144) * 262144)
  let offset = 0
  function pack(a, count) {
    const length = count * a.itemSize
    const out = new a.array.constructor(buffer, offset, length)
    out.set(a.array.subarray(0, length))
    offset += out.byteLength
    return out
  }
  const meshes = sets.map((pieces) =>
    pieces.map((g) => {
      if (!g?.drawRange.count) return null
      const n = g.userData.vertexCount
      const attrs = {}
      for (const [k, a] of Object.entries(g.attributes)) attrs[k] = pack(a, n)
      // Keep the following Float32Array aligned after the index block.
      const index = pack(g.index, g.drawRange.count)
      offset = Math.ceil(offset / 4) * 4
      return { n, attrs, index, min: g.boundingBox.min.toArray(), max: g.boundingBox.max.toArray() }
    }),
  )
  self.postMessage({ meshes, buffer }, [buffer])
}

self.onmessage = ({ data: { frames, view, buffer } }) => {
  try {
    while (slots.length > frames.length) slots.pop().surface.dispose()
    send(
      frames.map((frame, i) => mesh(frame, i, view)),
      buffer,
    )
  } catch {
    self.postMessage(null)
  }
}
