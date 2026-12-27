import { cellBoxes } from './erosionShape.js'
import { hash, smooth, sat } from './masonryBlocks.js'
import { wallSection } from './wallSection.js'

// Surface Nets on the partial-cell boxes of the volume solver. Each cell has
// two interior samples per axis and a halo of empty samples outside the brick.
// The samples move with the surviving part of their OWN cell, never with the
// AABB of the whole specimen. Opposite sides of a fracture share dual points.
const edges = Array.from({ length: 256 }, (_, mask) => {
  const crossings = []
  for (let i = 0; i < 8; i++)
    for (let axis = 0; axis < 3; axis++) {
      const bit = 1 << axis
      if (!(i & bit) && ((mask >> i) ^ (mask >> (i | bit))) & 1) crossings.push(i, axis)
    }
  return crossings
})
const sampleIDs = new Uint16Array(8),
  masks = new Uint8Array(8)
const corners = new Int32Array(8)
const step = new Int32Array(3)
const work = {}
function allocate(length) {
  if (work.owner?.length >= length) return
  work.owner = new Uint16Array(length)
  work.xyz = new Float32Array(length * 3)
  work.padding = new Float32Array(length * 3)
  work.dual = new Float32Array(length * 3)
  work.fresh = new Uint8Array(length)
  work.labels = new Int32Array(length)
  work.cells = new Uint16Array(length)
}

function lattice(e, ownership, box, limit) {
  const { nx, ny, nz, solid } = e.erosion
  const X = nx * 2 + 2,
    Y = ny * 2 + 2,
    Z = nz * 2 + 2,
    XY = X * Y
  allocate(XY * Z)
  const { owner, xyz, padding, cells } = work
  step[0] = 1
  step[1] = X
  step[2] = XY
  for (let i = 0; i < 8; i++) corners[i] = (i & 1) + ((i >> 1) & 1) * X + (i >> 2) * XY
  owner.fill(0, 0, XY * Z)
  for (let i = 0; i < solid.length; i++) {
    const id = ownership[i]
    if (!id || solid[i] < 0.02) continue
    const base = 6 * i
    const x0 = box[base] - box[base + 3],
      y0 = box[base + 1] - box[base + 4],
      z0 = box[base + 2] - box[base + 5]
    const x1 = Math.min(box[base] + box[base + 3], limit[0])
    const y1 = Math.min(box[base + 1] + box[base + 4], limit[1])
    const z1 = Math.min(box[base + 2] + box[base + 5], limit[2])
    if (x1 - x0 < 0.001 || y1 - y0 < 0.001 || z1 - z0 < 0.001) continue
    // A close pair of samples around a sharp lip preserves shallow chips
    // and leaves surfaces at their true dimensions when solid is unity.
    const rx = (x1 - x0) * 0.216,
      ry = (y1 - y0) * 0.216,
      rz = (z1 - z0) * 0.216
    const p = 1 + 2 * (i % nx) + X * (1 + 2 * (((i / nx) | 0) % ny)) + XY * (1 + 2 * ((i / (nx * ny)) | 0))
    for (let b = 0; b < 8; b++) {
      const q = p + corners[b],
        j = q * 3
      owner[q] = id
      cells[q] = i
      xyz[j] = b & 1 ? x1 - rx : x0 + rx
      xyz[j + 1] = b & 2 ? y1 - ry : y0 + ry
      xyz[j + 2] = b & 4 ? z1 - rz : z0 + rz
      padding[j] = rx
      padding[j + 1] = ry
      padding[j + 2] = rz
    }
  }
  return { X, Y, Z, XY }
}

function append(row, p, m) {
  if (row.used === row.cubes.length) {
    const next = new Int32Array(row.used ? row.used * 2 : 128)
    next.set(row.cubes)
    row.cubes = next
  }
  row.cubes[row.used++] = (p << 8) | m
  row.count += 6 * (((m ^ (m >> 1)) & 1) + ((m ^ (m >> 2)) & 1) + ((m ^ (m >> 4)) & 1))
}

function collect(e, rows, layout, key, limit) {
  const { X, Y, Z, XY } = layout
  const { owner, xyz, padding, dual, fresh } = work
  const combined = rows.length > 1
  for (let k = 0; k < Z - 1; k++)
    for (let j = 0; j < Y - 1; j++) {
      let p = k * XY + j * X
      for (let i = 0; i < X - 1; i++, p++) {
        const mask =
          (owner[p] ? 1 : 0) |
          (owner[p + 1] ? 2 : 0) |
          (owner[p + X] ? 4 : 0) |
          (owner[p + X + 1] ? 8 : 0) |
          (owner[p + XY] ? 16 : 0) |
          (owner[p + XY + 1] ? 32 : 0) |
          (owner[p + XY + X] ? 64 : 0) |
          (owner[p + XY + X + 1] ? 128 : 0)
        if (!mask || (!combined && mask === 255)) continue
        let groups = 0
        if (combined) {
          for (let bits = mask; bits; bits &= bits - 1) {
            const c = 31 - Math.clz32(bits & -bits)
            const id = owner[p + corners[c]] - 1
            let s = 0
            while (s < groups && sampleIDs[s] !== id) s++
            if (s === groups) sampleIDs[groups++] = id
            masks[s] |= 1 << c
          }
          if (groups === 1 && mask === 255) {
            masks[0] = 0
            continue
          }
        } else {
          groups = 1
          sampleIDs[0] = 0
          masks[0] = mask
        }
        let x = 0,
          y = 0,
          z = 0,
          n = 0
        // An exposed edge hits the actual surviving face of the solid voxel.
        const exterior = edges[mask]
        for (let b = 0; b < exterior.length; b += 2) {
          const c = exterior[b],
            h = exterior[b + 1],
            q = p + corners[c]
          const d = owner[q] ? 1 : -1
          const base = (owner[q] ? q : q + step[h]) * 3
          x += xyz[base] + (h === 0 ? padding[base] * d : 0)
          y += xyz[base + 1] + (h === 1 ? padding[base + 1] * d : 0)
          z += xyz[base + 2] + (h === 2 ? padding[base + 2] * d : 0)
          n++
        }
        for (let b = 0; b < groups; b++) {
          const id = sampleIDs[b],
            m = masks[b]
          masks[b] = 0
          append(rows[id], p, m)
          if (groups === 1) continue
          const cross = edges[m]
          for (let a = 0; a < cross.length; a += 2) {
            const c = cross[a],
              h = cross[a + 1],
              q = p + corners[c],
              r = q + step[h]
            if (!owner[r] || owner[q] !== id + 1) continue
            // The same slightly irregular split location for both pieces.
            const t = 0.22 + 0.56 * hash(key + q * 2027 + 317 * h)
            x += xyz[3 * q] + (xyz[3 * r] - xyz[3 * q]) * t
            y += xyz[3 * q + 1] + (xyz[3 * r + 1] - xyz[3 * q + 1]) * t
            z += xyz[3 * q + 2] + (xyz[3 * r + 2] - xyz[3 * q + 2]) * t
            n++
          }
        }
        fresh[p] = groups > 1 ? 1 : 0
        dual[p * 3] = Math.min(limit[0], x / n)
        dual[p * 3 + 1] = Math.min(limit[1], y / n)
        dual[p * 3 + 2] = Math.min(limit[2], z / n)
      }
    }
}

// Laplacian fairing restricted to the same exposed sheet. Intersections of
// two or three fragment labels are fixed so matching break surfaces cannot
// drift apart. The grid for a section stays exactly on its cutting plane.
function fair(row, limit) {
  const { positions: p, normals: s, triangles: idx, weight, flags } = row
  s.fill(0, 0, row.used * 3)
  weight.fill(0, 0, row.used)
  for (let i = 0; i < row.count; i += 3) {
    const a = idx[i],
      b = idx[i + 1],
      c = idx[i + 2]
    for (let h = 0; h < 3; h++) {
      const av = p[a * 3 + h],
        bv = p[b * 3 + h],
        cv = p[c * 3 + h]
      s[3 * a + h] += bv + cv
      s[3 * b + h] += av + cv
      s[3 * c + h] += av + bv
    }
    weight[a] += 2
    weight[b] += 2
    weight[c] += 2
  }
  for (let i = 0; i < row.used; i++) {
    if (flags[i] || !weight[i]) continue
    for (let h = 0; h < 3; h++) {
      const j = 3 * i + h
      if (p[j] >= limit[h] - 0.0001) continue
      const delta = s[j] / weight[i] - p[j]
      p[j] += Math.max(-1.65, Math.min(1.65, 0.53 * delta))
    }
  }
}

function normalField(row) {
  const { positions: p, normals: r, triangles: t } = row
  r.fill(0, 0, row.used * 3)
  for (let i = 0; i < row.count; i += 3) {
    const a = 3 * t[i],
      b = 3 * t[i + 1],
      c = 3 * t[i + 2]
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    r[a] += nx
    r[b] += nx
    r[c] += nx
    r[a + 1] += ny
    r[b + 1] += ny
    r[c + 1] += ny
    r[a + 2] += nz
    r[b + 2] += nz
    r[c + 2] += nz
  }
  for (let i = 0; i < row.used * 3; i += 3) {
    const inv = 1 / Math.sqrt(1e-14 + r[i] ** 2 + r[i + 1] ** 2 + r[i + 2] ** 2)
    r[i] *= inv
    r[i + 1] *= inv
    r[i + 2] *= inv
  }
}

// The occupancy gradient suffices for the sub-millimetre grain relief.
// Actual area-weighted normals are computed once, on the displaced mesh.
const gradient = Array.from({ length: 256 }, (_, mask) => {
  let x = 0,
    y = 0,
    z = 0
  for (let i = 0; i < 8; i++)
    if (mask & (1 << i)) {
      x += i & 1 ? -1 : 1
      y += i & 2 ? -1 : 1
      z += i & 4 ? -1 : 1
    }
  const inv = 1 / Math.sqrt(x * x + y * y + z * z + 1e-10)
  return [x * inv, y * inv, z * inv]
})

function stitch(row, body, limit) {
  const { labels, dual, fresh } = work
  const { used, count, cubes } = row
  if (!used) return
  if (!row.positions || row.positions.length < used * 3) {
    const n = Math.ceil(used / 128) * 128
    row.positions = new Float32Array(n * 3)
    row.normals = new Float32Array(n * 3)
    row.weight = new Uint16Array(n)
    row.flags = new Uint8Array(n)
  }
  if (!row.triangles || row.triangles.length < count)
    row.triangles = new Uint16Array(Math.ceil(count / 768) * 768)
  const idx = row.triangles,
    p = row.positions
  const { nx, ny, nz } = body.e.erosion
  const side = [2 * ny + 2, 2 * nx + 2]
  const depth = 2 * nz + 2
  // For each bedding ray retain the outermost crossing, not a fictional
  // shrunken rectangle. The table stores offsets of the real triangle pairs.
  const maps = body.part
    ? null
    : (row.grid ??= [new Int32Array(2 * side[0] * depth), new Int32Array(2 * side[1] * depth)])
  if (maps) {
    maps[0].fill(0)
    maps[1].fill(0)
  }
  let at = 0
  for (let i = 0; i < used; i++) {
    const cube = cubes[i] >>> 8,
      m = cubes[i] & 255
    labels[cube] = i
    row.flags[i] = fresh[cube]
    p[3 * i] = dual[3 * cube]
    p[3 * i + 1] = dual[3 * cube + 1]
    p[3 * i + 2] = dual[3 * cube + 2]
    for (let a = 0; a < 3; a++) {
      if (((m ^ (m >> (1 << a))) & 1) === 0) continue
      const u = step[(a + 1) % 3],
        v = step[(a + 2) % 3]
      const b = labels[cube - (m & 1 ? u : v)],
        c = labels[cube - u - v],
        d = labels[cube - (m & 1 ? v : u)]
      if (maps && a < 2) {
        const col = a === 0 ? ((cube / step[1]) | 0) % side[0] : cube % side[1]
        const atCell = 2 * (col + side[a] * ((cube / step[2]) | 0)) + (m & 1)
        if (m & 1 || !maps[a][atCell]) maps[a][atCell] = at + 1
      }
      idx[at++] = i
      idx[at++] = b
      idx[at++] = c
      idx[at++] = i
      idx[at++] = c
      idx[at++] = d
    }
  }
  fair(row, limit)
  const { e, key, hit, impact, offset } = body
  const { solid } = e.erosion
  for (let i = 0; i < used; i++) {
    const k = 3 * i,
      x = p[k],
      y = p[k + 1],
      z = p[k + 2]
    const cell = cubes[i] >>> 8
    const rng = hash(key + cell * 7919)
    const mask = cubes[i] & 255
    const magnitude = 1 - solid[work.cells[cell + corners[31 - Math.clz32(mask & -mask)]]]
    const normal = gradient[mask]
    let recess = 0
    if (!row.flags[i]) {
      recess = (rng - 0.48) * (0.65 + 0.96 * magnitude)
      if (impact && hit) {
        const dx = x - offset[0] - hit[0],
          dy = y - offset[1] - hit[1],
          dz = z - offset[2] - hit[2]
        recess +=
          Math.min(8, 3 + 6 * impact) *
          smooth(1 - (dx * dx + dy * dy + dz * dz) / (780 + 960 * impact)) *
          (0.5 + 0.7 * rng)
      }
      for (let a = 0; a < 3; a++) {
        if (p[k + a] >= limit[a] - 0.0001) continue
        p[k + a] -= normal[a] * recess
        p[k + a] = Math.min(limit[a], p[k + a])
      }
    }
  }
  normalField(row)
}

function interpolate(a, i, s, plane, x, y, z) {
  const ox = 1 - x,
    oy = 1 - y
  return (
    ((a[i] * ox + a[i + 1] * x) * oy + (a[i + s] * ox + a[i + s + 1] * x) * y) * (1 - z) +
    ((a[i + plane] * ox + a[i + plane + 1] * x) * oy +
      (a[i + plane + s] * ox + a[i + plane + s + 1] * x) * y) *
      z
  )
}

function emit(out, row, body, view, contact) {
  if (!row.used) return
  const { positions: p, triangles: idx, normals: r, flags } = row
  const { e, i: id, offset, key } = body
  const { nx, ny, nz, solid, damage, water } = e.erosion
  const metric = e.erosion[view.mode]
  const frozen = e.water > 0 ? sat(e.ice / e.water) : 0
  const rateX = nx / e.sx,
    rateY = ny / e.sy,
    rateZ = nz / e.sz
  const tone = 0.07 + 0.87 * hash(key + 8)
  const m = body.m.elements
  const pick = body.part * 65536 + id
  const first = out.count
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < row.used; i++) {
    const j = i * 3
    const sx = p[j],
      sy = p[j + 1],
      sz = p[j + 2]
    const x = sx - offset[0],
      y = sy - offset[1],
      z = sz - offset[2]
    const wx = m[0] * x + m[4] * y + m[8] * z + m[12]
    const wy = m[1] * x + m[5] * y + m[9] * z + m[13]
    const wz = m[2] * x + m[6] * y + m[10] * z + m[14]
    if (contact) {
      x0 = Math.min(x0, wx)
      y0 = Math.min(y0, wy)
      z0 = Math.min(z0, wz)
      x1 = Math.max(x1, wx)
      y1 = Math.max(y1, wy)
      z1 = Math.max(z1, wz)
    }
    if (out.limit) {
      out.vertex(wx, wy, wz)
      continue
    }
    const u = Math.min(nx - 1, Math.max(0, sx * rateX + (nx - 1) * 0.5))
    const v = Math.min(ny - 1, Math.max(0, sy * rateY + (ny - 1) * 0.5))
    const w = Math.min(nz - 1, Math.max(0, sz * rateZ + (nz - 1) * 0.5))
    const a = Math.min(nx - 2, u | 0),
      b = Math.min(ny - 2, v | 0),
      c = Math.min(nz - 2, w | 0)
    const base = a + nx * (b + ny * c)
    const d = interpolate(damage, base, nx, nx * ny, u - a, v - b, w - c)
    const lost = 1 - interpolate(solid, base, nx, nx * ny, u - a, v - b, w - c)
    const damp = water ? interpolate(water, base, nx, nx * ny, u - a, v - b, w - c) : e.water
    const ice = damp * frozen
    const value =
      view.mode === 'damage'
        ? d
        : view.mode === 'water'
          ? damp
          : view.mode === 'ice'
            ? ice
            : view.mode === 'loss'
              ? lost
              : ArrayBuffer.isView(metric)
                ? interpolate(metric, base, nx, nx * ny, u - a, v - b, w - c)
                : (e[view.mode] ?? 0)
    const rx = r[j],
      ry = r[j + 1],
      rz = r[j + 2]
    out.vertex(
      wx,
      wy,
      wz,
      m[0] * rx + m[4] * ry + m[8] * rz,
      m[1] * rx + m[5] * ry + m[9] * rz,
      m[2] * rx + m[6] * ry + m[10] * rz,
      sx + e.x,
      sy + e.y,
      sz + e.z,
      damp,
      ice,
      d,
      value,
      flags[i] ? -1 : 0,
      tone,
      lost,
      1 - 0.16 * lost,
      pick,
    )
  }
  if (contact)
    body.skin = {
      out,
      first,
      triangles: idx,
      count: row.count,
      min: [x0, y0, z0],
      max: [x1, y1, z1],
      maps: row.grid,
      center: [
        m[12] - m[0] * offset[0] - m[4] * offset[1] - m[8] * offset[2],
        m[13] - m[1] * offset[0] - m[5] * offset[1] - m[9] * offset[2],
        m[14] - m[2] * offset[0] - m[6] * offset[1] - m[10] * offset[2],
      ],
      spacing: [(2 * ny) / e.sy, (2 * nx) / e.sx, (2 * nz) / e.sz],
      size: [2 * ny, 2 * nx, 2 * nz],
    }
  if (out.limit) return
  while (out.used + row.count > out.index.length) out.grow()
  const at = out.used
  for (let i = 0; i < row.count; i++) out.index[at + i] = first + idx[i]
  out.lookup.fill(pick, at / 3, (at + row.count) / 3)
  out.used += row.count
}

function same(a, b) {
  if (!a || !b) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
function changed(cache, parts, limit) {
  const first = parts[0],
    { solid } = first.e.erosion
  if (
    cache.key !== first.key ||
    cache.rows.length !== parts.length ||
    !same(cache.limit, limit) ||
    !same(cache.solid, solid)
  )
    return true
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i],
      old = cache.rows[i]
    if (
      p.impact !== old.impact ||
      p.part !== old.part ||
      !same(p.cells, old.selection) ||
      !same(p.hit, old.hit) ||
      !same(p.offset, old.offset)
    )
      return true
  }
  return false
}
function build(cache, parts, limit) {
  const { e, key } = parts[0]
  if (!changed(cache, parts, limit)) return
  const { solid } = e.erosion
  if (!cache.solid || cache.solid.length !== solid.length) {
    cache.solid = new Float32Array(solid.length)
    cache.ownership = new Uint16Array(solid.length)
  }
  cache.limit = limit
  cache.key = key
  cache.solid.set(solid)
  cache.rows.length = parts.length
  const own = cache.ownership
  own.fill(0)
  for (let i = 0; i < parts.length; i++) {
    const body = parts[i]
    const row = (cache.rows[i] ??= { cubes: new Int32Array(0) })
    row.count = row.used = 0
    row.part = body.part
    row.impact = body.impact
    row.selection = body.cells?.slice() ?? null
    row.hit = body.hit?.slice() ?? null
    row.offset = body.offset.slice()
    if (body.cells == null) own.fill(i + 1)
    else for (const c of body.cells) own[c] = i + 1
  }
  const layout = lattice(e, own, cellBoxes(e), limit)
  collect(e, cache.rows, layout, key, limit)
  for (let i = 0; i < parts.length; i++) stitch(cache.rows[i], parts[i], limit)
}

const unlimited = [Infinity, Infinity, Infinity]
export function drawEroded(out, cache, body, limit, view, support, joints, worldCut = false) {
  if (body.missing) return
  const e = body.e
  const parts = body.pieces ?? [body]
  const group = (cache[body.i] ??= { full: { rows: [] }, slice: { rows: [] } })
  const bounds = [limit[0] - e.x, limit[1] - e.y, limit[2] - e.z]
  const clipped = bounds[0] < e.sx * 0.5 + 1 || bounds[1] < e.sy * 0.5 + 1 || bounds[2] < e.sz * 0.5 + 1
  const contact = joints && parts.length === 1 && !body.part
  if (worldCut) {
    const axis = 'xyz'.indexOf(view.cut)
    build(group.full, parts, unlimited)
    if (contact && support) emit(support, group.full.rows[0], body, view, true)
    for (let i = 0; i < parts.length; i++) {
      const section = wallSection(group.full.rows[i], parts[i], axis, limit[axis])
      if (section) emit(out, section, parts[i], view, false)
    }
    return
  }
  if (contact && support && clipped) {
    build(group.full, parts, unlimited)
    emit(support, group.full.rows[0], body, view, true)
  }
  if (bounds[0] <= -e.sx * 0.5 || bounds[1] <= -e.sy * 0.5 || bounds[2] <= -e.sz * 0.5) return
  const store = clipped ? group.slice : group.full
  build(store, parts, clipped ? bounds : unlimited)
  for (let i = 0; i < parts.length; i++) emit(out, store.rows[i], parts[i], view, contact && !clipped)
}
