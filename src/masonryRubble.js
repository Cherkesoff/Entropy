import { hash, smooth, sat } from './masonryBlocks.js'
import { terrain, groundHeight } from './masonryGround.js'
import { drawTalus } from './talusSurface.js'

const W = 83,
  D = 53,
  N = W * D
const X = (W - 1) / 2,
  Z = (D - 1) / 2
const clay = new Float32Array(N),
  sand = new Float32Array(N)
const bed = new Float32Array(N),
  tint = new Float32Array(N)
const count = 1750
const sites = new Float32Array(count * 4)
// IDs include the full binary split path; do not round them to Float32.
const chips = new Float64Array(2100 * 8)
const local = [0, 0, 0]

// Spread a source volume over the substrate with a soft compact kernel.
// A small fraction stays in the visible upper soil. Dispersion and burial
// here are visual estimates, not additional mass loss in the wall solver.
function scatter(dst, x, z, v) {
  const u = Math.min(W - 5, Math.max(4, x + X)),
    w = Math.min(D - 5, Math.max(4, z + Z))
  const ix = Math.floor(u),
    iz = Math.floor(w)
  for (let j = iz - 3; j <= iz + 3; j++)
    for (let i = ix - 3; i <= ix + 3; i++) {
      const d = 1 - ((u - i) ** 2 + (w - j) ** 2) * 0.1
      if (d > 0) dst[i + j * W] += d * d * v * 0.09549
    }
}
function height(x, z) {
  const u = x + X,
    v = z + Z
  const i = Math.floor(u),
    j = Math.floor(v)
  if (i < 0 || j < 0 || i >= W - 1 || j >= D - 1) return 0
  const p = i + W * j,
    fx = u - i,
    fz = v - j
  return fx + fz <= 1
    ? bed[p] * (1 - fx - fz) + bed[p + 1] * fx + bed[p + W] * fz
    : bed[p + 1 + W] * (fx + fz - 1) + bed[p + 1] * (1 - fz) + bed[p + W] * (1 - fx)
}

// Draw the same elevation samples, origin and triangle diagonal as the
// collision field. Negative tints distinguish the underlying soil from grit.
function foundation(out, grid, weather) {
  if (!grid || !grid.amplitude) return
  const first = out.count,
    h = grid.heights
  for (let i = 0; i < N; i++) {
    const column = i % W,
      row = Math.floor(i / W)
    const x = ((column - X) * grid.width) / (W - 1),
      z = ((row - Z) * grid.depth) / (D - 1)
    const nx = column > 0 && column < W - 1 ? ((h[i - 1] - h[i + 1]) * (W - 1)) / (2 * grid.width) : 0
    const nz = row > 0 && row < D - 1 ? ((h[i - W] - h[i + W]) * (D - 1)) / (2 * grid.depth) : 0
    out.vertex(
      x,
      h[i],
      z,
      nx,
      1,
      nz,
      x,
      h[i],
      z,
      weather.water,
      weather.ice,
      0,
      0,
      3,
      grid.tint,
      sat(h[i] / 12),
      1,
      -1,
    )
    if (column && row && Math.max(h[i], h[i - 1], h[i - W], h[i - W - 1]) > 0.08) {
      const a = first + i - W - 1
      out.quad(a + 1, a + W + 1, a + W, a, false, -1)
    }
  }
}

function powder(out, pitch, seed, weather, grid) {
  for (let i = 0; i < N; i++) {
    const thickness = clay[i] + sand[i]
    tint[i] = clay[i] / (0.001 + thickness)
    bed[i] = pitch * 1.25 * (1 - Math.exp(-thickness / 1.25)) * (0.77 + 0.42 * hash(seed + 2833 * i))
  }
  const first = out.count
  for (let i = 0; i < N; i++) {
    const x = ((i % W) - X) * pitch,
      z = (((i / W) | 0) - Z) * pitch
    const h = bed[i],
      depth = h / pitch
    const nx = i % W && i % W !== W - 1 ? (bed[i - 1] - bed[i + 1]) / (pitch * 2) : 0
    const nz = i > W && i < N - W ? (bed[i - W] - bed[i + W]) / (pitch * 2) : 0
    out.vertex(
      x,
      (grid?.heights[i] ?? 0) + Math.max(0, h - 0.16),
      z,
      nx,
      1,
      nz,
      x,
      h,
      z,
      weather.water,
      weather.ice,
      0,
      0,
      3,
      tint[i],
      depth,
      0.95,
      -1,
    )
    if (i > W && i % W && Math.max(h, bed[i - 1], bed[i - W], bed[i - W - 1]) > 0.16) {
      const a = first + i - W - 1
      out.quad(a + 1, a + W + 1, a + W, a, false, -1)
    }
  }
}

function clast(out, x, z, y, r, id, e, k, kind, site) {
  const phase = hash(k + 23) * 6.283
  const spread = 0.48 + 0.68 * hash(k + 24)
  const rise = 0.44 + 0.92 * hash(k + 25)
  const tone = hash(k + 26)
  const angle = hash(k + 27) - 0.5
  const sin = Math.sin(phase),
    cos = Math.cos(phase)
  const first = out.count
  for (let i = 0; i < 7; i++) {
    const r0 = hash(k + 78 + i),
      r1 = hash(k + 99 + i)
    const cap = i === 0 || i === 6
    const az = (i - 1) * 1.256637 + (r0 - 0.5) * 0.49
    const along = cap ? angle : (0.61 + 0.56 * r1) * Math.cos(az)
    const across = cap ? (r1 - 0.5) * 0.5 : spread * (0.7 + 0.36 * r0) * Math.sin(az)
    const dx = cos * along - sin * across,
      dz = sin * along + cos * across
    const dy = (cap ? (i === 0 ? 1 : -0.82) : (r1 - 0.45) * 0.55) * rise
    out.vertex(
      x + r * dx,
      y + r * dy,
      z + r * dz,
      dx * 0.79,
      dy + 0.31,
      dz * 0.79,
      site?.[0] ?? x + r * dx,
      site?.[1] ?? r * dy,
      site?.[2] ?? z + r * dz,
      e.water,
      e.ice,
      Math.min(e.damage, 0.7),
      0,
      kind,
      tone,
      e.loss,
      0.62 + 0.29 * tone,
      id,
    )
  }
  if (out.used + 30 > out.index.length) out.grow()
  for (let j = 0; j < 5; j++) {
    const a = first + j + 1,
      b = first + ((j + 1) % 5) + 1
    out.lookup[out.used / 3] = id
    out.index[out.used++] = first
    out.index[out.used++] = b
    out.index[out.used++] = a
    out.lookup[out.used / 3] = id
    out.index[out.used++] = first + 6
    out.index[out.used++] = a
    out.index[out.used++] = b
  }
}

// Ballistic spray is attached to the recorded collision point, not the
// current body centre. No integration history is needed when seeking back.
// The parent body owns all mass; these sub-cell flakes are a visual proxy.
function impactSpray(out, body, pitch, retained, grid) {
  const { e, i, part, contact, impact, split, offset, hit } = body
  const t = Math.max(0, body.sinceImpact)
  const [x0, y0, z0] = contact
  const scale = e.erosion ? 1 : Math.cbrt(Math.max(0.001, 1 - e.loss))
  const fraction = e.erosion
    ? (body.cells?.length ?? e.erosion.solid.length) / e.erosion.solid.length
    : Math.min(1, body.size[0] / (e.sx * scale))
  const density = Math.max(0, impact) * retained * Math.sqrt(fraction)
  const size = Math.cbrt(fraction) * Math.sqrt(retained)
  const origin = [
    e.x + offset[0] + (hit?.[0] ?? 0) / scale,
    e.y + offset[1] + (hit?.[1] ?? 0) / scale,
    e.z + offset[2] + (hit?.[2] ?? 0) / scale,
  ]
  const gravity = 9810
  for (let j = 0; j < (split ? 31 : 23); j++) {
    const key = (body.key ^ Math.imul(part + 217, 887) ^ Math.imul(j + 44, 50497)) >>> 0
    const emerge = smooth((density - hash(key + 33) * 0.57) / 0.16)
    if (!emerge) continue
    const r = (1.45 + 9.8 * hash(key + 12) ** 2.1) * size * emerge
    if (r < 0.6) continue
    const az = 6.283185 * hash(key + 1)
    const vy = (196 + 507 * hash(key + 2)) * (0.4 + 0.85 * impact)
    const speed = (93 + 605 * hash(key + 3)) * (0.49 + 0.77 * impact)
    let landing = (vy + Math.sqrt(vy * vy + 2 * gravity * Math.max(0, y0))) / gravity
    if (grid) {
      const ground = groundHeight(
        grid,
        x0 + Math.cos(az) * speed * landing,
        z0 + Math.sin(az) * speed * landing,
      )
      landing = (vy + Math.sqrt(vy * vy + 2 * gravity * Math.max(0, y0 - ground))) / gravity
    }
    // At rest the resolved bed already contains the deposited material.
    // Fade the last ballistic accents into it instead of leaving duplicates.
    const visible = grid?.sediment ? smooth(1 - (t - landing) / 0.14) : 1
    if (visible <= 0) continue
    const flight = Math.min(landing, t)
    const x = x0 + Math.cos(az) * speed * flight,
      z = z0 + Math.sin(az) * speed * flight
    const y = Math.max(
      0,
      y0 + vy * flight - 0.5 * gravity * flight * flight,
      groundHeight(grid, x, z) + (grid?.sediment ? 0 : Math.max(0, height(x / pitch, z / pitch) - 0.16)),
    )
    clast(out, x, z, y, r * visible, i + part * 65536, e, key, 0, origin)
  }
}

// Scatter only material removed from a particular cell, keeping the portion
// lost before detachment in the original footprint. For the later residue
// the rigid transform converts the same material point to its landing site.
function erosionDeposits(m, pitch, seed, years, retained) {
  const pieces = [],
    parent = []
  for (const bodies of [m.debrisHistory, m.bodies]) {
    if (!bodies) continue
    for (const body of bodies) {
      const e = m.elements[body.index]
      if (!e?.erosion) continue
      const byCell = (pieces[body.index] ??= new Array(e.erosion.solid.length))
      if (body.cells) for (const id of body.cells) byCell[id] = body
      else byCell.fill(body)
      const map = (parent[body.index] ??= new Map())
      map.set(body.part ?? 0, body)
    }
  }
  let total = 0,
    used = 0
  function deposit(x, z, share, vol, key, id, material) {
    if (share <= 0.00005) return
    const mass = vol * share
    // Outside the represented soil patch, do not pile everything up on
    // the last available texel. Individual grains still rest on the plane.
    if (Math.abs(x / pitch) < X - 2 && Math.abs(z / pitch) < Z - 2) {
      scatter(clay, x / pitch, z / pitch, mass)
      total += mass
    }
    if (hash(key + 17) >= 0.072 || used + 8 > chips.length) return
    const radius = pitch * (0.12 + 0.82 * hash(key + 39) ** 2) * Math.sqrt(share)
    if (radius < pitch * 0.054) return
    chips[used++] = x
    chips[used++] = z
    chips[used++] = radius
    chips[used++] = id
    chips[used++] = material[0]
    chips[used++] = material[1]
    chips[used++] = material[2]
    chips[used++] = key & 0x7fffff
  }
  for (const e of m.elements) {
    if (!e.erosion || e.kind !== 'brick' || !e.loss) continue
    const { nx, ny, nz, solid } = e.erosion
    const dx = e.sx / nx,
      dy = e.sy / ny,
      dz = e.sz / nz
    const volume = (0.25 * dx * dy * dz) / pitch ** 3
    const release = m.releases?.[e.id]
    const recent = release ? Math.exp(-0.00118 * Math.max(0, years - (release.years ?? 0))) : retained
    const lookup = pieces[e.id]
    const separated = !!(release || lookup || m.released?.[e.id])
    for (let i = 0; i < solid.length; i++) {
      const loss = 1 - solid[i]
      if (loss <= 0) continue
      const k = (seed ^ Math.imul(e.id + 11, 861371) ^ Math.imul(i + 73, 38557)) >>> 0
      const body = lookup?.[i]
      const prior = !separated
        ? loss
        : release?.solid
          ? Math.min(loss, 1 - release.solid[i])
          : loss * sat((release?.loss ?? body?.initialLoss ?? 0) / e.loss)
      local[0] = e.x + dx * ((i % nx) + 0.5) - e.sx / 2
      local[1] = e.y + dy * ((Math.floor(i / nx) % ny) + 0.5) - e.sy / 2
      local[2] = e.z + dz * (Math.floor(i / (nx * ny)) + 0.5) - e.sz / 2
      const angle = 6.283185 * hash(k + 3),
        r = pitch * (0.45 + 2.45 * hash(k + 47))
      const sx = Math.cos(angle) * r,
        sz = Math.sin(angle) * r
      if (prior > 0) {
        const reach = 0.13 * Math.max(0, local[1]) * hash(k + 43)
        const z = local[2] + Math.sign(local[2]) * reach
        deposit(local[0] + sx, z + sz, prior * retained, volume, k, e.id, local)
      }
      if (!body || loss <= prior) continue
      const point = (piece, share, key) => {
        if (!(share > 0)) return
        const [qx, qy, qz, qw] = piece.q
        const x = local[0] - e.x - piece.offset[0],
          y = local[1] - e.y - piece.offset[1]
        const z = local[2] - e.z - piece.offset[2]
        const a = 2 * (qy * z - qz * y),
          b = 2 * (qz * x - qx * z),
          c = 2 * (qx * y - qy * x)
        const u = piece.x + x + qw * a + qy * c - qz * b
        const v = piece.z + z + qw * c + qx * b - qy * a
        deposit(
          u + sx * 0.69,
          v + sz * 0.69,
          share * recent,
          volume,
          key,
          e.id + (piece.part || 0) * 65536,
          local,
        )
      }
      let fresh = loss - prior
      if (body.part && body.partedLoss > body.initialLoss && e.loss > body.initialLoss) {
        const earlier = parent[e.id].get(Math.floor((body.part - 1) / 2))
        if (earlier) {
          const share = fresh * sat((body.partedLoss - body.initialLoss) / (e.loss - body.initialLoss))
          point(earlier, share, k + 73)
          fresh -= share
        }
      }
      point(body, fresh, k + 37)
    }
  }
  return { total, used }
}

export function rubble(out, poses, m, wall, view, seed, frame, limit) {
  if (view.mode !== 'natural') return
  const grid = terrain(m)
  if (grid?.sediment && grid.base) {
    drawTalus(out, grid, frame.stats, seed, limit, m.brickCount > 0)
    if (view.cut === 'none')
      for (const body of poses)
        if (body.brick && body.contact && body.impact > 0 && body.sinceImpact < 1)
          impactSpray(out, body, grid.width / (grid.nx - 1), 1, grid)
    return
  }
  if (view.cut !== 'none') return
  foundation(out, grid, frame.stats)
  const pitch = wall ? 16.5 : 4.65,
    n = wall ? count : 865
  const years = frame.years ?? 0
  const redRetention = Math.exp(-0.00118 * years),
    paleRetention = Math.exp(-0.00238 * years)
  if (redRetention < 0.0005 && !wall) return
  clay.fill(0)
  sand.fill(0)
  // Use the immutable element count. Splitting one body must not reshuffle
  // the existing sediment of every other brick.
  const elements = m.elements.length
  const scatterRate = elements / n / pitch ** 3
  const localDebris = wall ? erosionDeposits(m, pitch, seed, years, redRetention) : null
  const plates = m.plates && m.groupCount ? new Map(m.plates.map((p) => [p.id, p])) : null
  let volume = localDebris?.total ?? 0
  for (let i = 0; i < n; i++) {
    const k = (seed ^ Math.imul(i + 1, 38873)) >>> 0
    const source = poses[i % elements]
    const { e, brick } = source
    const plaster = Boolean(m.coat && i % 5 === 0)
    const retained = brick && !plaster ? redRetention : paleRetention
    const loss = plaster ? frame.stats.plasterLoss * 0.43 : e.loss
    const amount = sat(loss) * retained
    const j = i * 4
    sites[j + 3] = 0
    if (e.erosion && !plaster) continue
    if (amount < 0.0005) continue
    const side = hash(k + 7) < 0.43 && !plaster ? -1 : 1
    const reach = hash(k + 5)
    const plate = plaster && plates ? plates.get(Math.floor(hash(k + 23) * m.groupCount)) : null
    if (plaster && plates && (!plate || !(plate.contact || plate.base))) continue
    const x = plate
      ? plate.x + (hash(k + 4) - 0.5) * plate.size[0]
      : e.x + (hash(k + 4) - 0.5) * (e.sx + pitch * 9)
    const z = plate
      ? plate.z + (reach - 0.5) * Math.max(...plate.size)
      : e.z + side * (e.sz * 0.35 + reach * reach * pitch * (9 + 6 * hash(k + 2)))
    const mass = amount * scatterRate * e.sx * e.sy * e.sz * (plaster ? 0.056 : brick ? 0.25 : 0.45)
    scatter(brick && !plaster ? clay : sand, x / pitch, z / pitch, mass)
    volume += mass
    sites[j] = x
    sites[j + 1] = z
    sites[j + 2] = plaster ? 2 : brick ? 0 : 1
    // Large fragments break down first. Use the same fixed positions so
    // the fine fraction remains in the gaps left by the former coarse one.
    sites[j + 3] =
      (0.12 + 1.49 * hash(k + 3) ** 2.23) *
      pitch *
      smooth((amount - hash(k + 2) * 0.34) / 0.13) *
      Math.sqrt(retained) *
      (brick ? 1 : 0.66)
  }
  const impacts = []
  for (const body of poses) {
    if (!body.brick || !body.contact || !(body.impact > 0)) continue
    const [x, y, z] = body.contact
    const area = body.size[0] * body.size[2]
    const landed = smooth((body.sinceImpact - Math.sqrt(Math.max(0, 2 * y) / 9810)) / 0.19)
    const amount = (landed * body.impact * area * redRetention * 0.83) / pitch ** 3
    scatter(clay, x / pitch, z / pitch, amount)
    volume += amount
    impacts.push(body)
  }
  if (volume < 0.025 && !impacts.length && !localDebris?.used) return
  if (volume >= 0.025) powder(out, pitch, seed, frame.stats, grid)
  else bed.fill(0)
  for (let i = 0; i < n; i++) {
    const j = i * 4,
      r = sites[j + 3]
    if (r < pitch * 0.065) continue
    const x = sites[j],
      z = sites[j + 1],
      { i: id, e } = poses[i % elements]
    clast(
      out,
      x,
      z,
      groundHeight(grid, x, z) + Math.max(0, height(x / pitch, z / pitch) - 0.16),
      r,
      id,
      e,
      seed ^ Math.imul(i + 1, 38873),
      sites[j + 2],
    )
  }
  if (localDebris)
    for (let j = 0; j < localDebris.used; j += 8) {
      const x = chips[j],
        z = chips[j + 1],
        id = chips[j + 3]
      local[0] = chips[j + 4]
      local[1] = chips[j + 5]
      local[2] = chips[j + 6]
      const y = groundHeight(grid, x, z) + Math.max(0, height(x / pitch, z / pitch) - 0.16)
      clast(out, x, z, y, chips[j + 2], id, m.elements[id % 65536], chips[j + 7], 0, local)
    }
  for (const body of impacts) impactSpray(out, body, pitch, redRetention, grid)
}
