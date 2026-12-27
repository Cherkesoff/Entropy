import { addTalus, advanceTalus, createTalus, readTalus } from './talus.js'
import { bedSnapshot, readBed } from './wallBed.js'
import { originalMass, coatingCellMass } from './wallMass.js'
import { brickPose } from './masonryMotion.js'
import { cellBoxes } from './erosionShape.js'
import { hash, sat } from './masonryBlocks.js'

function climate(c) {
  const temp = (c.min + c.max) / 2
  const wet = sat((0.44 * c.humidity) / 100 + (0.56 * c.rain) / (c.rain + 245 + 6 * Math.max(0, temp)))
  const grass = c.ground === 'grass' ? sat(1.7 * wet) : 0
  return { rain: c.rain, wind: c.wind, ground: c.ground, wet, grass, temp }
}

// One world transform per fragment. A cell of the original brick belongs to
// exactly one detached part, even after an impact splits that part again.
function transform(p) {
  const [x, y, z, w] = p.q
  const m = [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ]
  const [u, v, r] = p.offset
  return {
    m,
    x: p.x - m[0] * u - m[1] * v - m[2] * r,
    y: p.y - m[3] * u - m[4] * v - m[5] * r,
    z: p.z - m[6] * u - m[7] * v - m[8] * r,
  }
}

function occupants(state, m, prior, tracking, years) {
  const owners = [],
    plates = []
  for (const b of prior) {
    if (b.type === 'plate') {
      plates[b.id] = b
      continue
    }
    const a = (owners[b.index] ??= new Array(m.elements[b.index].erosion.solid.length))
    const p = transform(b)
    if (b.cells) for (const j of b.cells) a[j] = p
    else a.fill(p)
  }
  const { nx, nz, pitch } = state
  const low = new Float32Array(nx * nz).fill(Infinity)
  const high = new Float32Array(nx * nz)
  function footprint(x, z, rx, rz, a, b) {
    const u = x / pitch + (nx - 1) / 2,
      v = z / pitch + (nz - 1) / 2
    const l = Math.max(1, Math.ceil(u - rx / pitch)),
      r = Math.min(nx - 2, Math.floor(u + rx / pitch))
    const end = Math.min(nz - 2, Math.floor(v + rz / pitch))
    for (let j = Math.max(1, Math.ceil(v - rz / pitch)); j <= end; j++)
      for (let i = l + nx * j; i <= r + nx * j; i++) {
        low[i] = Math.min(low[i], a)
        high[i] = Math.max(high[i], b)
      }
  }
  const { base, last, lost, solids } = state
  for (const e of m.elements) {
    const delta = Math.max(0, e.loss - lost[e.id])
    const kg = originalMass(e, m.mortar) * delta
    lost[e.id] = Math.max(lost[e.id], e.loss)
    const key = m.seed ^ Math.imul(e.id + 1, 26849)
    if (!e.erosion && e.kind === 'brick') {
      // The core under the five plaster panels recedes around a fixed
      // centreline. Project ceramic loss onto its changing perimeter.
      const factor = Math.cbrt(Math.max(0, 1 - e.loss))
      const rx = (e.sx * factor) / 2,
        rz = (e.sz * factor) / 2
      if (factor > 0) footprint(e.x, e.z, rx, rz, 0, e.sy * factor)
      if (kg > 0)
        for (let j = 0; j < 196; j++) {
          const k = key ^ Math.imul(j + 1, 87911)
          const side = hash(k) < e.sx / (e.sx + e.sz)
          const offset = hash(k + 1) * 2 - 1,
            sign = hash(k + 2) < 0.5 ? 1 : -1
          const drift = pitch * (0.6 + 4 * hash(k + 3) ** 2)
          const x = side ? rx * offset : sign * (rx + drift)
          const z = side ? sign * (rz + drift) : rz * offset
          addTalus(state.t, x + e.x, z + e.z, kg / 196, 'brick')
        }
      continue
    }
    if (!e.erosion) {
      // Mortar grains fall down either face of the joint. Bed joints span
      // the full overlap, head joints are concentrated at the vertical seam.
      if (kg > 0) {
        // Stratify the strip on both sides. A full bed joint must not
        // put hundreds of grams at a handful of repeated landing points.
        const n = Math.max(12, Math.ceil(e.sx / pitch) * 3)
        const bands = 12
        const height = Math.max(0, e.y - (e.drop || 0))
        const flight = Math.sqrt((2 * height) / 9810)
        if (state.arrivals && kg > 1e-8) {
          const owner = m.elements[e.owners[0]]
          let start = Infinity
          for (const j of [...e.owners, ...owner.contacts.map((x) => x.id)]) {
            const date = tracking.brickYears[j]
            if (date >= state.impactStart && date <= years) start = Math.min(start, date)
          }
          state.arrivals.push({ kg, flight, start: Number.isFinite(start) ? start : state.impactStart })
        }
        const reach = 2 * pitch + flight * 740
        const bias = 0.32 + 0.36 * hash(key + 9)
        for (let i = 0; i < n; i++) {
          const s = key ^ Math.imul(i + 1, 67979)
          for (let b = 0; b < bands; b++) {
            const k = s ^ Math.imul(b + 1, 17431)
            const travel = 8 + reach * ((b + hash(k + 31)) / bands) ** 1.25
            const x = e.x + e.sx * ((i + 0.5) / n - 0.5)
            const z = m.depth / 2 + travel
            const amount = kg / (n * bands)
            addTalus(state.t, x + travel * (hash(k) - 0.5), z, amount * bias, 'mortar')
            addTalus(state.t, x + travel * (hash(k + 1) - 0.5), -z, amount * (1 - bias), 'mortar')
          }
        }
      }
      continue
    }
    const { nx: cols, ny: rows, nz: layers, solid } = e.erosion
    const previous = solids[e.id]
    const boxes = cellBoxes(e)
    const poses = owners[e.id]
    const fixed = tracking.brickYears[e.id] > years
    const original = transform(brickPose(e, e.id, m.seed, true))
    let released = 0
    if (kg > 0)
      for (let i = 0; i < solid.length; i++) released += Math.max(0, (previous?.[i] ?? 1) - solid[i])
    for (let i = 0; i < solid.length; i++) {
      const p = poses?.[i] ?? original
      const a = p.m
      const removed = (previous?.[i] ?? 1) - solid[i]
      if (kg > 0 && removed > 0) {
        const dx = e.sx * (((i % cols) + 0.5) / cols - 0.5)
        const dy = e.sy * (((Math.floor(i / cols) % rows) + 0.5) / rows - 0.5)
        const dz = e.sz * ((Math.floor(i / (cols * rows)) + 0.5) / layers - 0.5)
        const x = p.x + a[0] * dx + a[1] * dy + a[2] * dz
        const y = p.y + a[3] * dx + a[4] * dy + a[5] * dz
        const z = p.z + a[6] * dx + a[7] * dy + a[8] * dz
        const s = key ^ Math.imul(i + 1, 46171)
        // The fall time controls lateral dispersion. After detachment use
        // the rotated cell itself, never the vanished original wall line.
        const r = (8 + 4.3 * Math.sqrt(Math.max(0, y))) * hash(s)
        const theta = 2 * Math.PI * hash(s + 1)
        const u = fixed ? Math.sign(dz) * (m.depth / 2 + 8 + r * hash(s + 2)) : z + Math.sin(theta) * r
        addTalus(state.t, x + Math.cos(theta) * r, u, (kg * removed) / released, 'brick')
      }
      if (solid[i] < 0.04 || (!fixed && !poses?.[i])) continue
      const j = i * 6,
        dx = boxes[j],
        dy = boxes[j + 1],
        dz = boxes[j + 2]
      const x = p.x + a[0] * dx + a[1] * dy + a[2] * dz
      const y = p.y + a[3] * dx + a[4] * dy + a[5] * dz
      const z = p.z + a[6] * dx + a[7] * dy + a[8] * dz
      const hx = boxes[j + 3],
        hy = boxes[j + 4],
        hz = boxes[j + 5]
      const rx = Math.abs(a[0]) * hx + Math.abs(a[1]) * hy + Math.abs(a[2]) * hz
      const ry = Math.abs(a[3]) * hx + Math.abs(a[4]) * hy + Math.abs(a[5]) * hz
      const rz = Math.abs(a[6]) * hx + Math.abs(a[7]) * hy + Math.abs(a[8]) * hz
      footprint(x, z, rx, rz, y - ry, y + ry)
    }
    if (kg > 0 && !released) addTalus(state.t, e.x, e.z, kg, 'brick')
    solids[e.id] = solid
  }
  for (const [face, c] of Object.entries(m.coats)) {
    const mass = coatingCellMass(m, face)
    const past = (state.coating[face] ??= new Float32Array(c.loss.length))
    for (let i = 0; i < c.loss.length; i++) {
      const amount = (c.loss[i] - past[i]) * mass
      past[i] = c.loss[i]
      if (amount <= 0) continue
      const p = plates[c.groupId[i]],
        k = m.seed ^ Math.imul(i + 1, 14753)
      const u = ((i % c.nx) + 0.5) / c.nx - 0.5,
        v = (Math.floor(i / c.nx) + 0.5) / c.ny - 0.5
      const side = face === 'left' || face === 'right'
      const sign = face === 'left' || face === 'back' ? -1 : 1
      const drift = ((14 + 63 * hash(k + 2)) * pitch) / 16.5
      const x = p?.x ?? (side ? sign * (m.width / 2 + drift) : m.width * u)
      const z = p?.z ?? (side ? m.depth * u : face === 'top' ? m.depth * v : sign * (m.depth / 2 + drift))
      const spread = (24 * pitch) / 16.5
      addTalus(state.t, x + spread * (hash(k) - 0.5), z + spread * (hash(k + 1) - 0.5), amount, 'plaster')
    }
  }
  const trapped = new Float32Array(low.length),
    obstacle = new Float32Array(low.length)
  for (let i = 0; i < low.length; i++) {
    const floor = base[i] + (last?.mixedDepth?.[i] ?? 0)
    const depth = last?.depth[i] ?? 0
    if (low[i] > floor + depth + 7) continue
    const bottom = Math.max(0, low[i] - floor)
    trapped[i] = Math.min(depth, bottom)
    obstacle[i] = Math.max(0, high[i] - floor - bottom)
  }
  return { trapped, obstacle }
}

export function wallHistory(run, initial, tracking) {
  const { nx, nz, width } = initial.ground
  const pitch = width / (nx - 1)
  const beds = []
  const state = {
    nx,
    nz,
    pitch,
    t: createTalus(nx, nz, pitch),
    lost: new Float64Array(initial.elements.length),
    coating: {},
    solids: [],
  }
  let time = 0
  function deposit(f, prior) {
    const m = f.masonry
    state.base = m.ground.heights
    const { trapped, obstacle } = occupants(state, m, prior, tracking, f.years)
    const c = run.at((f.years + time) / 2).config
    advanceTalus(state.t, f.years - time, climate(c), state.base, obstacle, trapped)
    const snapshot = (state.last = readTalus(state.t))
    beds.push(bedSnapshot(f.years, m, snapshot, obstacle, trapped))
    time = f.years
  }
  function sample(t, prior) {
    const s = run.at(t)
    deposit(s.model.sample(t, s.dose, s.start, null, tracking), prior)
  }
  deposit({ years: 0, masonry: initial }, [])
  // A contact event terminates a transport interval. In between, resolve
  // early mortar weathering and late incorporation on a widening time grid.
  // Never apply tomorrow's climate to a layer laid down before a branch.
  function advance(f, prior) {
    const next = f.years
    while (time < next) {
      const dt = 9 + time * (time > 1150 ? 0.25 : 0.081)
      const change = run.history.find((s) => s.start > time)?.start ?? Infinity
      const end = Math.min(next, time + dt, change)
      if (end === next) deposit(f, prior)
      else sample(end, prior)
    }
    readBed(f, beds, f.years, false)
  }
  function afterImpact(clip, prior) {
    if (!clip.events.some((e) => e.type === 'release')) return
    const end = clip.years + clip.duration
    if (end > time) {
      state.arrivals = []
      state.impactStart = clip.years
      sample(end, prior)
      beds.at(-1).arrivals = state.arrivals
      state.arrivals = null
    }
  }
  function finish(prior) {
    if (time >= 50000) return
    const s = run.at(50000)
    advance(s.model.sample(50000, s.dose, s.start, null, tracking), prior)
  }
  return { advance, afterImpact, finish, beds }
}
