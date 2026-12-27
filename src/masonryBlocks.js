export function hash(n) {
  let a = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b)
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296
}
export const sat = (v) => Math.min(1, Math.max(0, v))
export const smooth = (v) => sat(v) ** 2 * (3 - 2 * sat(v))
// Faces are subdivided in material coordinates. Adjacent faces share offsets
// at identical positions. Do not weather a viewing cut or advance it in time.
const half = [0, 0, 0],
  center = [0, 0, 0],
  q = [0, 0, 0],
  c = [0, 0, 0],
  n = [0, 0, 0],
  node = [0, 0, 0]
const steps = [0, 0, 0]
const original = [0, 0, 0]
const dimensions = [0, 0, 0]
const cornerReach = new Float64Array(8)

// One rough interface in *original* material coordinates. Both sides sample
// the same profile at the same lattice knots, even after either piece turns.
// The solver owns the split position and the unequal lengths. This small
// relief describes aggregate-scale detail absent from its contact boxes.
function grain(key, y, z) {
  const j = Math.floor(y),
    k = Math.floor(z)
  const base = key + Math.imul(j, 6287) + Math.imul(k, 125899)
  const fy = y - j,
    fz = z - k
  const lo = hash(base) * (1 - fy) + hash(base + 6287) * fy
  const hi = hash(base + 125899) * (1 - fy) + hash(base + 132186) * fy
  return lo + (hi - lo) * fz - 0.5
}
function surface(key, y, z) {
  return (
    y * 0.13 * (hash(key + 877) - 0.5) +
    z * 0.093 * (hash(key + 633) - 0.5) +
    11 * grain(key + 733, y / 16, z / 19) +
    4.7 * grain(key + 877, y / 6, z / 6)
  )
}

function knot(i, count, r, h) {
  if (i === 0) return -h
  if (i === count) return h
  return ((2 * (i - 1)) / (count - 2) - 1) * (h - r)
}
export function drawBlock(out, body, limit, wall, view) {
  const { e, key, i } = body
  if (!body.brick || e.loss >= 0.998) return
  const transform = body.m.elements
  const loss = sat(e.loss),
    age = sat(e.damage),
    factor = Math.cbrt(1 - loss)
  const impact = body.impact
  const split = body.split
  const side = body.part === 1 ? 1 : -1
  const shrink = factor
  original[0] = e.x + body.offset[0]
  original[1] = e.y + body.offset[1]
  original[2] = e.z + body.offset[2]
  for (let a = 0; a < 3; a++) {
    dimensions[a] = body.size[a] / factor
    half[a] = body.size[a] * 0.5
    const clipped = Math.max(0, half[a] - (limit[a] - original[a]) * shrink)
    half[a] -= clipped * 0.5
    center[a] = -clipped * 0.5
    if (half[a] < 0.095) return
  }
  const minHalf = Math.min(...half)
  const wear = sat(age * age + 0.25 * impact)
  const bevel = Math.min(minHalf * 0.65, 3.4 + 11 * age * age)
  const grit = hash(key + 8)
  const tone = 0.07 + 0.87 * grit
  const width = wall ? 19 : 7.5
  for (let k = 0; k < 8; k++) {
    cornerReach[k] = Math.min(minHalf * 1.41, (6 + 62 * hash(key + k * 92489) ** 1.37) * wear)
  }
  for (let a = 0; a < 3; a++) {
    const spacing = split && a > 0 ? 9.5 : width
    steps[a] = Math.max(3, Math.ceil(dimensions[a] / spacing - 1e-6) + 2)
  }
  const aW = 1.03 + hash(key + 15) * 0.64
  const perspective = wall ? 1 : 0.86
  const edgeDepth = (1.18 + wear * 7.7) * perspective
  const clipAxis = limit[0] < Infinity ? 0 : limit[1] < Infinity ? 1 : limit[2] < Infinity ? 2 : -1
  const value = e[view.mode] ?? 0
  for (let axis = 0; axis < 3; axis++)
    for (let sign = -1; sign <= 1; sign += 2) {
      const u = (axis + 1) % 3,
        v = (axis + 2) % 3,
        nu = steps[u],
        nv = steps[v]
      const first = out.count
      // Reuse the uncut triangles of the two ends and the bedding faces
      // for mortar contacts, including tilt, corner losses and local chips.
      if (wall && clipAxis < 0 && axis < 2 && !split) {
        body.faces ??= []
        body.faces[2 * axis + (sign > 0 ? 1 : 0)] = { out, first, nu, nv, bevel }
      }
      const through = axis === clipAxis && sign > 0 && center[axis] < 0
      const fresh = split && axis === 0 && side === sign && !through
      q[axis] = sign * half[axis]
      node[axis] = sign < 0 ? 0 : steps[axis]
      for (let j = 0; j <= nv; j++) {
        node[v] = j
        q[v] = knot(j, nv, bevel, half[v])
        for (let k = 0; k <= nu; k++) {
          node[u] = k
          q[u] = knot(k, nu, bevel, half[u])
          for (let a = 0; a < 3; a++) {
            c[a] = Math.min(half[a] - bevel, Math.max(-half[a] + bevel, q[a]))
            n[a] = q[a] - c[a]
          }
          const inv = 1 / Math.sqrt(n[0] ** 2 + n[1] ** 2 + n[2] ** 2)
          n[0] *= inv
          n[1] *= inv
          n[2] *= inv
          const hits =
            Number(Math.abs(q[0]) >= half[0] - bevel - 1e-4) +
            Number(Math.abs(q[1]) >= half[1] - bevel - 1e-4) +
            Number(Math.abs(q[2]) >= half[2] - bevel - 1e-4)
          // Index the roughness by the persistent surface node, never by its
          // eroding position. Identical edge samples match on neighbouring faces.
          const id = (key + node[0] * 7121 + node[1] * 95149 + node[2] * 197) >>> 0
          const chip = hash(id)
          const edge = hits > 1
          const erosion =
            (chip - 0.32) * edgeDepth * (edge ? 1.85 : 0.7) +
            (edge ? Math.max(0, chip - 0.66) ** 2 * (18 + 66 * age) : 0)
          const radius = bevel - Math.min(0.88 * bevel, Math.max(-0.74, erosion))
          for (let a = 0; a < 3; a++) {
            c[a] += n[a] * radius + center[a]
          }
          const end = split && node[0] === (side > 0 ? steps[0] : 0) && (side < 0 || center[0] === 0)
          if (end) {
            const sy = q[1] + center[1],
              sz = q[2] + center[2]
            const y = sy / factor,
              z = sz / factor
            const d = surface(key, y, z)
            const rim = Math.abs(q[1]) === half[1] && Math.abs(q[2]) === half[2]
            // Do not round the new fracture as if it were an original
            // manufactured edge. Recess just the four exposed corners.
            c[0] = side * 0.5 * body.size[0] + factor * d
            c[1] = sy - (rim ? Math.sign(q[1]) * 0.27 * bevel : 0)
            c[2] = sz - (rim ? Math.sign(q[2]) * 0.27 * bevel : 0)
            if (fresh) {
              n[0] = side
              n[1] = side * (d - surface(key, y + 2, z)) * 0.5
              n[2] = side * (d - surface(key, y, z + 2)) * 0.5
            }
          } else {
            // Unequal corner spalls expose slanted, broken faces. Each of the
            // eight corners keeps its own erosion threshold throughout replay.
            const which = (q[0] > 0 ? 1 : 0) + (q[1] > 0 ? 2 : 0) + (q[2] > 0 ? 4 : 0)
            const reach = cornerReach[which]
            const d = half[0] + half[1] + half[2] - Math.abs(q[0]) - Math.abs(q[1]) - Math.abs(q[2])
            const cut = Math.max(0, reach - d) * (0.28 + 0.09 * chip)
            if (cut > 0)
              for (let a = 0; a < 3; a++) {
                const s = q[a] > 0 ? 1 : -1
                c[a] -= s * cut
                n[a] += s * Math.min(0.82, cut * 0.11)
              }
            if (impact > 0 && body.hit) {
              const dx = c[0] - body.hit[0],
                dy = c[1] - body.hit[1],
                dz = c[2] - body.hit[2]
              const radius = (14 + 31 * impact) * factor
              const strength = impact * smooth(1 - (dx * dx + dy * dy + dz * dz) / (radius * radius))
              if (strength > 0) {
                const bite = Math.min(minHalf * 0.44, (4.8 + chip * 13) * strength * factor)
                for (let a = 0; a < 3; a++) c[a] -= n[a] * bite
                n[0] -= (dx / radius) * strength
                n[1] -= (dy / radius) * strength
                n[2] -= (dz / radius) * strength
              }
            }
            if (split) {
              // Carry the interface displacement into the neighbouring strip
              // of the four side faces. A deep facet can otherwise pass its
              // first interior vertex and fold a narrow row of triangles.
              const distance = body.size[0] * 0.5 - side * (q[0] + center[0])
              const fade = 1 - distance / Math.min(body.size[0], 36 * factor)
              if (fade > 0)
                c[0] += factor * fade * surface(key, (q[1] + center[1]) / factor, (q[2] + center[2]) / factor)
            }
          }
          if (clipAxis >= 0)
            c[clipAxis] = Math.min(c[clipAxis], (limit[clipAxis] - original[clipAxis]) * shrink)
          const x = c[0],
            y = c[1],
            z = c[2]
          const nx = n[0],
            ny = n[1],
            nz = n[2]
          const grain = (hash(id + 333) - 0.5) * (0.061 + 0.43 * wear) * aW
          // Grain relief rotates with its parent material, not the camera.
          const gx = nx + grain,
            gy = ny + grain * 0.7,
            gz = nz - grain * 0.4
          const ao = edge ? 0.89 - 0.08 * age : 1
          // A thin stain can remain on the former bedding face. It belongs
          // to the brick, has no thickness and never casts a separate shadow.
          let trace = 0
          if (wall && axis === 1 && sign < 0 && !fresh && e.row > 0) {
            const at = x / shrink + original[0]
            for (const support of e.contacts ?? []) {
              if (at >= support.lo && at <= support.hi) {
                trace = 0.44 * (1 - smooth(support.retainedSpan ?? 1)) * (1 - smooth(loss / 0.47))
                break
              }
            }
          }
          out.vertex(
            transform[0] * x + transform[4] * y + transform[8] * z + transform[12],
            transform[1] * x + transform[5] * y + transform[9] * z + transform[13],
            transform[2] * x + transform[6] * y + transform[10] * z + transform[14],
            transform[0] * gx + transform[4] * gy + transform[8] * gz,
            transform[1] * gx + transform[5] * gy + transform[9] * gz,
            transform[2] * gx + transform[6] * gy + transform[10] * gz,
            x / shrink + original[0],
            y / shrink + original[1],
            z / shrink + original[2],
            e.water,
            e.ice,
            age,
            value,
            fresh ? -1 : trace,
            tone,
            loss,
            fresh ? 1 : ao * (through ? 1.1 : 1),
            i + 65536 * body.part,
          )
          if (j && k) {
            const d = first + j * (nu + 1) + k
            out.quad(d - nu - 2, d - nu - 1, d, d - 1, sign > 0)
          }
        }
      }
    }
}
