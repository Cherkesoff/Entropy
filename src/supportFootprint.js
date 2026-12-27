// The last solver step gives normal impulses. The vertical component
// divided by the step length is a reaction in newtons. A patch can have
// multiple points and a compound body can contribute several patches.
const cross = ([x, z], [a, b], [u, v]) => (a - x) * (v - z) - (b - z) * (u - x)
function chain(points) {
  const out = []
  for (const p of points) {
    while (out.length >= 2 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop()
    out.push(p)
  }
  return out
}
function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const distinct = sorted.filter((p, i) => !i || p[0] !== sorted[i - 1][0] || p[1] !== sorted[i - 1][1])
  if (distinct.length <= 2) return distinct
  return [...chain(distinct).slice(0, -1), ...chain(distinct.reverse()).slice(0, -1)]
}
// Signed clearance of the mass projection to the convex support polygon,
// in mm. A line or a point cannot have a positive stability margin.
export function supportMargin(points, center) {
  const poly = hull(points)
  if (!poly.length) return null
  let inside = poly.length >= 3,
    dist = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length]
    if (cross(a, b, center) < 0) inside = false
    const x = b[0] - a[0],
      z = b[1] - a[1],
      u = center[0] - a[0],
      v = center[1] - a[1]
    const s = Math.max(0, Math.min(1, (x * u + z * v) / (x * x + z * z || 1)))
    dist = Math.min(dist, Math.hypot(u - x * s, v - z * s))
  }
  return inside || dist === 0 ? dist : -dist
}
export function supportFootprint(patches, center, years) {
  const groups = new Map()
  for (const { key, force, points } of patches) {
    if (!(force > 0) || !points.length) continue
    const group = groups.get(key) ?? { key, force: 0, points: [] }
    group.force += force
    group.points.push(...points)
    groups.set(key, group)
  }
  if (!groups.size) return null
  const entries = [...groups.values()].sort((a, b) => b.force - a.force)
  const total = entries.reduce((s, e) => s + e.force, 0)
  const margin = supportMargin(
    entries.flatMap((e) => e.points),
    center,
  )
  const reactions = entries.map((e) => {
    const remaining = entries.filter((a) => a !== e).flatMap((a) => a.points)
    const held = supportMargin(remaining, center)
    return {
      key: e.key,
      force: e.force,
      share: e.force / total,
      // A single remaining line of contact is at best neutral. A
      // multi-contact estimate can prove a loss of balance only if the
      // centre was inside the original polygon before removal.
      essential: held === null || (margin > 0 && held < 0),
      points: e.points,
    }
  })
  return { years, center, margin, total, reactions, polygon: hull(entries.flatMap((e) => e.points)) }
}

// The height reference used for slow settlement is separate from the
// contact set. Loss of either end of a bridge can unbalance the brick.
export function carries(base, key) {
  if (!base) return false
  if (!base.footprint) return base.key === key
  // A geometric height reference with zero recorded load must not
  // wake a body when a neighbouring contact is still carrying it.
  return base.footprint.reactions.some((r) => r.key === key && (r.essential || r.key === base.key))
}
export function supportName(key) {
  return key == null
    ? 'грунт'
    : key < 0
      ? 'штукатурка ' + (-key - 1)
      : Math.floor(key / 65536) + '.' + (key % 65536)
}
