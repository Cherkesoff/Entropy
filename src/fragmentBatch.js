import * as T from 'three'

// Keep the solver's individual meshes for rain, measurements and picking.
// Once many bodies have settled, submit their visible triangles in one draw.
// Local material coordinates stay attached to each piece even when rotated.
const attributes = {
  position: 3,
  normal: 3,
  materialPoint: 3,
  materialNormal: 3,
  clay: 4,
  fault: 3,
  tear: 1,
  crack: 1,
}
function allocate(count, indexCount) {
  const g = new T.BufferGeometry()
  const capacity = Math.ceil(count / 8192) * 8192
  for (const [key, n] of Object.entries(attributes)) {
    g.setAttribute(key, new T.BufferAttribute(new Float32Array(capacity * n), n).setUsage(T.DynamicDrawUsage))
  }
  g.setIndex(
    new T.BufferAttribute(new Uint32Array(Math.ceil(indexCount / 49152) * 49152), 1).setUsage(
      T.DynamicDrawUsage,
    ),
  )
  return g
}

export function fragmentBatch(group, pieces, shader) {
  const batch = new T.Mesh(new T.BufferGeometry(), shader)
  batch.visible = false
  batch.castShadow = batch.receiveShadow = true
  batch.frustumCulled = false
  batch.raycast = () => {}
  group.add(batch)
  const point = new T.Vector3()
  function update(enabled) {
    let count = 0,
      nv = 0,
      ni = 0
    if (enabled)
      for (const m of pieces.children)
        if (m.visible) {
          count++
          nv += m.geometry.userData.vertexCount
          ni += m.geometry.drawRange.count
        }
    batch.visible = count >= 12
    pieces.visible = !batch.visible
    if (!batch.visible) return
    if (
      !batch.geometry.index ||
      nv > batch.geometry.attributes.position.count ||
      ni > batch.geometry.index.count
    ) {
      batch.geometry.dispose()
      batch.geometry = allocate(nv, ni)
    }
    const g = batch.geometry,
      a = g.attributes,
      index = g.index.array
    let base = 0,
      end = 0
    for (const m of pieces.children) {
      if (!m.visible) continue
      const src = m.geometry,
        attr = src.attributes,
        n = src.userData.vertexCount
      for (const key of ['clay', 'fault', 'tear', 'crack']) {
        const size = attr[key].itemSize
        a[key].array.set(attr[key].array.subarray(0, n * size), base * size)
      }
      a.materialPoint.array.set((attr.materialPoint ?? attr.position).array.subarray(0, n * 3), base * 3)
      a.materialNormal.array.set(attr.normal.array.subarray(0, n * 3), base * 3)
      for (let i = 0; i < n; i++) {
        point
          .fromBufferAttribute(attr.position, i)
          .applyQuaternion(m.quaternion)
          .add(m.position)
          .toArray(a.position.array, 3 * (base + i))
        point
          .fromBufferAttribute(attr.normal, i)
          .applyQuaternion(m.quaternion)
          .toArray(a.normal.array, 3 * (base + i))
      }
      for (let i = 0; i < src.drawRange.count; i++) index[end++] = base + src.index.array[i]
      base += n
    }
    g.setDrawRange(0, ni)
    for (const attr of [...Object.values(a), g.index]) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, attr === g.index ? ni : nv * attr.itemSize)
      attr.needsUpdate = true
    }
  }
  function dispose() {
    batch.geometry.dispose()
  }
  return { update, dispose }
}
