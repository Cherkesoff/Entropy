// Erosion is evaluated in each original brick, independently of camera cuts.
// The fields of an interval start from its predecessor's actual residue.
// A new exposure changes subsequent rates, never material already removed.
const sat = (x) => Math.min(1, Math.max(0, x))
const smooth = (x) => sat(x) ** 2 * (3 - 2 * sat(x))
const WIDTH = 7,
  BINS = 257
const LIMIT = 50000

function material(layout, e, seed) {
  const nx = e.sx < 200 ? 7 : 14,
    ny = 5,
    nz = 8,
    size = nx * ny * nz
  let s = Math.imul(seed ^ (e.id + 1), 0x9e3779b1) >>> 0
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const weak = new Float32Array(size),
    edge = new Float32Array(size)
  const sides = new Uint8Array(size * 6)
  const patches = Array.from({ length: 5 }, () => ({
    x: rand() * nx,
    y: rand() * ny,
    z: rand() * nz,
    r: 0.09 + 0.16 * rand(),
    k: 0.6 + rand(),
  }))
  const p = 2 * Math.PI * rand(),
    q = 2 * Math.PI * rand()
  const above = new Int16Array(nx).fill(-1),
    below = above.slice()
  const cover = new Int16Array(nx * ny).fill(-1)
  const bricks = layout.elements.slice(0, layout.brickCount)
  const left = bricks.find((b) => b.row === e.row && b.col === e.col - 1)?.id ?? -1
  const right = bricks.find((b) => b.row === e.row && b.col === e.col + 1)?.id ?? -1
  function nearest(x, row) {
    let best = Infinity,
      id = -1
    for (const b of bricks)
      if (b.row === row) {
        const d = Math.abs(b.x - x) - b.sx / 2
        if (d < best) {
          best = d
          id = b.id
        }
      }
    return id
  }
  const front = layout.faces[0]
  for (let x = 0; x < nx; x++) {
    const u = e.x + ((x + 0.5) / nx - 0.5) * e.sx
    above[x] = nearest(u, e.row + 1)
    below[x] = nearest(u, e.row - 1)
    if (front)
      for (let y = 0; y < ny; y++) {
        const v = e.y + ((y + 0.5) / ny - 0.5) * e.sy
        const col = Math.floor((u / layout.width + 0.5) * front.nx)
        const row = Math.floor((v / layout.height) * front.ny)
        cover[x + nx * y] = front.cells[col + row * front.nx].group.id
      }
  }
  for (let z = 0, i = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++, i++) {
        const a = i * 6
        sides[a] = x
        sides[a + 1] = nx - 1 - x
        sides[a + 2] = y
        sides[a + 3] = ny - 1 - y
        sides[a + 4] = z
        sides[a + 5] = nz - 1 - z
        const rim = +(x === 0 || x === nx - 1) + +(y === 0 || y === ny - 1) + +(z === 0 || z === nz - 1)
        edge[i] = Math.max(0, rim - 1)
        // Spatially correlated patches, distinct flaws and weathered arrises.
        let local = 0.26 * Math.sin(0.61 * x + 0.44 * y + p) * Math.cos(0.64 * z + q)
        local += 0.28 * Math.sin(0.4 * x - 0.57 * y + 0.49 * z + q) + 0.23 * (rand() - 0.5)
        for (const d of patches)
          local += d.k * Math.exp(-d.r * ((x - d.x) ** 2 + (y - d.y) ** 2 + (z - d.z) ** 2))
        weak[i] = Math.exp(0.74 * local)
      }
  const neighbours = [...new Set([left, right, ...above, ...below])].filter((i) => i >= 0)
  const faceWeakness = new Float32Array(6)
  const counts = new Int32Array(6)
  for (let i = 0; i < size; i++)
    for (let j = 0; j < 6; j++)
      if (!sides[i * 6 + j]) {
        faceWeakness[j] += weak[i]
        counts[j]++
      }
  for (let j = 0; j < 6; j++) faceWeakness[j] = 0.8 + (0.2 * faceWeakness[j]) / counts[j]
  return { nx, ny, nz, size, sides, weak, edge, above, below, left, right, cover, neighbours, faceWeakness }
}

function surfaceState(m, e, env, start, falls, plates, rotations, coverFactor) {
  const free = falls[e.id] <= start
  let weights = null,
    cover = 0
  for (const v of rotations)
    if (v.years <= start) {
      weights = v.weights
      cover = v.cover ?? 0
    }
  const open = (id, value) => (free || id < 0 || falls[id] <= start ? value : 0.085)
  const wet = sat(env.moisture[e.id] + 0.23 * cover * env.ground),
    frost = sat(env.iceGrowth[e.id] / 3) * (1 - 0.58 * cover)
  const runoff = sat(env.rain / 1200),
    gust = sat(env.wind / 9)
  const faces = new Float32Array(6 * m.nx)
  let extra = 0
  for (let x = 0; x < m.nx; x++) {
    const down = m.below[x],
      up = m.above[x]
    const normal = [
      open(m.left, 0.82),
      open(m.right, 0.82),
      down < 0 && !free ? 0.45 + env.ground : open(down, 0.73),
      open(up, 1.48),
      0.83,
      1.12,
    ]
    const baseline = [
      m.left < 0 ? 0.82 : 0.085,
      m.right < 0 ? 0.82 : 0.085,
      down < 0 ? 0.45 + env.ground : 0.085,
      up < 0 ? 1.48 : 0.085,
      0.83,
      1.12,
    ]
    for (let f = 0; f < 6; f++) {
      const v = weights && Number.isFinite(weights[f]) ? Math.max(0, Math.min(2.5, weights[f])) : normal[f]
      faces[x * 6 + f] = v
      const area = f < 2 ? e.sy * e.sz : f < 4 ? e.sx * e.sz : e.sx * e.sy
      extra += area * Math.max(0, v - baseline[f]) * m.faceWeakness[f]
    }
  }
  const area = 2 * (e.sy * e.sz + e.sx * e.sz + e.sx * e.sy)
  // Diffusion through the mantle damps temperature cycles, while persistent
  // moisture retains part of the frost/salt dose. Only subsequent wear changes.
  const exposed = (extra / (area * m.nx)) * (0.18 + 0.19 * wet + 0.17 * runoff + 0.08 * gust)
  const multiplier = exposed * (1 - cover) - cover * (0.54 - 0.15 * wet - 0.11 * env.salt)
  const salt = env.salt * (0.5 + 0.5 * sat(env.cycling[e.id] / 55))
  return { faces, plates, start, wet, frost, runoff, salt, coverFactor, multiplier }
}

// Irrelevant neighbour movements and history boundaries that leave both
// climate and exposure unchanged must not restart a partly detached layer.
function equivalent(a, b, coating) {
  if (
    a.multiplier !== b.multiplier ||
    a.wet !== b.wet ||
    a.frost !== b.frost ||
    a.runoff !== b.runoff ||
    a.salt !== b.salt
  )
    return false
  for (const { id } of coating) if (a.start < a.plates[id] !== b.start < b.plates[id]) return false
  return a.faces.every((v, i) => v === b.faces[i])
}

function prepareFront(m, state, old) {
  const { nx, ny, size, sides, edge, weak } = m
  const { faces, wet, frost, runoff, salt, start, plates, coverFactor } = state.exposure
  const initial = old?.solid ?? new Float32Array(size).fill(1)
  const damage = old?.damage ?? new Float32Array(size)
  const rate = new Float32Array(size),
    moisture = new Float32Array(size)
  const rank = new Uint16Array(size),
    histogram = new Float64Array(BINS + WIDTH)
  for (let i = 0; i < size; i++) {
    const x = i % nx,
      plate = m.cover[i % (nx * ny)]
    let peak = 0,
      sum = 0,
      reach = Infinity
    for (let j = 0; j < 6; j++) {
      let f = faces[x * 6 + j]
      const d = sides[i * 6 + j]
      if (j === 5 && plate >= 0 && start < plates[plate]) f *= Math.max(0.14, 1 - 2.6 * coverFactor)
      const action = f / (1 + 0.88 * d + 0.43 * d * d)
      peak = Math.max(peak, action)
      sum += action
      reach = Math.min(reach, (0.62 + d) / (0.18 + f))
    }
    const skin = 0.7 * peak + 0.3 * sum
    const susceptibility = weak[i] * (1 + (0.18 + salt * 0.15) * edge[i])
    rate[i] = (0.19 + skin * (0.84 + 0.22 * frost + 0.18 * wet + 0.18 * salt)) * susceptibility
    moisture[i] = (0.48 + 0.52 * runoff) * (skin - 0.45) + 0.22 * (weak[i] - 1)
    // Tile the remaining volume by entry pressure. Finite-width bins model a
    // progressively disappearing surface layer instead of binary voxel cuts.
    const resistance = reach / (susceptibility * (1 + 0.38 * damage[i]))
    const bin = Math.min(BINS - 1, Math.round(73 * Math.log1p(resistance)))
    rank[i] = bin
    histogram[bin] += initial[i]
  }
  // Integral of all linear ramps. Invert it once per query, not per cell.
  const cumulative = new Float64Array(histogram.length)
  let active = 0
  for (let k = 1; k < histogram.length; k++) {
    active += histogram[k - 1] - (k > WIDTH ? histogram[k - 1 - WIDTH] : 0)
    cumulative[k] = cumulative[k - 1] + Math.max(0, active) / WIDTH
  }
  return { initial, damage, rate, moisture, rank, cumulative }
}

function readFront(m, state, age, loss, water, massOnly, t) {
  const { initial, damage: prior, rate, moisture, rank, cumulative } = state.front
  const demand = Math.max(0, loss - state.loss) * m.size
  let lo = 0,
    hi = cumulative.length - 1
  while (hi - lo > 1) {
    const j = (lo + hi) >>> 1
    if (cumulative[j] < demand) lo = j
    else hi = j
  }
  const span = cumulative[hi] - cumulative[lo]
  const pressure = loss >= 1 ? cumulative.length : lo + (span > 0 ? sat((demand - cumulative[lo]) / span) : 0)
  const increment = Math.max(0, age - state.age)
  const solid = new Float32Array(m.size)
  const damage = massOnly ? null : new Float32Array(m.size)
  const localWater = water == null ? null : new Float32Array(m.size)
  const mix = state.priorMoisture ? smooth(((t - state.start) * 365) / 2) : 1
  let sum = 0
  for (let i = 0; i < m.size; i++) {
    const retained = Math.fround(initial[i] * (1 - sat((pressure - rank[i]) / WIDTH)))
    solid[i] = retained
    if (damage) {
      const d = Math.max(1 - retained, 1 - (1 - prior[i]) * Math.exp(-1.35 * increment * rate[i]))
      damage[i] = d
      sum += damage[i]
    }
    if (localWater) {
      const factor = mix === 1 ? moisture[i] : moisture[i] * mix + state.priorMoisture[i] * (1 - mix)
      localWater[i] = sat(water + factor * water * (1 - water))
    }
  }
  return { nx: m.nx, ny: m.ny, nz: m.nz, solid, damage, water: localWater, meanDamage: sum / m.size }
}

// Compact interval histories are local to the climate plan. Inputs from the
// rigid solver may grow or be revised in place, so cache by relevant dates
// and actual face loads instead of by mutable array identity.
export function brickErosion(layout, seed, history, raw, protectedWear, lossAt, falls, detach, coverFactor) {
  const maps = [],
    cache = []
  function timeline(id, tracking) {
    const e = layout.elements[id]
    const m = (maps[id] ??= material(layout, e, seed))
    const brickYears = tracking?.brickYears ?? falls
    const plates = tracking?.plateYears ?? detach
    const rotations = tracking?.faces?.[id] ?? []
    const dates = [0, ...history.slice(1).map((s) => s.start), brickYears[id]]
    for (const j of m.neighbours) dates.push(brickYears[j])
    for (const g of e.coating) dates.push(plates[g.id])
    for (const v of rotations) dates.push(v.years)
    const key =
      dates.join(',') + '/' + rotations.map((v) => v.weights.join(',') + '@' + (v.cover ?? 0)).join(';')
    const options = (cache[id] ??= new Map())
    if (options.has(key)) return options.get(key)
    const plateYears = plates.slice()
    const boundaries = [...new Set(dates.filter((v) => v >= 0 && v <= LIMIT))].sort((a, b) => a - b)
    const states = []
    for (let i = 0; i < boundaries.length; i++) {
      const t = boundaries[i]
      const base = raw(t, id)
      const prev = states.at(-1)
      let j = history.length - 1
      while (j > 0 && history[j].start > t) j--
      const exposure = surfaceState(
        m,
        e,
        history[j].surface,
        t,
        brickYears,
        plateYears,
        rotations,
        coverFactor,
      )
      if (prev && equivalent(prev.exposure, exposure, e.coating)) continue
      const added = prev ? prev.added + (base - prev.base) * prev.exposure.multiplier : 0
      const age = protectedWear(t, e, plateYears) + added
      states.push({ start: t, base, exposure, age, loss: lossAt(age), added, front: null })
    }
    function index(t) {
      let j = states.length - 1
      while (j > 0 && states[j].start > t) j--
      return j
    }
    function wear(t) {
      const state = states[index(t)]
      return (
        protectedWear(t, e, plateYears) + state.added + (raw(t, id) - state.base) * state.exposure.multiplier
      )
    }
    function field(t, water, massOnly = false) {
      const j = index(t)
      for (let k = 0; k <= j; k++) {
        const state = states[k]
        if (state.front) continue
        const prior = states[k - 1]
        const previous = k ? readFront(m, prior, state.age, state.loss, null, false, state.start) : null
        if (k) {
          const mix = prior.priorMoisture ? smooth(((state.start - prior.start) * 365) / 2) : 1
          state.priorMoisture =
            mix === 1
              ? prior.front.moisture
              : prior.front.moisture.map((v, j) => v * mix + prior.priorMoisture[j] * (1 - mix))
        }
        state.front = prepareFront(m, state, previous)
      }
      const age = wear(t)
      return readFront(m, states[j], age, lossAt(age), water, massOnly, t)
    }
    const record = { wear, field }
    if (options.size >= 3) options.delete(options.keys().next().value)
    options.set(key, record)
    return record
  }
  function erosionAt(id, t, tracking) {
    return timeline(id, tracking).field(t)
  }
  function weakeningDate(id, after, tracking, predicate) {
    if (after > LIMIT) return Infinity
    const record = timeline(id, tracking)
    const test = (t) => predicate(record.field(t))
    if (test(after)) return after
    if (!test(LIMIT)) return Infinity
    let lo = after,
      hi = LIMIT
    while (hi - lo > 1e-10) {
      const mid = (lo + hi) / 2
      if (test(mid)) hi = mid
      else lo = mid
    }
    return hi
  }
  return { timeline, erosionAt, weakeningDate }
}
