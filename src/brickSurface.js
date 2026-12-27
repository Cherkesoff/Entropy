import * as THREE from 'three'

// Signed field in millimetres. Corner samples in the numerical model are
// cell-centred at 5 mm. An extra half-step resolves the skin and section rim.
// Preserve deformation in object space so replay never depends on frame count.
const step = 2.5,
  X = 103,
  Y = 29,
  Z = 51,
  XY = X * Y,
  N = XY * Z
const DX = 50,
  DXY = 650
const corner = [0, 1, X, X + 1, XY, XY + 1, XY + X, XY + X + 1]
const stride = [1, X, XY]
const masks = Array.from({ length: 256 }, (_, mask) => {
  const edges = []
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 3; j++) {
      const bit = 1 << j
      if ((i & bit) === 0 && ((mask >> i) ^ (mask >> (i | bit))) & 1) edges.push(i, j)
    }
  return edges
})

const fract = (x) => x - Math.floor(x)
const mix = (a, b, t) => a + (b - a) * t
const clamp = (t) => Math.max(0, Math.min(1, t))
function hash(n) {
  let a = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b)
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296
}

function grit(x, y, z) {
  const n = Math.floor(x) + 251 * Math.floor(y) + 9767 * Math.floor(z)
  const a = fract(x),
    b = fract(y),
    c = fract(z)
  return (
    mix(
      mix(mix(hash(n), hash(n + 1), a), mix(hash(n + 251), hash(n + 252), a), b),
      mix(mix(hash(n + 9767), hash(n + 9768), a), mix(hash(n + 10018), hash(n + 10019), a), b),
      c,
    ) - 0.5
  )
}

// Piecewise-linear interpolation between model-cell centres, with constant
// extrapolation across the outer 2.5 mm of the sample.
function tri(a, i, x, y, z) {
  return mix(
    mix(mix(a[i], a[i + 1], x), mix(a[i + DX], a[i + DX + 1], x), y),
    mix(mix(a[i + DXY], a[i + DXY + 1], x), mix(a[i + 700], a[i + 701], x), y),
    z,
  )
}

function lattice(n, offset, limit) {
  const pos = new Float32Array(n),
    index = new Int16Array(n),
    frac = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const u = Math.min(limit - 1, Math.max(0, (i - 2.5) * 0.5))
    pos[i] = (i - 1.5) * step + offset
    index[i] = Math.min(limit - 2, u | 0)
    frac[i] = u - index[i]
  }
  return { pos, index, frac }
}
const ax = lattice(X, -125, 50),
  ay = lattice(Y, 0, 13),
  az = lattice(Z, -60, 24)

// Each corrosion front is sampled on its own 5 mm face lattice. Upsample
// tangentially only. The signed distance along the normal stays continuous,
// including the first 2.5 mm between the skin and the outer cell centres.
function depthPlane(field, u, v, width, dst) {
  for (let j = 0, p = 0; j < v.pos.length; j++) {
    const row = v.index[j] * width
    for (let i = 0; i < u.pos.length; i++) {
      const n = row + u.index[i]
      dst[p++] = mix(
        mix(field[n], field[n + 1], u.frac[i]),
        mix(field[n + width], field[n + width + 1], u.frac[i]),
        v.frac[j],
      )
    }
  }
}
const frontBuffers = [Y * Z, Y * Z, X * Z, X * Z, XY, XY].map((n) => new Float32Array(n))
function steelDensity(out, depths, view) {
  const [left, right, bottom, top, back, front] = frontBuffers
  for (let i = 0; i < 2; i++) {
    depthPlane(depths[i], ay, az, 13, frontBuffers[i])
    depthPlane(depths[i + 2], ax, az, 50, frontBuffers[i + 2])
    depthPlane(depths[i + 4], ax, ay, 50, frontBuffers[i + 4])
  }
  const cx = view.cut === 'x' ? view.depth * 250 - 125 : 125
  const cy = view.cut === 'y' ? view.depth * 65 : 65
  const cz = view.cut === 'z' ? view.depth * 120 - 60 : 60
  for (let k = 0, p = 0; k < Z; k++) {
    const z = az.pos[k]
    for (let j = 0; j < Y; j++) {
      const y = ay.pos[j],
        a = k * Y + j
      const x0 = left[a] - 125,
        x1 = Math.min(cx, 125 - right[a])
      const clip = Math.max(y - cy, z - cz)
      for (let i = 0; i < X; i++, p++) {
        const x = ax.pos[i],
          b = k * X + i,
          c = j * X + i
        out[p] = Math.max(
          clip,
          x0 - x,
          x - x1,
          bottom[b] - y,
          y + top[b] - 65,
          back[c] - z - 60,
          z + front[c] - 60,
        )
      }
    }
  }
}

// Bounded cache of specimen-specific surface roughness shared by clones.
// No pre-authored planes or latent cracks: those come from solver bonds.
const specimens = new Map()
function makeMaterial(seed, wood, concrete) {
  const key = concrete ? 'concrete-' + seed : wood ? 'birch-' + seed : seed
  if (specimens.has(key)) return specimens.get(key)
  const skin = new Float32Array(N)
  const warp = new Float32Array(N)
  const sx = hash(seed + 83) * 377,
    sy = hash(seed + 94) * 331,
    sz = hash(seed + 98) * 373
  let p = 0
  for (let k = 0; k < Z; k++)
    for (let j = 0; j < Y; j++)
      for (let i = 0; i < X; i++, p++) {
        const x = ax.pos[i],
          y = ay.pos[j],
          z = az.pos[k]
        const nx = Math.abs(x) - 125,
          ny = Math.abs(y - 32.5) - 32.5,
          nz = Math.abs(z) - 60
        const d = Math.max(nx, ny, nz)
        const fleck = hash(p + 291 + Math.imul(seed, 16777619)) - 0.5
        if (concrete) {
          const paste = grit(0.075 * x + sx, 0.104 * y + sy, 0.08 * z + sz)
          const cavities = grit(0.22 * x + sz, 0.28 * y + sx, 0.19 * z + sy)
          const bevel = 1.65 + 0.65 * paste
          skin[p] =
            Math.min(d, -bevel) +
            Math.hypot(Math.max(nx + bevel, 0), Math.max(ny + bevel, 0), Math.max(nz + bevel, 0)) +
            0.32 * paste +
            0.12 * fleck +
            Math.max(0, cavities - 0.28) * 3.2
          warp[p] = 1.7 * fleck + 3.1 * cavities + 2.6 * paste
          continue
        }
        if (wood) {
          const fibre = grit(0.021 * x + sx, 0.33 * y + sy, 0.26 * z + sz)
          const ring = grit(0.009 * x + sy, 0.093 * y + sz, 0.079 * z + sx)
          // A clean cut block, with slight saw marks at its two end faces.
          const r = 1.35
          skin[p] =
            Math.min(d, -r) +
            Math.hypot(Math.max(nx + r, 0), Math.max(ny + r, 0), Math.max(nz + r, 0)) +
            0.17 * fibre +
            0.16 * ring +
            (nx > -3 ? 0.22 : 0.06) * fleck
          warp[p] = 4.6 * fibre + 2.9 * ring + 0.4 * fleck
          continue
        }
        const crumb = grit(0.148 * x + sx, 0.166 * y + sy, 0.16 * z + sz)
        const vein = grit(0.042 * x + sy, 0.045 * y + sz, 0.041 * z + sx)
        const margin = clamp(1 + (nx + ny + nz - d - Math.min(nx, ny, nz)) / 9)
        const bevel = 3.35 + vein * 2
        const block =
          Math.sqrt(
            Math.max(nx + bevel, 0) ** 2 + Math.max(ny + bevel, 0) ** 2 + Math.max(nz + bevel, 0) ** 2,
          ) - bevel
        // A broad flat expanse, sand-sized roughness, chipped edges.
        skin[p] =
          Math.min(d, -bevel) +
          block +
          bevel +
          (fleck * 0.49 + crumb * 0.86 + vein * 1.14) * (0.53 + margin * 1.25) +
          margin * margin * Math.max(0, crumb + fleck * 0.64 - 0.23) * 7.5
        warp[p] = fleck * 1.5 + crumb * 2.6 + vein * 3.5
      }
  const material = { skin, warp }
  if (specimens.size >= 4) specimens.delete(specimens.keys().next().value)
  specimens.set(key, material)
  return material
}
function density(out, frame, view, material) {
  const { skin, warp } = material,
    { damage, loss } = frame.fields
  const cutX = view.cut === 'x' ? view.depth * 250 - 125 : 1e4
  const cutY = view.cut === 'y' ? view.depth * 65 : 1e4
  const cutZ = view.cut === 'z' ? view.depth * 120 - 60 : 1e4
  const fragmentBias = 5 * clamp((0.99 - frame.stats.loss) * 15)
  let p = 0
  for (let k = 0; k < Z; k++) {
    const z = az.frac[k],
      zc = az.pos[k] - cutZ
    for (let j = 0; j < Y; j++) {
      const offset = ay.index[j] * DX + az.index[k] * DXY
      const yz = Math.max(zc, ay.pos[j] - cutY),
        y = ay.frac[j]
      for (let i = 0; i < X; i++, p++) {
        const s = Math.max(ax.pos[i] - cutX, yz)
        if (s >= step || skin[p] >= step) {
          out[p] = Math.max(s, skin[p])
          continue
        }
        const idx = ax.index[i] + offset,
          x = ax.frac[i]
        const d = tri(damage, idx, x, y, z)
        const lossOffset = tri(loss, idx, x, y, z) - 0.5
        // Only bulk weathering removes material. Separation conserves the interior.
        let rough = warp[p] * d
        if (frame.fields.aggregate)
          rough +=
            d * (2.5 * tri(frame.fields.itz, idx, x, y, z) - 1.6 * tri(frame.fields.aggregate, idx, x, y, z))
        const skinOffset = skin[p] + Math.max(-0.71, rough * 0.78 + d * d * 2)
        const ghost = i === 0 || j === 0 || k === 0 || i === X - 1 || j === Y - 1 || k === Z - 1
        let body = lossOffset * 10 + rough * 0.59
        // A trilinear estimate can average the last isolated survivor away.
        // Preserve a small core there, fading in as the sample disintegrates.
        if (fragmentBias < 5 && !((i | j | k) & 1) && i >= 2 && j >= 2 && k >= 2) {
          const nearest = i / 2 - 1 + (j / 2 - 1) * DX + (k / 2 - 1) * DXY
          if (!ghost && loss[nearest] < 0.5) body = Math.min(body, fragmentBias + 4 * (loss[nearest] - 0.5))
        }
        out[p] = ghost ? Math.max(1, s) : Math.max(s, skinOffset, body)
      }
    }
  }
}

export function geometry(vertexCount, indexCount) {
  const g = new THREE.BufferGeometry()
  // Reserve modest slack for a season of small chips, not the whole volume.
  const chunk = vertexCount < 512 ? 64 : vertexCount < 4096 ? 256 : 512
  const nv = Math.ceil(vertexCount / chunk) * chunk
  const ni = Math.ceil(indexCount / (chunk * 6)) * (chunk * 6)
  for (const [name, size] of [
    ['position', 3],
    ['normal', 3],
    ['clay', 4],
    ['fault', 3],
    ['tear', 1],
    ['crack', 1],
  ]) {
    g.setAttribute(
      name,
      new THREE.BufferAttribute(new Float32Array(nv * size), size).setUsage(THREE.DynamicDrawUsage),
    )
  }
  g.setIndex(
    new THREE.BufferAttribute(new (nv > 65535 ? Uint32Array : Uint16Array)(ni), 1).setUsage(
      THREE.DynamicDrawUsage,
    ),
  )
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 32.5, 0), 145)
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-126, -2, -61), new THREE.Vector3(126, 66, 61))
  return g
}
export function mark(a, n) {
  a.clearUpdateRanges()
  a.addUpdateRange(0, n * a.itemSize)
  a.needsUpdate = true
}
function normals(g, nv, ni) {
  const t = g.index.array,
    v = g.attributes.position.array,
    r = g.attributes.normal.array
  r.fill(0, 0, nv * 3)
  for (let i = 0; i < ni; i += 3) {
    const a = t[i] * 3,
      b = t[i + 1] * 3,
      c = t[i + 2] * 3
    const ux = v[b] - v[a],
      uy = v[b + 1] - v[a + 1],
      uz = v[b + 2] - v[a + 2]
    const vx = v[c] - v[a],
      vy = v[c + 1] - v[a + 1],
      vz = v[c + 2] - v[a + 2]
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx
    r[a] += x
    r[a + 1] += y
    r[a + 2] += z
    r[b] += x
    r[b + 1] += y
    r[b + 2] += z
    r[c] += x
    r[c + 1] += y
    r[c + 2] += z
  }
  for (let i = 0; i < nv * 3; i += 3) {
    const x = r[i],
      y = r[i + 1],
      z = r[i + 2]
    const d = 1 / Math.sqrt(x * x + y * y + z * z + 1e-14)
    r[i] *= d
    r[i + 1] *= d
    r[i + 2] *= d
  }
}

// The solver owns connectivity. Only the immutable ID array identifies a
// partition. A weak cache lets rewound or abandoned experiments be reclaimed.
const firstBit = (bits) => 31 - Math.clz32(bits & -bits)
// A cube has eight corners irrespective of the total number of fragments.
// Only its local corner mask uses bits. Material IDs are arbitrary Uint16s.
const nearby = new Uint16Array(8)
const votes = new Float32Array(8)
const occupied = new Uint8Array(8)
const partitions = new WeakMap()
// A history can retain dozens of distinct ID arrays. Cap the high-resolution
// cache independently so a long rewind does not pin the whole lattice per split.
const recent = []
const corners = [0, 1, DX, DX + 1, DXY, DXY + 1, DXY + DX, DXY + DX + 1]
function partition({ ids, pattern, seed }, material) {
  const existing = partitions.get(ids)
  const index = recent.indexOf(ids)
  if (index >= 0) recent.splice(index, 1)
  recent.push(ids)
  if (recent.length > 6) partitions.delete(recent.shift())
  if (existing && existing.seed === seed && existing.pattern === pattern) return existing
  let count = 0
  for (let i = 0; i < ids.length; i++) count = Math.max(count, ids[i] + 1)
  const owner = new Uint16Array(N),
    boundary = new Uint8Array(N)
  const gap = new Float32Array(N)
  const data = { owner, boundary, gap, seed, pattern, count }
  partitions.set(ids, data)
  if (ids.every((id) => id === ids[0])) {
    owner.fill(ids[0])
    return data
  }

  // Weighted categorical interpolation, not interpolation of numeric IDs.
  // Local packing and sub-cell roughness perturb the grain boundaries, but
  // a uniform neighbourhood cannot develop an artificial crack.
  const scale = new Float32Array(ids.length)
  for (let i = 0; i < ids.length; i++) {
    scale[i] = 0.81 + 0.38 * hash(Math.imul(pattern[i], 100003) + seed)
  }
  let p = 0
  for (let k = 0; k < Z; k++)
    for (let j = 0; j < Y; j++) {
      const row = az.index[k] * DXY + ay.index[j] * DX
      const z = az.frac[k],
        y = ay.frac[j]
      for (let i = 0; i < X; i++, p++) {
        const n = row + ax.index[i]
        const a = ids[n]
        if (
          a === ids[n + 1] &&
          a === ids[n + DX] &&
          a === ids[n + DX + 1] &&
          a === ids[n + DXY] &&
          a === ids[n + DXY + 1] &&
          a === ids[n + DXY + DX] &&
          a === ids[n + DXY + DX + 1]
        ) {
          owner[p] = a
          gap[p] = 1
          continue
        }
        const x = ax.frac[i]
        let present = 0
        for (let c = 0; c < 8; c++) {
          const q = n + corners[c],
            id = ids[q]
          const w = (c & 1 ? x : 1 - x) * (c & 2 ? y : 1 - y) * (c & 4 ? z : 1 - z)
          if (w === 0) continue
          let s = 0
          while (s < present && nearby[s] !== id) s++
          if (s === present) nearby[present++] = id
          votes[s] += w * scale[q]
        }
        let best = -1,
          next = 0,
          winner = 0
        for (let s = 0; s < present; s++) {
          const id = nearby[s],
            v = votes[s]
          if (v > best || (v === best && id < winner)) {
            next = Math.max(0, best)
            best = v
            winner = id
          } else next = Math.max(next, v)
          votes[s] = 0
        }
        // Protect individual grains and the six-connected links between
        // them. A one-cell-wide bridge must not snap just from interpolation.
        if (
          i >= 2 &&
          j >= 2 &&
          k >= 2 &&
          i < X - 1 &&
          j < Y - 1 &&
          k < Z - 1 &&
          (i & 1) + (j & 1) + (k & 1) <= 1
        ) {
          const q = (i >> 1) - 1 + ((j >> 1) - 1) * DX + ((k >> 1) - 1) * DXY
          const anchor = ids[q],
            across = q + (i & 1) + (j & 1) * DX + (k & 1) * DXY
          if (winner !== anchor && ids[across] === anchor) {
            winner = anchor
            best = next + 0.1
          }
        }
        owner[p] = winner
        // Fractional edge crossings are shared by both fragments. The
        // perturbation changes their mating profile, never their identities.
        gap[p] = Math.max(0.09, best - next + 0.115 * material.warp[p])
      }
    }
  for (let p = 0; p < N - XY - X - 1; p++) {
    const a = owner[p]
    if (
      a !== owner[p + 1] ||
      a !== owner[p + X] ||
      a !== owner[p + X + 1] ||
      a !== owner[p + XY] ||
      a !== owner[p + XY + 1] ||
      a !== owner[p + XY + X] ||
      a !== owner[p + XY + X + 1]
    )
      boundary[p] = 1
  }
  return data
}

// Checkerboard support. A binary 0101 pattern around a primal face
// ordinarily produces a single dual edge used four times. Identify the
// three low faces, so each such edge is counted only once.
const lowFaces = [
  [0, 2, 4, 6],
  [0, 1, 4, 5],
  [0, 1, 2, 3],
]
const ambig = new Uint8Array(256)
const triangles = new Uint8Array(256)
for (let m = 1; m < 255; ++m) {
  for (let axis = 0; axis < 3; ++axis) {
    const [u, v, w, t] = lowFaces[axis]
    const b = (m >> u) & 1
    if (((m >> t) & 1) === b && ((m >> v) & 1) !== b && ((m >> w) & 1) !== b) ambig[m] |= 1 << axis
    if ((m ^ (m >> (1 << axis))) & 1) triangles[m] += 6
  }
}

const scalar = new Float32Array(N)
const dual = new Float32Array(3 * N)
const touches = new Uint8Array(N)
const joint = new Uint8Array(N)
const labels = new Uint32Array(N)
const rows = []
const used = []
function record(id, p, m) {
  const row = (rows[id] ??= { records: new Uint32Array(128), count: 0, ni: 0, special: 0 })
  if (!row.count) used.push(row)
  if (row.count === row.records.length) {
    const longer = new Uint32Array(row.count + Math.min(row.count, 8192))
    longer.set(row.records)
    row.records = longer
  }
  row.records[row.count++] = (p << 8) | m
  row.ni += triangles[m]
  joint[p] |= ambig[m]
}

// Multi-material Surface Nets. Every cube is visited once, regardless of
// the number of fragments. Every incident fragment gets *the same* vertex
// at a mixed cube. Shared faces will use opposite winding, including at a
// three-way junction or a junction with the outer weathered surface.
function collect(layout) {
  const { owner, boundary, gap } = layout
  const v = scalar
  joint.fill(0)
  touches.fill(0)
  for (let k = 0; k < Z - 1; k++)
    for (let j = 0; j < Y - 1; j++) {
      let p = k * XY + j * X
      for (let i = 0; i < X - 1; ++i, ++p) {
        const m =
          (v[p] < 0 ? 1 : 0) |
          (v[p + 1] < 0 ? 2 : 0) |
          (v[p + X] < 0 ? 4 : 0) |
          (v[p + X + 1] < 0 ? 8 : 0) |
          (v[p + XY] < 0 ? 16 : 0) |
          (v[p + XY + 1] < 0 ? 32 : 0) |
          (v[p + XY + X] < 0 ? 64 : 0) |
          (v[p + XY + X + 1] < 0 ? 128 : 0)
        if (!m || (m === 255 && !boundary[p])) continue

        let x = 0,
          y = 0,
          z = 0
        const edges = masks[m]
        for (let n = 0; n < edges.length; n += 2) {
          const c = edges[n],
            axis = edges[n + 1],
            q = p + corner[c]
          const a = v[q],
            t = a / (a - v[q + stride[axis]])
          x += axis === 0 ? t : c & 1
          y += axis === 1 ? t : (c >> 1) & 1
          z += axis === 2 ? t : c >> 2
        }
        let count = edges.length / 2
        let fracture = false
        if (!boundary[p]) record(owner[p], p, m)
        else {
          let pieces = 0
          for (let bits = m; bits; bits &= bits - 1) {
            const c = firstBit(bits)
            const a = owner[p + corner[c]]
            let s = 0
            while (s < pieces && nearby[s] !== a) s++
            if (s === pieces) nearby[pieces++] = a
            occupied[s] |= 1 << c
          }
          fracture = pieces > 1
          for (let s = 0; s < pieces; s++) {
            const a = nearby[s],
              face = occupied[s]
            occupied[s] = 0
            record(a, p, face)
            if (!fracture) continue
            const edges = masks[face]
            for (let n = 0; n < edges.length; n += 2) {
              const c = edges[n],
                axis = edges[n + 1]
              if (!(face & (1 << c)) || !(m & (1 << (c | (1 << axis))))) continue
              const q = p + corner[c],
                r = q + stride[axis]
              const t = gap[q] / (gap[q] + gap[r])
              x += axis === 0 ? t : c & 1
              y += axis === 1 ? t : (c >> 1) & 1
              z += axis === 2 ? t : c >> 2
              count++
            }
          }
        }
        const scale = step / count
        touches[p] = fracture ? 1 : 0
        dual[3 * p] = ax.pos[i] + x * scale
        dual[3 * p + 1] = ay.pos[j] + y * scale
        dual[3 * p + 2] = az.pos[k] + z * scale
      }
    }
  // Subdivide both halves of a common face identically, even when only
  // one of three meeting labels occupies opposite corners of that face.
  for (const row of used) {
    for (let i = 0; i < row.count; i++) {
      const bits = joint[row.records[i] >>> 8]
      if (bits) row.special += (bits & 1) + ((bits >> 1) & 1) + (bits >> 2)
    }
  }
}

// In checkerboard cells two independent midpoints give the two surface
// sheets distinct edge incidence. Splitting only the affected original
// triangles keeps the shared profile, including non-coplanar quads.
function stitch(g, row) {
  const pos = g.attributes.position.array,
    dst = g.index.array
  const cut = g.attributes.tear.array
  const { records, count } = row
  let nv = count,
    ni = 0
  const splits = row.special ? new Map() : null
  function midpoint(p, axis, arc) {
    if (!(joint[p] & (1 << axis))) return -1
    // At a three-material junction a neighbour may have only a single
    // boundary arc here. Route both of its triangles to one midpoint.
    if (!(ambig[records[labels[p]] & 255] & (1 << axis))) arc = 0
    const key = (p * 3 + axis) * 2 + arc
    const prior = splits.get(key)
    if (prior !== undefined) return prior
    const id = nv++
    const q = p - stride[axis]
    for (let k = 0; k < 3; k++) pos[id * 3 + k] = 0.5 * (dual[p * 3 + k] + dual[q * 3 + k])
    cut[id] = touches[p] && touches[q] ? 0 : 100
    splits.set(key, id)
    return id
  }
  function triangle(a, b, c) {
    dst[ni++] = a
    dst[ni++] = b
    dst[ni++] = c
  }
  function subdivide(a, b, c, ab, bc) {
    if (ab < 0 && bc < 0) return triangle(a, b, c)
    const center = nv++
    for (let k = 0; k < 3; k++) pos[center * 3 + k] = (pos[a * 3 + k] + pos[b * 3 + k] + pos[c * 3 + k]) / 3
    cut[center] = Math.max(cut[a], cut[b], cut[c])
    if (ab < 0) triangle(a, b, center)
    else {
      triangle(a, ab, center)
      triangle(ab, b, center)
    }
    if (bc < 0) triangle(b, c, center)
    else {
      triangle(b, bc, center)
      triangle(bc, c, center)
    }
    triangle(c, a, center)
  }

  for (let a = 0; a < count; ++a) {
    const p = records[a] >>> 8,
      m = records[a] & 255
    pos[a * 3] = dual[p * 3]
    pos[a * 3 + 1] = dual[p * 3 + 1]
    pos[a * 3 + 2] = dual[p * 3 + 2]
    // One lattice step of falloff at the lip of an exposed fracture.
    const near =
      touches[p - 1] ||
      touches[p + 1] ||
      touches[p - X] ||
      touches[p + X] ||
      touches[p - XY] ||
      touches[p + XY]
    cut[a] = touches[p] ? 0 : near ? step : 100
    labels[p] = a
    for (let axis = 0; axis < 3; axis++) {
      if (((m ^ (m >> (1 << axis))) & 1) === 0) continue
      const u = (axis + (m & 1 ? 1 : 2)) % 3,
        v = (axis + (m & 1 ? 2 : 1)) % 3
      const pu = p - stride[u],
        pv = p - stride[v]
      const b = labels[pu],
        c = labels[pu - stride[v]],
        d = labels[pv]
      if (splits && (joint[p] & ((1 << u) | (1 << v)) || joint[pu] & (1 << v) || joint[pv] & (1 << u))) {
        subdivide(a, b, c, midpoint(p, u, 0), midpoint(pu, v, 1))
        subdivide(c, d, a, midpoint(pv, u, 1), midpoint(p, v, 0))
      } else {
        triangle(a, b, c)
        triangle(c, d, a)
      }
    }
  }
  g.setDrawRange(0, ni)
  g.userData.vertexCount = nv
  normals(g, nv, ni)
  mark(g.attributes.position, nv)
  mark(g.attributes.normal, nv)
  mark(g.index, ni)
}

// Bond strengths live at face midpoints of the 5 mm solver grid. Interpolate
// tangentially along each family of faces. The tent in the normal direction
// keeps a break local to the interface and reaches its input value at centre.
function bondStrength(c, n, x, y, z) {
  const xx = 1 - Math.abs(2 * x - 1),
    yy = 1 - Math.abs(2 * y - 1),
    zz = 1 - Math.abs(2 * z - 1)
  const p = n * 3,
    up = DX * 3,
    back = DXY * 3
  const fx = mix(mix(c[p], c[p + up], y), mix(c[p + back], c[p + back + up], y), z)
  const fy = mix(mix(c[p + 1], c[p + 4], x), mix(c[p + back + 1], c[p + back + 4], x), z)
  const fz = mix(mix(c[p + 2], c[p + 5], x), mix(c[p + up + 2], c[p + up + 5], x), y)
  return Math.max(xx * fx, yy * fy, zz * fz)
}

function bilinear(field, n, stride, x, y) {
  return mix(mix(field[n], field[n + 1], x), mix(field[n + stride], field[n + stride + 1], x), y)
}

// On steep pit walls the 3D interpolation can straddle voxels several
// millimetres from their own surface. Read the actual coating of the closest
// one of the six interpolated corrosion fronts for these vertices.
function frontCoating(f, x, y, z, i, j, k, u, v, w) {
  const a = j + 13 * k,
    b = i + 50 * k,
    c = i + 50 * j,
    d = f.depths
  const left = bilinear(d[0], a, 13, v, w) - x - 125,
    right = bilinear(d[1], a, 13, v, w) + x - 125
  const bottom = bilinear(d[2], b, 50, u, w) - y,
    top = bilinear(d[3], b, 50, u, w) + y - 65
  const back = bilinear(d[4], c, 50, u, v) - z - 60,
    front = bilinear(d[5], c, 50, u, v) + z - 60
  const edge = Math.max(left, right, bottom, top, back, front)
  if (edge === left || edge === right) return bilinear(f.coating[edge === left ? 0 : 1], a, 13, v, w)
  if (edge === bottom || edge === top) return bilinear(f.coating[edge === bottom ? 2 : 3], b, 50, u, w)
  return bilinear(f.coating[edge === back ? 4 : 5], c, 50, u, v)
}

function shade(g, frame, view, rebuilt) {
  const f = frame.fields,
    field = f[view.mode] ?? f.porosity
  const { clay, fault, tear, crack } = g.attributes
  const a = clay.array,
    b = fault.array,
    vertices = g.attributes.position.array
  const { cracks, checks } = frame.fractures
  const nv = g.userData.vertexCount
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < nv; ++i) {
    const vx = vertices[3 * i],
      vy = vertices[3 * i + 1],
      vz = vertices[3 * i + 2]
    const x = Math.min(49, Math.max(0, vx * 0.2 + 24.5))
    const y = Math.min(12, Math.max(0, vy * 0.2 - 0.5))
    const z = Math.min(23, Math.max(0, vz * 0.2 + 11.5))
    const ix = Math.min(48, x | 0),
      iy = Math.min(11, y | 0),
      iz = Math.min(22, z | 0)
    const n = ix + DX * iy + DXY * iz,
      dx = x - ix,
      dy = y - iy,
      dz = z - iz
    a[4 * i] = tri(f.water, n, dx, dy, dz)
    a[4 * i + 1] = tri(f.ice, n, dx, dy, dz)
    a[4 * i + 2] = tri(f.damage, n, dx, dy, dz)
    a[4 * i + 3] = tri(field, n, dx, dy, dz)
    if (
      f.coating &&
      a[4 * i + 2] < 0.999 &&
      (view.cut === 'none' ||
        (view.cut === 'x'
          ? view.depth * 250 - 125 - vx
          : view.cut === 'y'
            ? view.depth * 65 - vy
            : view.depth * 120 - 60 - vz) > 0.75)
    ) {
      const coverage = frontCoating(f, vx, vy, vz, ix, iy, iz, dx, dy, dz)
      a[4 * i + 2] = Math.max(a[4 * i + 2], coverage)
      if (field === f.damage) a[4 * i + 3] = a[4 * i + 2]
    }
    b[3 * i + 2] = tri(checks?.colonization ?? f.porosity, n, dx, dy, dz)
    // On wood, fault.y crosses zero between the two fibre bundles.
    // Store the interpolated distance in mm separately from the opening.
    b[3 * i + 1] = checks ? 2.5 * tri(checks.side, n, dx, dy, dz) : 0
    if (f.aggregate) {
      b[3 * i + 1] = tri(f.aggregate, n, dx, dy, dz)
      b[3 * i + 2] = tri(f.itz, n, dx, dy, dz)
    }
    crack.array[i] = checks
      ? tri(checks.drive, n, dx, dy, dz)
      : cracks
        ? bondStrength(cracks, n, dx, dy, dz)
        : 0
    if (!rebuilt) continue
    x0 = Math.min(x0, vx)
    x1 = Math.max(x1, vx)
    y0 = Math.min(y0, vy)
    y1 = Math.max(y1, vy)
    z0 = Math.min(z0, vz)
    z1 = Math.max(z1, vz)
  }
  mark(clay, nv)
  mark(fault, nv)
  mark(crack, nv)
  if (!rebuilt) return
  g.boundingBox.min.set(x0, y0, z0)
  g.boundingBox.max.set(x1, y1, z1)
  g.boundingBox.getBoundingSphere(g.boundingSphere)
  mark(tear, nv)
}

// The motion clip uses a single solver sample. Geometry is keyed by
// particle labels and seed. Bond strength updates never force a remesh.
function matches(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
export function fragmentSurfaces() {
  const pieces = []
  const copy = () => new Float32Array(50 * 13 * 24)
  const last = { damage: copy(), loss: copy(), water: copy(), ice: copy(), porosity: copy(), field: copy() }
  function update(frame, view) {
    const { ids, pattern, seed } = frame.fractures
    const cracks = frame.fractures.checks ?? frame.fractures.cracks
    const f = frame.fields
    const field = f[view.mode] ?? f.porosity
    const retained =
      last.material === frame.material &&
      last.ids === ids &&
      last.pattern === pattern &&
      last.seed === seed &&
      last.cut === view.cut &&
      last.depth === view.depth &&
      last.depths === f.depths &&
      frame.stats.loss === last.lost &&
      matches(f.damage, last.damage) &&
      matches(f.loss, last.loss)
    if (
      retained &&
      last.cracks === cracks &&
      matches(f.water, last.water) &&
      matches(f.ice, last.ice) &&
      matches(f.porosity, last.porosity) &&
      (field === f.porosity ? last.basic : !last.basic && matches(field, last.field))
    ) {
      return pieces
    }
    last.cracks = cracks
    last.basic = field === f.porosity
    last.water.set(f.water)
    last.ice.set(f.ice)
    last.porosity.set(f.porosity)
    if (!last.basic) last.field.set(field)
    if (retained) {
      for (const g of pieces) if (g?.userData.vertexCount) shade(g, frame, view, false)
      return pieces
    }
    last.ids = ids
    last.material = frame.material
    last.seed = seed
    last.pattern = pattern
    last.cut = view.cut
    last.depth = view.depth
    last.depths = f.depths
    last.lost = frame.stats.loss
    last.damage.set(f.damage)
    last.loss.set(f.loss)
    for (const row of used) row.count = row.ni = row.special = 0
    used.length = 0
    if (frame.stats.loss === 1 || (view.cut !== 'none' && view.depth === 0)) {
      for (const g of pieces) g?.dispose()
      pieces.length = 0
      return pieces
    }
    {
      const material = f.depths
        ? null
        : makeMaterial(seed, frame.material === 'birch', frame.material === 'concrete')
      if (f.depths) steelDensity(scalar, f.depths, view)
      else density(scalar, frame, view, material)
      const layout = partition(frame.fractures, material)
      while (pieces.length > layout.count) pieces.pop()?.dispose()
      pieces.length = layout.count
      collect(layout)
    }
    for (let id = 0; id < pieces.length; id++) {
      const row = rows[id]
      let g = pieces[id]
      if (!row?.count) {
        if (g) {
          g.setDrawRange(0, 0)
          g.userData.vertexCount = 0
          g.boundingBox.makeEmpty()
          g.boundingSphere.makeEmpty()
        }
        continue
      }
      const nv = row.count + row.special * 6,
        ni = row.ni + row.special * 36
      if (!g || g.attributes.position.count < nv || g.index.count < ni) {
        g?.dispose()
        pieces[id] = g = geometry(nv, ni)
      }
      stitch(g, row)
      shade(g, frame, view, true)
    }
    return pieces
  }
  function dispose() {
    last.ids = last.pattern = last.cracks = last.depths = undefined
    for (const g of pieces) g?.dispose()
    pieces.fill(undefined)
  }
  return { update, dispose }
}
