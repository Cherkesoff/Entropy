import * as T from 'three'
import { rubble } from './masonryRubble.js'
import { masonryFinish } from './masonryFinish.js'
import { drawBlock } from './masonryBlocks.js'
import { drawMortar, contactBuffer } from './masonryJoints.js'
import { positionBlocks } from './masonryMotion.js'
import { drawEroded } from './erodedMesh.js'
import { drawCoat, panels } from './masonryCoat.js'

// All brick faces, mortar, coating, sections and flying plates share a draw
// call. The original, undeformed locations remain available to the probe.
const features = { position: 3, normal: 3, site: 3, state: 4, finish: 4 }
class Batch {
  constructor(material) {
    this.mesh = new T.Mesh(new T.BufferGeometry(), material)
    this.mesh.frustumCulled = false
    this.mesh.receiveShadow = this.mesh.castShadow = true
    this.mesh.name = 'Кладка и покрытие'
    this.reset()
    this.capacity = 0
    this.triangles = 0
  }
  reset() {
    this.count = 0
    this.used = 0
    this.pick = 0
    this.x0 = this.y0 = this.z0 = Infinity
    this.x1 = this.y1 = this.z1 = -Infinity
  }
  grow() {
    const n = this.capacity ? this.capacity * 2 : 24576
    const g = new T.BufferGeometry(),
      old = this.mesh.geometry
    for (const [name, size] of Object.entries(features)) {
      const a = new Float32Array(n * size)
      if (this.capacity) a.set(old.attributes[name].array.subarray(0, this.count * size))
      g.setAttribute(name, new T.BufferAttribute(a, size).setUsage(T.DynamicDrawUsage))
      this[name] = a
    }
    const idx = new Uint32Array(9 * n)
    const pick = new Int32Array(3 * n)
    if (this.capacity) {
      idx.set(this.index.subarray(0, this.used))
      pick.set(this.lookup.subarray(0, this.used / 3))
    }
    this.index = idx
    this.lookup = pick
    g.setIndex(new T.BufferAttribute(idx, 1).setUsage(T.DynamicDrawUsage))
    g.boundingBox = new T.Box3()
    g.boundingSphere = new T.Sphere()
    this.capacity = n
    this.mesh.geometry = g
    old.dispose()
  }
  vertex(x, y, z, nx, ny, nz, u, v, w, water, ice, damage, value, kind, seed, loss, ao, pick) {
    if (this.count >= this.capacity) this.grow()
    const i = this.count * 3,
      j = this.count * 4
    this.x0 = Math.min(this.x0, x)
    this.x1 = Math.max(this.x1, x)
    this.y0 = Math.min(this.y0, y)
    this.y1 = Math.max(this.y1, y)
    this.z0 = Math.min(this.z0, z)
    this.z1 = Math.max(this.z1, z)
    this.position[i] = x
    this.position[i + 1] = y
    this.position[i + 2] = z
    this.normal[i] = nx
    this.normal[i + 1] = ny
    this.normal[i + 2] = nz
    this.site[i] = u
    this.site[i + 1] = v
    this.site[i + 2] = w
    this.state[j] = water
    this.state[j + 1] = ice
    this.state[j + 2] = damage
    this.state[j + 3] = value
    this.finish[j] = kind
    this.finish[j + 1] = seed
    this.finish[j + 2] = loss
    this.finish[j + 3] = ao
    this.pick = pick
    this.count++
  }
  quad(a, b, c, d, forward, id = this.pick) {
    if (this.used + 6 > this.index.length) this.grow()
    const n = this.used
    this.index[n] = a
    this.index[n + 1] = forward ? b : d
    this.index[n + 2] = c
    this.index[n + 3] = a
    this.index[n + 4] = c
    this.index[n + 5] = forward ? d : b
    this.lookup[n / 3] = this.lookup[n / 3 + 1] = id
    this.used += 6
  }
  // The cut edge of a plate has a normal of its own. Reusing the two
  // opposite face normals here would interpolate straight through zero.
  edge(a, b, c, d, forward, id) {
    if (this.count + 4 > this.capacity) this.grow()
    const p = this.position,
      first = this.count
    const ux = p[b * 3] - p[a * 3],
      uy = p[b * 3 + 1] - p[a * 3 + 1],
      uz = p[b * 3 + 2] - p[a * 3 + 2]
    const vx = p[d * 3] - p[a * 3],
      vy = p[d * 3 + 1] - p[a * 3 + 1],
      vz = p[d * 3 + 2] - p[a * 3 + 2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    const inv = (forward ? 1 : -1) / Math.sqrt(nx * nx + ny * ny + nz * nz + 1e-14)
    for (let i = 0; i < 4; i++) {
      const source = i === 0 ? a : i === 1 ? b : i === 2 ? c : d
      const j = 3 * source,
        k = 4 * source
      this.vertex(
        p[j],
        p[j + 1],
        p[j + 2],
        nx * inv,
        ny * inv,
        nz * inv,
        this.site[j],
        this.site[j + 1],
        this.site[j + 2],
        this.state[k],
        this.state[k + 1],
        this.state[k + 2],
        this.state[k + 3],
        this.finish[k],
        this.finish[k + 1],
        this.finish[k + 2],
        this.finish[4 * a + 3],
        id,
      )
    }
    this.quad(first, first + 1, first + 2, first + 3, forward, id)
  }
  commit() {
    const g = this.mesh.geometry
    g.userData.vertexCount = this.count
    g.setDrawRange(0, this.used)
    this.mesh.visible = this.used > 0
    if (!this.used) return
    g.boundingBox.min.set(this.x0, this.y0, this.z0)
    g.boundingBox.max.set(this.x1, this.y1, this.z1)
    g.boundingBox.getBoundingSphere(g.boundingSphere)
    for (const a of [...Object.values(g.attributes), g.index]) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, a === g.index ? this.used : this.count * a.itemSize)
      a.needsUpdate = true
    }
  }
  probe(hit) {
    if (hit?.object !== this.mesh || hit.faceIndex == null || !hit.face) return null
    // The sediment bed is substrate, not the first plaster panel.
    if (this.mesh.geometry.attributes.finish.getX(hit.face.a) >= 3) return null
    // Part IDs use the full unsigned high word (including 32768..65534).
    // Only the plaster surface stores a signed, negative patch code.
    const raw = this.lookup[hit.faceIndex]
    const code = this.finish[hit.face.a * 4] === 2 ? raw : raw >>> 0
    const { a, b, c } = hit.face
    let weights = hit.barycoord
    if (!weights) {
      const p = this.mesh.geometry.attributes.position
      weights = T.Triangle.getBarycoord(
        this.mesh.worldToLocal(hit.point.clone()),
        new T.Vector3().fromBufferAttribute(p, a),
        new T.Vector3().fromBufferAttribute(p, b),
        new T.Vector3().fromBufferAttribute(p, c),
        new T.Vector3(),
      )
    }
    if (!weights) return null
    const v = this.mesh.geometry.attributes.site
    const point = new T.Vector3().fromBufferAttribute(v, a).multiplyScalar(weights.x)
    point.addScaledVector(new T.Vector3().fromBufferAttribute(v, b), weights.y)
    point.addScaledVector(new T.Vector3().fromBufferAttribute(v, c), weights.z)
    if (code < 0) return { patch: (-code - 1) % 8192, face: panels[(-code - 1) >> 13], point }
    const index = code % 65536,
      part = Math.floor(code / 65536)
    const e = this.masonry.elements[index]
    if (!e?.erosion) return { index, part, point }
    const { nx, ny, nz, solid } = e.erosion
    const body = this.masonry.bodies?.find((b) => b.index === index && (b.part ?? 0) === part)
    const subset = body?.cells
    let distance = Infinity,
      cell
    // A vertex on an irregular break may be closest to a removed cell or
    // the opposite piece. Probe only the piece the ray actually reached.
    for (let i = 0; i < (subset?.length ?? solid.length); i++) {
      const j = subset ? subset[i] : i
      if (solid[j] < 0.02) continue
      const x = e.x + (((j % nx) + 0.5) / nx - 0.5) * e.sx
      const y = e.y + (((((j / nx) | 0) % ny) + 0.5) / ny - 0.5) * e.sy
      const z = e.z + ((((j / (nx * ny)) | 0) + 0.5) / nz - 0.5) * e.sz
      const d = (x - point.x) ** 2 + (y - point.y) ** 2 + (z - point.z) ** 2
      if (d < distance) {
        cell = j
        distance = d
      }
    }
    return { index, part, point, cell }
  }
}

export function createMasonryView(scene, scales) {
  const group = new T.Group(),
    finish = masonryFinish(scales),
    out = new Batch(finish.material)
  const cache = [],
    erosion = []
  const reference = new T.Box3Helper(new T.Box3(), 0xffeea6)
  reference.visible = false
  reference.material.transparent = true
  reference.material.opacity = 0.85
  reference.material.depthTest = false
  reference.renderOrder = 10
  reference.raycast = () => {}
  scene.add(reference)
  group.add(out.mesh)
  scene.add(group)
  function update(frame, view) {
    const m = frame.masonry,
      wall = frame.material === 'wall'
    out.masonry = m
    const seed = frame.fractures?.seed ?? frame.seed ?? m.seed ?? 307197
    const t = m.coat?.thickness ?? 0
    const limit = [Infinity, Infinity, Infinity]
    if (view.cut === 'x') limit[0] = (view.depth - 0.5) * (m.width + (wall ? 0 : 2 * t))
    if (view.cut === 'y') limit[1] = view.depth * (m.height + (wall ? 0 : t))
    if (view.cut === 'z')
      limit[2] = (view.depth - 0.5) * (m.depth + (wall ? t : 2 * t)) + (wall ? 0.5 * t : 0)
    const poses = positionBlocks(m, seed)
    const worldCut = wall && Boolean(m.ground?.sediment) && view.cut !== 'none'
    out.reset()
    if (view.cut === 'none' || view.depth > 0) {
      const joints = wall && poses.some((p) => !p.brick && p.e.loss < 0.998)
      const support = joints && view.cut !== 'none' ? contactBuffer() : null
      for (const pose of poses)
        if (pose.brick) {
          if (wall && pose.e.erosion) {
            if (poses[pose.i] === pose) drawEroded(out, erosion, pose, limit, view, support, joints, worldCut)
            continue
          }
          if (support && !pose.split) drawBlock(support, pose, support.limit, true, view)
          drawBlock(out, pose, limit, wall, view)
        }
      if (joints) drawMortar(out, poses, m, limit, view)
      for (let f = 0; f < panels.length; f++) {
        const coat = m.coats?.[panels[f]] ?? (f === 0 ? m.coat : null)
        if (coat) drawCoat(out, cache, m, f, coat, limit, wall, view, seed)
      }
      rubble(out, poses, m, wall, view, seed, frame, limit)
    }
    out.commit()
    finish.update(frame, view)
    group.name = wall ? 'Кирпичная кладка' : 'Кирпич со штукатуркой'
    const unit = wall ? 0.24 : 1
    reference.visible = view.mode === 'dilation' && frame.stats.loss < 1
    reference.box.min
      .set(-m.width * 0.5 - (wall ? 0 : t), 0, -m.depth * 0.5 - (wall ? 0 : t))
      .multiplyScalar(unit)
    reference.box.max
      .set(m.width * 0.5 + (wall ? 0 : t), m.height + (wall ? 0 : t), m.depth * 0.5 + t)
      .multiplyScalar(unit)
    group.scale.setScalar(
      unit * (1 + ((frame.stats.deltaLength ?? 0) / m.width) * (reference.visible ? 500 : 1)),
    )
    group.updateMatrixWorld(true)
    frame.shards = out.mesh.visible ? [out.mesh] : []
  }
  function dispose() {
    group.removeFromParent()
    reference.removeFromParent()
    reference.dispose()
    out.mesh.geometry.dispose()
    finish.dispose()
  }
  return { group, update, setWeather: finish.setWeather, probe: (hit) => out.probe(hit), dispose }
}
