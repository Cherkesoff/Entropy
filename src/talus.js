// Wall-scale dry mass budget. Each interior sample owns pitch² mm².
// The outer ring is an open boundary. Coordinates and heights are in mm.
const sat = (v) => Math.min(1, Math.max(0, v))
const fraction = (rate) => -Math.expm1(-rate)
// Columns hold kg of [clay chips, grit, dust, pale chips, grit, dust].
// The last two slots are tracers (looseness and maturity times mass).
const WIDTH = 8
const mix = {
  brick: [0.59, 0.34, 0.07],
  mortar: [0.14, 0.64, 0.22],
  plaster: [0.21, 0.54, 0.25],
}

export function createTalus(nx, nz, pitch) {
  const n = nx * nz
  const ring = new Uint8Array(n)
  for (let i = 0; i < n; i++) ring[i] = i < nx || i >= n - nx || !(i % nx) || i % nx === nx - 1
  return {
    nx,
    nz,
    pitch,
    ring,
    closed: new Uint8Array(n),
    flood: new Int32Array(n),
    columns: new Float64Array(n * WIDTH),
    added: new Float64Array(n * WIDTH),
    flow: new Float64Array(n * WIDTH),
    depth: new Float64Array(n),
    incorporated: new Float64Array(n),
    mixed: new Float64Array(n),
    soilFlow: new Float64Array(n),
    exposed: new Float64Array(n),
    level: new Float64Array(n),
    buried: 0,
    escaped: 0,
    wind: 0,
    water: 0,
    pending: false,
  }
}

export function addTalus(t, x, z, kg, material) {
  if (!(kg > 0)) return
  const { nx, nz, pitch, added, ring } = t
  const u = x / pitch + (nx - 1) / 2,
    v = z / pitch + (nz - 1) / 2
  if (u <= 0 || u >= nx - 1 || v <= 0 || v >= nz - 1) {
    t.escaped += kg
    return
  }
  const ix = Math.floor(u),
    iz = Math.floor(v)
  const ratios = mix[material]
  for (let dz = 0; dz < 2; dz++)
    for (let dx = 0; dx < 2; dx++) {
      const m = kg * (dx ? u - ix : 1 - (u - ix)) * (dz ? v - iz : 1 - (v - iz))
      const i = ix + dx + nx * (iz + dz)
      if (ring[i]) {
        t.escaped += m
        continue
      }
      const k = i * WIDTH,
        a = material === 'brick' ? k : k + 3
      added[a] += ratios[0] * m
      added[a + 1] += ratios[1] * m
      added[a + 2] += ratios[2] * m
      added[k + 6] += m
      t.pending = true
    }
}

function mass(c, k) {
  return c[k] + c[k + 1] + c[k + 2] + c[k + 3] + c[k + 4] + c[k + 5]
}

function levels(t, base, obstacles) {
  const { columns: c, depth, level, pitch } = t
  const scale = 1e9 / (pitch * pitch)
  for (let i = 0; i < depth.length; i++) {
    const k = i * WIDTH
    // Settled bulk volumes plus additional void space of recent deposits.
    depth[i] =
      scale *
      ((c[k] + c[k + 3]) / 1130 +
        (c[k + 1] + c[k + 4]) / 1480 +
        (c[k + 2] + c[k + 5]) / 1370 +
        c[k + 6] * 0.000115)
    t.mixed[i] = (scale * t.incorporated[i]) / 1750
    level[i] = t.closed[i] ? Infinity : (base?.[i] ?? 0) + (obstacles?.[i] ?? 0) + t.mixed[i] + depth[i]
  }
}

// Equal area cells. Exchanging a share of the whole dry mixture preserves
// both composition and volume. A solid surface can shed only its veneer.
function settle(t, trapped, slope) {
  const { nx, depth, level, columns: c, ring } = t
  const edge = t.pitch * slope,
    diag = edge * Math.SQRT2
  const n = depth.length
  for (let pass = 0; pass < 80; pass++) {
    const step = pass & 1 ? -1 : 1
    let largest = 0
    for (let i = step > 0 ? nx : n - nx - 1; i >= nx && i < n - nx; i += step) {
      const free = depth[i] - (trapped?.[i] ?? 0)
      if (free < 1e-6 || t.closed[i]) continue
      const h = level[i]
      let j = i - 1,
        limit = level[j] + edge
      if (level[i + 1] + edge < limit) limit = level[(j = i + 1)] + edge
      if (level[i - nx] + edge < limit) limit = level[(j = i - nx)] + edge
      if (level[i + nx] + edge < limit) limit = level[(j = i + nx)] + edge
      if (level[i - nx - 1] + diag < limit) limit = level[(j = i - nx - 1)] + diag
      if (level[i - nx + 1] + diag < limit) limit = level[(j = i - nx + 1)] + diag
      if (level[i + nx - 1] + diag < limit) limit = level[(j = i + nx - 1)] + diag
      if (level[i + nx + 1] + diag < limit) limit = level[(j = i + nx + 1)] + diag
      if (h <= limit + 0.03) continue
      const move = Math.min(free, (h - limit) * 0.64)
      const share = move / depth[i]
      largest = Math.max(largest, move)
      const a = i * WIDTH,
        b = j * WIDTH
      depth[i] -= move
      level[i] -= move
      if (ring[j]) {
        t.escaped += mass(c, a) * share
        for (let k = a; k < a + WIDTH; k++) c[k] *= 1 - share
      } else {
        depth[j] += move
        level[j] += move
        for (let k = 0; k < WIDTH; k++) {
          const amount = c[a + k] * share
          c[a + k] -= amount
          c[b + k] += amount
        }
      }
    }
    if (largest < 0.04) break
  }
}

function rates({ rain = 650, wind = 3, wet = 0.6, grass = 1, temp = 6, ground } = {}) {
  const plant = ground === 'stone' ? 0 : sat(grass)
  const moisture = sat(wet)
  const runoff = Math.min(4, Math.max(0, rain / 650)) * sat((temp + 18) / 20)
  const activity = sat((temp + 12) / 18) * sat(0.65 * runoff + 0.6 * moisture)
  const gust = Math.max(0, wind * 2.2 - (5 + moisture * 3))
  const exposure = 0.19 + 0.36 * runoff + 0.62 * moisture
  const soil = ground === 'stone' ? 0 : activity * (0.32 + 0.68 * plant)
  // Effective mobility of sand-sized grains. Dry, open ground and
  // sustained gusts are needed before appreciable drift starts.
  const drift = sat((gust - 2) / 6) ** 2 * (1 - plant) ** 2 * (1 - moisture) ** 3
  return {
    slope: 0.64 + 0.075 * moisture + 0.05 * plant,
    crush: 0.0016 * exposure,
    abrasion: ground === 'sand' ? 0.0014 * drift : 0,
    drift: 1.15 * drift, // mm per year averaged over quiet intervals
    grind: 0.00074 * exposure,
    wind: 0.0019 * gust ** 2 * (1 - 0.93 * plant) * (1 - 0.93 * moisture),
    wash: 0.021 * runoff * (1 - 0.78 * plant),
    burial: 0.0014 * soil,
    packing: 0.006 + 0.018 * runoff,
    colonise: 0.0032 * soil,
  }
}

// The climate specifies speed only. Use +X for the prevailing direction.
// The horizon decays downwind. Neither a gap inside a solid nor a trapped
// bottom layer can feed the mobile fraction.
function exposure(t, trapped) {
  const { nx, level, exposed, depth, pitch } = t
  for (let row = nx; row < level.length - nx; row += nx) {
    let horizon = level[row]
    for (let i = row + 1; i < row + nx - 1; i++) {
      horizon -= pitch * 0.25
      exposed[i] = 0
      if (t.closed[i]) continue
      if (depth[i] > 0) {
        const free = 1 - sat((trapped?.[i] ?? 0) / depth[i])
        exposed[i] = free * sat(1 - (horizon - level[i]) / (pitch * 2))
      }
      horizon = Math.max(horizon, level[i])
    }
  }
}

// Upwind finite-volume sweep. Process receivers first, carrying both
// tracers with the moving mass. Only crossing the open edge counts as loss.
function driftSand(t, years, r, base, trapped, obstacles) {
  const { nx, ring, columns: c, pitch, exposed, level } = t
  const distance = (years * r.drift) / pitch
  const steps = Math.min(2 * nx, Math.ceil(distance / 0.7))
  const share = Math.min(1, distance / steps)
  for (let pass = 0; pass < steps; pass++) {
    for (let i = level.length - nx - 2; i > nx; i--) {
      if (ring[i] || t.closed[i] || t.closed[i + 1] || obstacles?.[i + 1] > 0) continue
      const k = i * WIDTH
      const grains = c[k + 1] + c[k + 4]
      if (!grains) continue
      const moving = share * exposed[i]
      if (!moving) continue
      const ratio = (grains * moving) / mass(c, k)
      for (const b of [1, 4, 6, 7]) {
        const m = c[k + b] * (b < 6 ? moving : ratio)
        c[k + b] -= m
        if (!ring[i + 1]) c[k + WIDTH + b] += m
        else if (b < 6) t.wind += m
      }
    }
    if (pass + 1 < steps) {
      // Recompute the mobile share as grains enter previously empty cells.
      levels(t, base, obstacles)
      exposure(t, trapped)
    }
  }
}

// Annualised reactions and one conservative downhill flux. All donors use
// the same terrain snapshot. Newly arrived grains cannot move twice in a pass.
function weather(t, years, r, trapped, obstacles) {
  const { columns: c, flow, nx, ring, level, depth } = t
  if (r.abrasion) exposure(t, trapped)
  const natural = fraction(years * r.crush),
    grit = fraction(years * r.grind)
  const dustSink = r.wind + r.burial * 2
  const burial = fraction(years * r.burial),
    remove = fraction(years * dustSink)
  const airborne = dustSink ? r.wind / dustSink : 0
  const windOnly = fraction(years * r.wind)
  const compact = fraction(years * r.packing),
    green = fraction(years * r.colonise)
  const washed = fraction(years * r.wash),
    sand = fraction(years * r.wash * 0.18)
  flow.fill(0)
  for (let i = nx; i < depth.length - nx; i++) {
    if (depth[i] <= 0 || t.closed[i]) continue
    const mobile = 1 - sat((trapped?.[i] ?? 0) / depth[i])
    if (mobile <= 0) continue
    const chip = r.abrasion ? fraction(years * (r.crush + (r.abrasion * t.exposed[i]) / mobile)) : natural
    const k = WIDTH * i
    const before = mass(c, k)
    if (!before) continue
    let j = i
    if (washed) {
      if (level[i + 1] < level[j]) j = i + 1
      if (level[i - 1] < level[j]) j = i - 1
      if (level[i + nx] < level[j]) j = i + nx
      if (level[i - nx] < level[j]) j = i - nx
    }
    const runoff = sat((level[i] - level[j]) / (0.46 * t.pitch))
    const soilContact = !(obstacles?.[i] > 0 || trapped?.[i] > 0)
    let flux = 0
    for (let b = 0; b < 6; b += 3) {
      const a = k + b
      const crushed = chip * c[a]
      const ground = grit * (c[a + 1] + crushed)
      const fine = (c[a + 2] + ground) * mobile
      const grains = (c[a + 1] + crushed - ground) * mobile
      const lost = fine * (soilContact ? remove : windOnly)
      const airborneLoss = soilContact ? lost * airborne : lost
      const absorbed = lost - airborneLoss
      const mixed = soilContact ? grains * burial : 0
      t.incorporated[i] += absorbed + mixed
      t.wind += airborneLoss
      const s = (grains - mixed) * sand * runoff
      const f = (fine - lost) * washed * runoff
      c[a] *= 1 - mobile * chip
      c[a + 1] = (1 - mobile) * c[a + 1] + (grains - mixed - s)
      c[a + 2] = (1 - mobile) * c[a + 2] + (fine - lost - f)
      flux += s + f
      if (ring[j]) t.water += s + f
      else {
        flow[j * WIDTH + b + 1] += s
        flow[j * WIDTH + b + 2] += f
      }
    }
    const after = mass(c, k)
    const loose = (c[k + 6] / before) * (1 - compact * mobile)
    const mature = c[k + 7] / before
    const cover = mature + (1 - mature) * green * mobile
    c[k + 6] = loose * after
    c[k + 7] = cover * after
    if (!ring[j]) {
      flow[j * WIDTH + 6] += loose * flux
      flow[j * WIDTH + 7] += cover * flux
    }
  }
  for (let i = 0; i < c.length; i++) c[i] += flow[i]
}

// Soil mixing spreads the incorporated dry mass laterally. The four-way
// finite-volume flux cannot cross a locked support or raise a resting body.
// Material diffusing beyond the sampled patch remains in the export ledger.
function disperse(t, dt, r, trapped, obstacles) {
  const { nx, ring, incorporated: soil, soilFlow: flux } = t
  const coefficient = (2.55 * (r.colonise / 0.0032) * dt) / (t.pitch * t.pitch)
  if (!coefficient) return
  const steps = Math.ceil(coefficient / 0.235)
  const share = coefficient / steps
  for (let j = 0; j < steps; j++) {
    flux.fill(0)
    for (let i = nx; i < soil.length - nx; i++) {
      if (!soil[i] || obstacles?.[i] > 0 || trapped?.[i] > 0 || t.closed[i]) continue
      const moving = soil[i] * share
      for (let d = 0; d < 4; d++) {
        const k = i + (d === 0 ? 1 : d === 1 ? -1 : d === 2 ? nx : -nx)
        if (obstacles?.[k] > 0 || trapped?.[k] > 0 || t.closed[k]) continue
        if (ring[k]) t.escaped += moving
        else flux[k] += moving
        flux[i] -= moving
      }
    }
    for (let i = 0; i < soil.length; i++) soil[i] += flux[i]
  }
}

// A hole in a rasterised footprint can look like an ideal outlet even
// though it has no path to the surrounding ground. Only flood through
// open faces: two touching corners do not provide a channel for grains.
function markPockets(t, obstacles) {
  const { closed, flood, nx, ring } = t
  closed.fill(0)
  if (!obstacles) return
  let head = 0,
    tail = 0
  for (let i = 0; i < closed.length; i++) {
    if (ring[i]) flood[tail++] = i
    else if (!obstacles[i]) closed[i] = 1
  }
  while (head < tail) {
    const i = flood[head++]
    for (let d = 0; d < 4; d++) {
      const j = i + (d === 0 ? 1 : d === 1 ? -1 : d === 2 ? nx : -nx)
      if (!closed[j]) continue
      closed[j] = 0
      flood[tail++] = j
    }
  }
}

function outlet(t, obstacles, i) {
  const { nx, nz, level, pitch } = t
  const x = i % nx,
    z = Math.floor(i / nx)
  let best = Infinity,
    exit = -1
  // A lateral opening can lie across more than one occupied column.
  // Rank equidistant paths by the height of the receiving slope.
  for (let r = 1; r * r <= best && r < Math.max(nx, nz); r++) {
    for (let dz = -r; dz <= r; dz++) {
      if (z + dz < 0 || z + dz >= nz) continue
      const step = Math.abs(dz) === r ? 1 : 2 * r
      for (let dx = -r; dx <= r; dx += step) {
        if (x + dx < 0 || x + dx >= nx) continue
        const j = i + dx + dz * nx
        if (obstacles[j] > 0 || t.closed[j]) continue
        const cost = dx * dx + dz * dz + level[j] / pitch
        if (cost < best) {
          exit = j
          best = cost
        }
      }
    }
  }
  return exit
}

// A grain falling down inside a stack must leave it laterally. Projecting
// the whole stack to a single height field would teleport that grain onto
// its roof. Find the closest accessible opening in the footprint. A deeply
// buried solid can still acquire cover by lateral flux from its neighbours.
function deflect(t, obstacles, trapped) {
  const { nx, depth, level, added, columns, ring, pitch } = t
  const targets = new Int32Array(9)
  const weights = new Float64Array(9)
  for (let i = nx; i < depth.length - nx; i++) {
    const height = obstacles[i]
    if (!(height > 0) && !t.closed[i]) continue
    const k = WIDTH * i
    const displaced = Math.max(0, depth[i] - trapped[i])
    if (displaced <= 0 && !mass(added, k)) continue
    const exit = outlet(t, obstacles, i)
    if (exit < 0 || level[exit] + pitch * 0.8 >= level[i] - displaced) continue
    const share = depth[i] > 0 ? displaced / depth[i] : 0
    // Grains escaping from under a landing brick fan out along the open
    // slope. Sending every displaced column into one outlet produced a
    // temporary ridge. Do not scatter through closed or uphill faces.
    let count = 0,
      total = 0
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const j = exit + dz * nx + dx
        if (
          j < 0 ||
          j >= depth.length ||
          Math.abs((j % nx) - (exit % nx)) > 1 ||
          t.closed[j] ||
          obstacles[j] > 0
        )
          continue
        if (j !== exit && (ring[j] || ring[exit])) continue
        if (dx && dz) {
          const x = exit + dx,
            z = exit + dz * nx
          if ((obstacles[x] > 0 || t.closed[x]) && (obstacles[z] > 0 || t.closed[z])) continue
        }
        const w = sat(1 + (level[exit] - level[j]) / pitch) / (1 + dx * dx + dz * dz)
        if (w > 0) {
          targets[count] = j * WIDTH
          weights[count++] = w
          total += w
        }
      }
    for (let b = 0; b < WIDTH; b++) {
      const move = columns[k + b] * share
      columns[k + b] -= move
      if (ring[exit]) {
        if (b < 6) t.escaped += move + added[k + b]
      } else {
        for (let j = 0; j < count; j++) {
          const w = weights[j] / total
          columns[targets[j] + b] += w * move
          added[targets[j] + b] += w * added[k + b]
        }
      }
      added[k + b] = 0
    }
  }
}

// A footprint can change between contact solves. A previously continuous
// bank can lose the grains around a locked support when a second piece
// lands there. The remnant then yields in shear and exits through a side
// opening, rather than forming an isolated vertical post under the piece.
function shear(t, base, obstacles, trapped, slope) {
  const { nx, depth, mixed, pitch, soilFlow: surface, level, ring, columns } = t
  const edge = slope * pitch,
    diag = Math.SQRT2 * edge
  let moved = false
  for (let i = 0; i < depth.length; i++) surface[i] = (base?.[i] ?? 0) + mixed[i] + depth[i]
  for (let i = nx; i < depth.length - nx; i++) {
    if (ring[i] || depth[i] <= edge) continue
    const limit = Math.max(
      Math.max(surface[i - 1], surface[i + 1], surface[i - nx], surface[i + nx]) + edge,
      Math.max(surface[i - nx - 1], surface[i - nx + 1], surface[i + nx - 1], surface[i + nx + 1]) + diag,
    )
    const amount = Math.min(depth[i], surface[i] - limit)
    if (amount <= 0.05) continue
    const j = outlet(t, obstacles, i)
    if (j < 0) continue
    const share = amount / depth[i]
    depth[i] -= amount
    level[i] -= amount
    surface[i] -= amount
    if (!ring[j]) {
      depth[j] += amount
      level[j] += amount
      surface[j] += amount
    }
    const a = WIDTH * i,
      b = WIDTH * j
    for (let k = 0; k < WIDTH; k++) {
      const move = columns[a + k] * share
      columns[a + k] -= move
      if (!ring[j]) columns[b + k] += move
      else if (k < 6) t.escaped += move
    }
    moved = true
  }
  if (moved) settle(t, trapped, slope)
}

// Inputs supplied for an interval arrive at its midpoint. This avoids
// charging the entire climate history to a flake that only just detached.
export function advanceTalus(t, yearsDelta, climate, base, obstacles, trapped) {
  if (obstacles && !trapped) trapped = new Float32Array(t.depth.length)
  const r = rates(climate)
  const steps = Math.min(12, Math.ceil(Math.max(0, yearsDelta) / 160))
  const dt = yearsDelta / (steps * 2 || 1)
  markPockets(t, obstacles)
  levels(t, base, obstacles)
  if (obstacles && trapped) {
    deflect(t, obstacles, trapped)
    levels(t, base, obstacles)
  }
  for (let i = 0; i <= 2 * steps; i++) {
    if (i === steps && t.pending) {
      for (let k = 0; k < t.columns.length; k++) t.columns[k] += t.added[k]
      t.added.fill(0)
      t.pending = false
      levels(t, base, obstacles)
      settle(t, trapped, r.slope)
    }
    if (i === 2 * steps) break
    weather(t, dt, r, trapped, obstacles)
    if (r.drift) {
      levels(t, base, obstacles)
      exposure(t, trapped)
      driftSand(t, dt, r, base, trapped, obstacles)
    }
    disperse(t, dt, r, trapped, obstacles)
    levels(t, base, obstacles)
  }
  settle(t, trapped, r.slope)
  if (obstacles && trapped) shear(t, base, obstacles, trapped, r.slope)
  t.buried = 0
  for (let i = 0; i < t.incorporated.length; i++) {
    t.buried += t.incorporated[i]
    // The infinity sentinel is needed only inside the transport stencil.
    if (t.closed[i]) t.level[i] = (base?.[i] ?? 0) + t.mixed[i] + t.depth[i]
  }
}

export function readTalus(t) {
  const { columns: c, buried, escaped, wind, water } = t
  const depth = Float32Array.from(t.depth)
  const mixedDepth = Float32Array.from(t.mixed)
  const clay = new Float32Array(depth.length)
  const soil = new Float32Array(depth.length)
  const coarse = new Float32Array(depth.length)
  let kg = 0,
    peak = 0,
    litres = 0
  for (let i = 0; i < depth.length; i++) {
    const k = i * WIDTH
    const m = mass(c, k)
    soil[i] = sat(mixedDepth[i]) * sat(1 - depth[i] / 6)
    if (!m) continue
    kg += m
    clay[i] = (c[k] + c[k + 1] + c[k + 2]) / m
    coarse[i] = (c[k] + c[k + 3]) / m
    soil[i] = Math.max(soil[i], sat(c[k + 7] / m))
    peak = Math.max(peak, depth[i])
    litres += (depth[i] * t.pitch * t.pitch) / 1e6
  }
  return { depth, mixedDepth, clay, soil, coarse, kg, buried, wind, water, escaped, peak, litres }
}
