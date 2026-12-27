import { wallInventory } from './wallMass.js'

// Min-plus distance transform on the eight-neighbour grid. A single
// interpolated terrain column must not jack up a body resting in a pocket
// next to it. Only the contact envelope is reduced, never the dry stock.
function envelope(h, nx, pitch) {
  const edge = pitch * 0.9,
    diag = Math.SQRT2 * edge
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : -1
    const inc = step * nx
    for (let i = step > 0 ? nx + 1 : h.length - nx - 2; i > nx && i < h.length - nx - 1; i += step) {
      if (!(i % nx) || !((i + 1) % nx)) continue
      h[i] = Math.min(
        h[i],
        h[i - step] + edge,
        h[i - inc] + edge,
        h[i - inc - 1] + diag,
        h[i - inc + 1] + diag,
      )
    }
  }
}

// The solver stores column averages. The drawing mesh samples vertices.
// When a brick rolls away the now visible edge of a formerly supported
// face must not become a one-triangle vertical needle. Reconstruct the
// loose surface with local volume exchanges, keeping its composition and
// the original bearing surface. Do not feed this display back into wear.
function reconstruct(nx, pitch, base, support, depth, clay, coarse, soil, trapped) {
  const edge = pitch * 1.25
  for (let pass = 0; pass < 14; pass++) {
    const dir = pass & 1 ? -1 : 1
    let largest = 0
    for (let i = dir === 1 ? nx + 1 : depth.length - nx - 2; i > nx && i < depth.length - nx - 1; i += dir) {
      if (depth[i] <= 0.01 || !(i % nx) || !((i + 1) % nx)) continue
      const h = base[i] + depth[i]
      let j = i,
        limit = h - edge
      for (let d = 0; d < 4; d++) {
        const k = i + (d === 0 ? dir : d === 1 ? -dir : d === 2 ? nx : -nx)
        const receiver = base[k] + depth[k]
        if (receiver >= limit || k < nx || k >= depth.length - nx || !(k % nx) || !((k + 1) % nx)) continue
        j = k
        limit = receiver
      }
      if (j === i) continue
      const transfer = Math.min(h - support[i], (h - limit - edge) * 0.63)
      if (transfer <= 0.01) continue
      const share = transfer / (depth[j] + transfer)
      clay[j] += share * (clay[i] - clay[j])
      coarse[j] += share * (coarse[i] - coarse[j])
      soil[j] += share * (soil[i] - soil[j])
      depth[i] -= transfer
      depth[j] += transfer
      trapped[i] = Math.min(depth[i], trapped[i])
      largest = Math.max(largest, transfer)
    }
    if (largest < 0.05) break
  }
}

// Immutable worker snapshots. A second playback, a rewind and a direct URL
// seek all use the same material budget, independent of display frame rate.
export function bedSnapshot(years, m, sediment, obstacle, trapped) {
  const { initial, released } = wallInventory(m)
  const { depth, clay, soil, coarse, kg, buried, wind, water, escaped } = sediment
  const n = depth.length
  // Preserve actual layer thickness in Float32. Fractions only drive shading.
  const data = new Uint8Array(3 * n)
  const solids = new Uint16Array(2 * n)
  for (let i = 0; i < n; i++) {
    data[i] = Math.round(255 * clay[i])
    data[i + n] = Math.round(255 * soil[i])
    data[i + 2 * n] = Math.round(255 * coarse[i])
    solids[i] = Math.round(64 * Math.min(trapped[i], depth[i]))
    solids[i + n] = Math.round(64 * obstacle[i])
  }
  const mixed = Uint16Array.from(sediment.mixedDepth ?? new Float32Array(n), (v) => Math.round(64 * v))
  return { years, initial, released, kg, buried, wind, water, escaped, depth, data, solids, mixed }
}

// The terrain solver writes the next equilibrium at the end of an
// impact. Keep the mechanical dates intact and schedule the slower
// passage of grains only after all rigid-body solves have finished.
const YEAR = 365 * 86400
export function scheduleRunout(beds, clips) {
  if (!beds?.length) return
  const ends = new Map(clips.map((c) => [c.years + c.duration, c]))
  const snapshots = new Map(beds.map((b) => [b.years, b]))
  for (let i = 1; i < beds.length; i++) {
    const a = beds[i - 1],
      b = beds[i]
    const clip = ends.get(b.years)
    if (!clip || a.years !== clip.years) continue
    let relief = 0
    for (let k = 0; k < a.depth.length; k++) relief = Math.max(relief, Math.abs(a.depth[k] - b.depth[k]))
    const start = a.settled ?? a.years
    // Characteristic fall time in mm, with a runout factor for repeated
    // contacts on the slope. A local displacement can occur at zero
    // added mass. A short solver window must not speed up that process.
    const travel = 5 * Math.sqrt((2 * relief) / 9810)
    let end = Math.max(b.years, start + Math.max(0.1, travel) / YEAR)
    for (const grain of b.arrivals ?? []) {
      const arrival = Math.max(start, grain.start + grain.flight / YEAR)
      end = Math.max(end, arrival + Math.max(0.14 + grain.flight, travel) / YEAR)
    }
    b.transport = travel
    b.settled = end
  }
  // Cascades may start a second solve before the first dust settles.
  // Reserve the tail at the end of the chain, never delay another hit.
  for (let i = beds.length - 2; i > 0; i--) {
    const b = beds[i]
    if (b.settled == null) continue
    const next = beds[i + 1]
    const latest =
      next.settled == null
        ? next.years
        : next.settled - Math.min(next.years - b.years, Math.max(0.1, next.transport) / YEAR)
    b.settled = Math.max(b.years, Math.min(b.settled, latest))
  }
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i],
      end = c.years + c.duration
    const bed = snapshots.get(end)
    if (!bed?.settled || bed.settled <= end) continue
    const stop = Math.min(bed.settled, clips[i + 1]?.years ?? Infinity)
    if (stop <= end) continue
    c.motionSeconds = c.seconds
    c.duration = stop - c.years
    c.seconds = c.duration * YEAR
  }
}

// Reconstruct endpoints once, then exchange the same fraction of each
// column's volume. Choosing a new downhill neighbour every displayed
// frame made the surface snap when two neighbours exchanged rank.
const views = new WeakMap()
function endpoint(cache, s, g) {
  let view = cache.get(s)
  if (view && view.terrain.every((x, i) => x === g.heights[i])) return view
  const grid = { nx: g.nx, nz: g.nz, width: g.width, depth: g.depth, amplitude: 0, heights: g.heights }
  const frame = { years: s.years, masonry: { ground: grid }, stats: {} }
  sampleLayer(frame, s, s, s.years, true, s)
  view = { ...grid.sediment, base: grid.base, support: grid.heights, terrain: g.heights }
  if (cache.size >= 2) cache.delete(cache.keys().next().value)
  cache.set(s, view)
  return view
}
function runout(f, beds, a, b, moment) {
  const m = f.masonry,
    g = m.ground
  const { initial, released } = wallInventory(m)
  const start = a.settled ?? a.years
  const end = b.settled
  const elapsed = (moment - start) * YEAR
  const span = b.released - a.released
  const sat = (x) => Math.max(0, Math.min(1, x))
  const smooth = (x) => x * x * (3 - 2 * x)
  // For displacement of old stock use elapsed time. The difference in
  // two almost identical masses is not a clock.
  let u = smooth(sat((moment - start) / (end - start)))
  let inFlight = 0
  if (b.arrivals?.length && span > 1e-8) {
    let total = 0,
      landed = 0
    for (const { start: date, flight, kg } of b.arrivals) {
      const release = Math.max(0, (date - start) * YEAR)
      const available = (end - start) * YEAR - release
      const arrival =
        release + Math.min(0.65 * available, Math.max(0, (date - start) * YEAR + flight - release))
      const spread = Math.min(Math.max(0.14 + flight, b.transport), (end - start) * YEAR - arrival)
      total += kg
      landed += kg * smooth(sat((elapsed - arrival) / Math.max(1e-9, spread)))
    }
    u = Math.min(landed / total, sat((released - a.released) / span))
    inFlight = Math.max(0, released - a.released - u * span)
  }
  const v = 1 - u
  const blend = (k) => a[k] * v + b[k] * u
  const amount = blend('released')
  const ratio = amount > 0 ? (released - inFlight) / amount : 1
  let cache = views.get(beds)
  if (!cache) views.set(beds, (cache = new Map()))
  const p = endpoint(cache, a, g),
    q = endpoint(cache, b, g)
  const n = g.heights.length
  const array = () => new Float32Array(n)
  const depth = array(),
    clay = array(),
    soil = array(),
    coarse = array(),
    obstacle = array(),
    trapped = array(),
    mixedDepth = array()
  const base = array(),
    support = array()
  let peak = 0,
    litres = 0
  for (let i = 0; i < n; i++) {
    const da = p.depth[i] * v,
      db = q.depth[i] * u,
      h = (depth[i] = (da + db) * ratio)
    const fraction = da + db ? db / (da + db) : u
    clay[i] = p.clay[i] * (1 - fraction) + q.clay[i] * fraction
    coarse[i] = p.coarse[i] * (1 - fraction) + q.coarse[i] * fraction
    soil[i] = p.soil[i] * v + q.soil[i] * u
    obstacle[i] = p.obstacle[i] * v + q.obstacle[i] * u
    trapped[i] = Math.min(h, (p.trapped[i] * v + q.trapped[i] * u) * ratio)
    mixedDepth[i] = (p.mixedDepth[i] * v + q.mixedDepth[i] * u) * ratio
    base[i] = g.heights[i] + mixedDepth[i]
    support[i] = Math.max(base[i], Math.min(base[i] + h, p.support[i] * v + q.support[i] * u))
    g.amplitude = Math.max(g.amplitude, support[i])
    peak = Math.max(peak, h)
    litres += h
  }
  g.base = base
  g.heights = support
  g.sediment = { depth, clay, soil, coarse, obstacle, trapped, mixedDepth }
  const area = (g.width / (g.nx - 1)) * (g.depth / (g.nz - 1))
  const mass = (k) => blend(k) * ratio
  f.stats.rubble = {
    single: m.width < 400,
    initial,
    intact: initial - released,
    kg: mass('kg') + inFlight,
    inFlight,
    buried: mass('buried'),
    wind: mass('wind'),
    water: mass('water'),
    escaped: mass('escaped'),
    peak,
    litres: litres * area * 1e-6,
  }
}

export function readBed(f, beds, moment = f.years, draw = true) {
  if (!beds?.length) return
  const when = (s) => (draw ? (s.settled ?? s.years) : s.years)
  const right = beds.findIndex((s) => when(s) >= moment)
  const b = beds[right < 0 ? beds.length - 1 : right]
  const a = right <= 0 || when(b) === moment ? b : beds[right - 1]
  if (draw && a !== b && b.settled != null) return runout(f, beds, a, b, moment)
  sampleLayer(f, a, b, moment, draw, wallInventory(f.masonry))
}

function sampleLayer(f, a, b, moment, draw, { initial, released }) {
  const m = f.masonry,
    g = m.ground
  // Follow the actual mass released, including the rapid loss of bed joints
  // during a fall. Once weathering stops only the transport clock advances.
  const span = b.released - a.released
  let u =
    a === b
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            span > 1e-8 ? (released - a.released) / span : (moment - a.years) / (b.years - a.years),
          ),
        )
  // During a break the joint loses cohesion before its grains land.
  // Limit deposition by both the released stock and the fall/runout
  // clock. The mobile remainder is part of the detached dry mass.
  let inFlight = 0
  if (a !== b && b.arrivals?.length && span > 1e-8) {
    let total = 0,
      arrived = 0
    for (const { start, flight, kg } of b.arrivals) {
      const duration = (b.years - start) * 31536000
      const delay = Math.min(0.65 * duration, flight)
      const spread = Math.min(duration - delay, 0.14 + flight)
      const s = Math.min(1, Math.max(0, ((moment - start) * 31536000 - delay) / Math.max(1e-9, spread)))
      total += kg
      arrived += kg * s * s * (3 - 2 * s)
    }
    u = Math.min(u, arrived / total)
    inFlight = Math.max(0, released - a.released - u * span)
  }
  const v = 1 - u
  const blend = (key) => v * a[key] + u * b[key]
  const amount = blend('released')
  const ratio = amount > 0 ? (released - inFlight) / amount : 1
  const n = g.heights.length
  const array = () => new Float32Array(n)
  const depth = array(),
    clay = array(),
    soil = array(),
    coarse = array(),
    obstacle = array(),
    trapped = array()
  const terrain = g.heights,
    mixedDepth = array()
  const base = (g.base = array())
  const support = (g.heights = array())
  let peak = 0,
    litres = 0
  for (let i = 0; i < n; i++) {
    const da = a.depth[i] * v,
      db = b.depth[i] * u
    const h = (depth[i] = (da + db) * ratio)
    mixedDepth[i] = ((v * a.mixed[i] + u * b.mixed[i]) * ratio) / 64
    base[i] = terrain[i] + mixedDepth[i]
    const fraction = da + db > 0 ? db / (da + db) : u
    const w = 1 - fraction
    clay[i] = (a.data[i] * w + b.data[i] * fraction) / 255
    soil[i] = (a.data[i + n] * v + b.data[i + n] * u) / 255
    coarse[i] = (a.data[i + 2 * n] * w + b.data[i + 2 * n] * fraction) / 255
    const low = (trapped[i] = Math.min(h, (a.solids[i] * v + b.solids[i] * u) / 64))
    const ha = a.solids[i + n] ? a.solids[i] / 64 : a.depth[i]
    const hb = b.solids[i + n] ? b.solids[i] / 64 : b.depth[i]
    support[i] = base[i] + Math.min(h, (ha * v + hb * u) * ratio)
    // Only expose a top cap where grains cover the obstacle. A high brick
    // with an empty top is already drawn and collides via its own mesh.
    if (h - low > 0.6) {
      const oa = a.depth[i] - a.solids[i] / 64 > 0.6 ? a.solids[i + n] / 64 : 0
      const ob = b.depth[i] - b.solids[i] / 64 > 0.6 ? b.solids[i + n] / 64 : 0
      obstacle[i] = oa * w + ob * fraction
    }
    litres += h
  }
  const pitch = g.width / (g.nx - 1)
  envelope(support, g.nx, pitch)
  for (let i = 0; i < n; i++) support[i] = Math.max(base[i], support[i])
  if (draw) reconstruct(g.nx, pitch, base, support, depth, clay, coarse, soil, trapped)
  const skin = array()
  for (let i = 0; i < n; i++) skin[i] = base[i] + depth[i] + obstacle[i]
  envelope(skin, g.nx, pitch)
  let max = 0
  for (let i = 0; i < n; i++) {
    // Near a changing or falling stack an interpolated sliver cannot
    // carry a sheet of sediment all the way up to the roof of the wall.
    // A genuine buried solid still displaces the continuous mantle.
    if (obstacle[i] > 0) obstacle[i] = Math.max(0, Math.min(obstacle[i], skin[i] - base[i] - depth[i]))
    peak = Math.max(peak, depth[i])
    max = Math.max(max, support[i])
  }
  g.amplitude = Math.max(g.amplitude, max)
  g.sediment = { depth, clay, soil, coarse, obstacle, trapped, mixedDepth }
  const area = (g.width / (g.nx - 1)) * (g.depth / (g.nz - 1))
  const mass = (key) => blend(key) * ratio
  f.stats.rubble = {
    single: m.width < 400,
    initial,
    intact: initial - released,
    kg: mass('kg') + inFlight,
    inFlight,
    buried: mass('buried'),
    wind: mass('wind'),
    water: mass('water'),
    escaped: mass('escaped'),
    peak,
    litres: litres * area * 1e-6,
  }
}
