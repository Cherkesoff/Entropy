import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { hash, sat } from './masonryBlocks.js'
import { shapeOf } from './erosionShape.js'

const origin = [0, 0, 0]

// Single source of initial body coordinates for the solver and renderer.
// The original material origin is stationary, but the centre of mass moves
// as surface cells retreat. The solver receives the latter in world space.
export function brickPose(e, index, seed, wall) {
  const key = (Math.imul(index + 1, 72673) ^ seed) >>> 0
  const factor = Math.cbrt(1 - sat(e.loss))
  // Uneven crushing of the bed affects both the visible brick and the
  // collision hull. The tilt must already exist before the bond releases.
  const lean = wall ? (e.tilt || 0) * 0.5 : 0
  const pose = new Quaternion().setFromEuler(new Euler(lean * 2, 0, wall ? e.tiltZ || 0 : 0))
  const shape = wall && e.erosion ? shapeOf(e) : null
  const offset = shape?.offset ?? origin
  const moved = new Vector3().fromArray(offset).applyQuaternion(pose)
  return {
    x: e.x + (wall ? (hash(key + 18) - 0.5) * 1.45 : 0) + moved.x,
    y: e.y - (e.drop || 0) + moved.y,
    z: e.z + (wall ? (hash(key + 21) - 0.5) * 3.9 : 0) + moved.z,
    q: pose.toArray(),
    offset,
    size: shape?.size ?? [e.sx * factor, e.sy * factor, e.sz * factor],
  }
}

function pose(e, i, seed, wall, moving) {
  const brick = e.kind === 'brick'
  const value = moving ?? brickPose(e, i, seed, wall && brick)
  const { x, y, z, size } = value
  const rot = new Quaternion().fromArray(value.q).normalize()
  const m = new Matrix4().makeRotationFromQuaternion(rot).setPosition(x, y, z)
  const offset = value.offset ?? origin
  const part = value.part ?? 0
  return {
    e,
    i,
    key: (Math.imul(i + 1, 72673) ^ seed) >>> 0,
    brick,
    vertical: e.vertical,
    x,
    y,
    z,
    m,
    rot,
    size,
    offset,
    cells: value.cells ?? null,
    part,
    split: Boolean(value.split && part),
    impact: sat(value.impact ?? 0),
    contact: value.contact ?? null,
    sinceImpact: value.sinceImpact ?? Infinity,
    // Preserve the impact in local material coordinates as the piece rotates.
    hit: value.localContact ?? null,
  }
}

export function positionBlocks(m, seed = m.seed) {
  const wall = m.width > 400
  const result = new Array(m.elements.length)
  // The representative of each original element retains its index. Additional
  // fragments follow it in the tail; no initial copy of a split brick remains.
  for (const body of m.bodies ?? []) {
    const i = body.index
    const e = m.elements[i]
    if (e?.kind !== 'brick') continue
    const next = pose(e, i, seed, wall, body)
    if (!result[i]) result[i] = next
    else if (result[i].part > next.part) {
      result.push(result[i])
      result[i] = next
    } else result.push(next)
  }
  for (let i = 0; i < m.elements.length; i++) {
    if (result[i]) continue
    const e = m.elements[i]
    // Keep an intact bond at its pre-impact position until its release.
    // Rebuilding its support while the lower body is already in flight
    // used to move the upper brick through the recorded trajectory.
    const b = (result[i] = pose(e, i, seed, wall, m.anchors?.[i]))
    if (e.erosion && (m.released?.[i] ?? (m.bodies && e.fall > 0))) b.missing = true
  }
  for (let i = m.elements.length; i < result.length; i++) {
    const body = result[i],
      leading = result[body.i]
    if (body.e.erosion) (leading.pieces ??= [leading]).push(body)
  }
  return result
}
