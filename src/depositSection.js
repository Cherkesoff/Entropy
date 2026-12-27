import * as T from 'three'
import { PITCH, WIDTH, DEPTH } from './depositBed.js'

const halfX = ((WIDTH - 1) * PITCH) / 2,
  halfZ = ((DEPTH - 1) * PITCH) / 2

// Keep the section in scene space. It changes neither the position of a
// resting piece nor the inventory that supports it.
export function bedLimits(view) {
  const { cut, depth } = view
  return [
    cut === 'x' ? 250 * depth - 125 : Infinity,
    cut === 'y' ? 65 * depth : Infinity,
    cut === 'z' ? 120 * depth - 60 : Infinity,
  ]
}

export function depositProfile(geometry, bed, limit) {
  const { position, normal, amounts, profile } = geometry.attributes
  const { chips, grit, fines, surface, soil, age } = bed
  const [maxX, maxY, maxZ] = limit
  const X = Math.ceil((maxX + halfX) / PITCH),
    Z = Math.ceil((maxZ + halfZ) / PITCH)
  const point = {}
  for (let i = 0; i < surface.length; i++) {
    const u = i % WIDTH,
      v = (i / WIDTH) | 0
    const x = Math.min(maxX, u * PITCH - halfX),
      z = Math.min(maxZ, v * PITCH - halfZ)
    let h = surface[i],
      mixed = soil?.[i] ?? 0,
      mature = age?.[i] ?? 0
    if (u >= X || v >= Z) {
      // Collapse excess triangles on the far side of the plane. Only
      // the last visible column needs interpolation to the exact cut.
      if (u > X || v > Z) {
        const k = Math.min(u, X) + WIDTH * Math.min(v, Z)
        position.copyAt(i, position, k)
        normal.copyAt(i, normal, k)
        amounts.copyAt(i, amounts, k)
        profile.copyAt(i, profile, k)
        continue
      }
      bed.sample(x, z, point)
      h = point.height
      mixed = point.soil ?? 0
      mature = point.age ?? 0
      amounts.setXYZ(i, point.chips, point.grit, point.fines)
    } else amounts.setXYZ(i, chips[i], grit[i], fines[i])
    position.setXYZ(i, x, Math.min(maxY, h), z)
    profile.setXYZW(i, mixed, mature, Math.max(0, h - mixed), Math.max(0, h - maxY))
    if (h > maxY) normal.setXYZ(i, 0, 1, 0)
    else {
      const dx = surface[u ? i - 1 : i] - surface[u === WIDTH - 1 ? i : i + 1]
      const dz = surface[v ? i - WIDTH : i] - surface[v === DEPTH - 1 ? i : i + WIDTH]
      const a = 1 / Math.sqrt(dx * dx + dz * dz + 4 * PITCH * PITCH)
      normal.setXYZ(i, dx * a, 2 * PITCH * a, dz * a)
    }
  }
  position.needsUpdate = normal.needsUpdate = amounts.needsUpdate = profile.needsUpdate = true
}

// A vertical cross-section closes the exposed loose and mixed layers down
// to ground. Depth is measured below the local top, not below a flat datum.
export function sectionLayer(group, material) {
  const geometry = new T.BufferGeometry()
  const max = Math.max(WIDTH, DEPTH)
  for (const [name, n] of [
    ['position', 3],
    ['normal', 3],
    ['amounts', 3],
    ['profile', 4],
  ])
    geometry.setAttribute(
      name,
      new T.BufferAttribute(new Float32Array(max * 2 * n), n).setUsage(T.DynamicDrawUsage),
    )
  const indices = new Uint16Array((max - 1) * 6)
  for (let i = 0; i < max - 1; i++) {
    const k = 2 * i
    indices.set([k, k + 2, k + 1, k + 1, k + 2, k + 3], 6 * i)
  }
  geometry.setIndex(new T.BufferAttribute(indices, 1))
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Разрез осыпи'
  mesh.raycast = () => {}
  mesh.frustumCulled = false
  group.add(mesh)
  const p = {}
  function update(bed, [maxX, , maxZ]) {
    const alongX = Number.isFinite(maxZ)
    mesh.visible = alongX || Number.isFinite(maxX)
    if (!mesh.visible) return
    const { position, normal, amounts, profile } = geometry.attributes
    const count = alongX ? WIDTH : DEPTH
    for (let i = 0; i < count; i++) {
      const x = alongX ? i * PITCH - halfX : maxX,
        z = alongX ? maxZ : halfZ - i * PITCH
      bed.sample(x, z, p)
      const mixed = p.soil ?? 0
      for (let j = 0; j < 2; j++) {
        const k = i * 2 + j
        position.setXYZ(k, x, j ? p.height : 0, z)
        normal.setXYZ(k, alongX ? 0 : 1, 0, alongX ? 1 : 0)
        amounts.setXYZ(k, p.chips, p.grit, p.fines)
        profile.setXYZW(
          k,
          mixed,
          p.age ?? 0,
          Math.max(0, p.height - mixed),
          j ? 0.001 : Math.max(0.001, p.height),
        )
      }
    }
    position.needsUpdate = normal.needsUpdate = amounts.needsUpdate = profile.needsUpdate = true
    geometry.setDrawRange(0, 6 * (count - 1))
  }
  return {
    update,
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
    },
  }
}
