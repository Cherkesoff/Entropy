import * as T from 'three'
import { hash, sat } from './masonryBlocks.js'
import { panels, plasterPanel, plasterPoint } from './plasterBodies.js'

export { panels }
const position = [0, 0, 0]
const identity = new T.Matrix4()

// A plate pose is the solved position of its centre, not a translation of
// the panel plane. Keep the material coordinates intact for probes and cuts.
function transform(pose, center, outward, dynamic) {
  const q = new T.Quaternion().fromArray(pose.q).normalize()
  const scale = dynamic ? (pose.scale ?? 1) : 1
  const tr = new T.Matrix4().makeRotationFromQuaternion(q)
  const origin = new T.Vector3().fromArray(center).applyQuaternion(q).multiplyScalar(scale)
  tr.scale(new T.Vector3(scale, scale, scale))
  tr.setPosition(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z)
  return {
    matrix: tr.elements,
    normal: outward.clone().applyQuaternion(q),
    impact: sat(pose.impact ?? 0),
    dynamic,
  }
}

function plates(m, panel, coat, ownership) {
  const [, , c, sign] = panel.axes
  const outward = new T.Vector3().setComponent(c, sign)
  const pieces = [{ matrix: identity.elements, normal: outward, impact: 0, dynamic: false }]
  ownership.fill(0)
  const active = new Map(),
    anchors = new Map()
  for (const pose of m.plates ?? []) if (pose) active.set(pose.id, pose)
  // During a displacement of the backing, a still bonded patch follows
  // its supporting unit. Once released, only the rigid plate pose controls it.
  for (const pose of m.bodies ?? []) {
    if (!pose) continue
    const base = m.elements[pose.index]
    if (!base || !(base.fall > 0) || (pose.part ?? 0) > 0) continue
    const shift = pose.offset ?? [0, 0, 0]
    const center = [base.x + shift[0], base.y + shift[1], base.z + shift[2]]
    anchors.set(pose.index, pieces.length)
    pieces.push(transform(pose, center, outward, false))
  }
  for (const body of panel.bodies) {
    const pose = active.get(body.id)
    let id = anchors.get(coat.baseId?.[body.cells[0]]) ?? 0
    if (pose) {
      id = pieces.length
      pieces.push(transform(pose, body.center, outward, true))
    }
    for (const i of body.cells) ownership[i] = id
  }
  return pieces
}

export function drawCoat(out, cache, m, face, coat, limit, wall, view) {
  const panel = plasterPanel(m, face, coat)
  const [a, b, c, sign] = panel.axes
  const t = coat.thickness
  const add = wall ? 0 : t
  if (
    limit[a] <= -panel.size[a] / 2 - add ||
    limit[b] <= (b === 1 ? 0 : -panel.size[b] / 2 - add) ||
    limit[c] <= panel.base + (sign < 0 ? -t : 0)
  )
    return

  const { nu, nv, pitch, u, v, rough, patch, sample } = panel.grid
  let g = cache[face]
  if (!g || g.grid !== panel.grid) {
    g = cache[face] = {
      grid: panel.grid,
      cells: new Int32Array(nu * nv),
      indices: new Int32Array(u.length),
      tags: new Int32Array(u.length),
      ownership: new Int32Array(coat.nx * coat.ny),
    }
  }
  const { cells, tags, indices, ownership } = g
  const pieces = plates(m, panel, coat, ownership)
  const front = face === 0 || face === 2
  const diagnostic = coat[view.mode]
  const tone = hash(m.seed + 3277)
  const lime = m.plaster === 'lime'
  tags.fill(-1)
  const planeCut = Number.isFinite(limit[a]) || Number.isFinite(limit[b])
  for (let k = 0; k < patch.length; k++) {
    const id = patch[k]
    cells[k] = coat.loss[id] < 0.998 ? ownership[id] : -1
    if (cells[k] === -1 || !planeCut) continue
    const p = k + Math.floor(k / nu)
    const x = Math.min(u[p], u[p + pitch]) - 0.5
    const y = Math.min(v[p], v[p + 1]) - (b === 1 ? 0 : 0.5)
    if (
      x * (panel.size[a] + (x < 0 ? 2 * add : 0)) >= limit[a] ||
      y * (panel.size[b] + (y < 0 ? 2 * add : 0)) >= limit[b]
    )
      cells[k] = -1
  }
  function corner(p, id, nearest) {
    if (tags[p] === id) return indices[p]
    // A vertex on an exposed edge must sample the side to which it belongs.
    const k = ownership[sample[p]] === id && coat.loss[sample[p]] < 0.998 ? sample[p] : nearest
    const piece = pieces[id],
      tr = piece.matrix,
      dir = piece.normal
    const head = out.count
    indices[p] = head
    tags[p] = id
    const weak = 1 - coat.adhesion[k]
    const relief = (0.47 * rough[p] + 0.22 * rough[Math.max(0, p - 1)]) * (1 + 1.38 * weak)
    const rim = !wall && (u[p] === 0 || u[p] === 1 || v[p] === 1 || (b !== 1 && v[p] === 0))
    // Loose plates are scaled exactly once, by their physical transform.
    // Attached render recedes in the normal direction, preserving mitres.
    const thick = rim
      ? t
      : piece.dynamic
        ? t + Math.min(0, relief)
        : Math.max(0.35, t * (1 - 0.94 * coat.loss[k]) + relief)
    const drop = id === 0 ? (m.elements?.[coat.baseId?.[k] ?? 0]?.drop ?? 0) : 0
    const damage = Math.max(coat.damage[k], piece.impact)
    for (let i = 0; i < 2; i++) {
      plasterPoint(position, panel, u[p], v[p], i ? 0 : thick)
      const x = Math.min(limit[0], position[0])
      const y = Math.min(limit[1], position[1])
      const z = Math.min(limit[2], position[2])
      const orient = i ? -1 : 1
      const worldY = tr[1] * x + tr[5] * y + tr[9] * z + tr[13]
      out.vertex(
        tr[0] * x + tr[4] * y + tr[8] * z + tr[12],
        id === 0 ? Math.max(0, worldY - drop) : worldY,
        tr[2] * x + tr[6] * y + tr[10] * z + tr[14],
        dir.x * orient,
        dir.y * orient,
        dir.z * orient,
        x,
        y,
        z,
        coat.water[k],
        coat.ice[k],
        damage,
        diagnostic?.[k] ?? 0,
        2,
        tone,
        weak,
        (i ? 0.75 : 1) * (lime ? 1 : 0.82),
        -1 - face,
      )
    }
    return head
  }
  for (let k = 0; k < cells.length; k++) {
    const id = cells[k]
    if (id === -1) continue
    const j = (k / nu) | 0,
      i = k % nu,
      p = k + j
    const A = corner(p, id, patch[k]),
      B = corner(p + 1, id, patch[k]),
      C = corner(p + pitch + 1, id, patch[k]),
      D = corner(p + pitch, id, patch[k])
    const pick = -(1 + face * 8192 + patch[k])
    out.quad(A, B, C, D, front, pick)
    out.quad(D + 1, C + 1, B + 1, A + 1, front, pick)
    if (!i || cells[k - 1] !== id) out.edge(A, D, D + 1, A + 1, front, pick)
    if (i === nu - 1 || cells[k + 1] !== id) out.edge(C, B, B + 1, C + 1, front, pick)
    if (!j || cells[k - nu] !== id) out.edge(B, A, A + 1, B + 1, front, pick)
    if (j === nv - 1 || cells[k + nu] !== id) out.edge(D, C, C + 1, D + 1, front, pick)
  }
}
