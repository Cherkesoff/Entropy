import { createRelief } from './materialLayer.js'
// The volume ledger is in equivalents of the original material (5 mm cells).
// This height field distributes retained volume over a horizontal patch.
// It is reconstructed, never integrated against the number of display frames.
export const PITCH = 3.5,
  WIDTH = 145,
  DEPTH = 105
const X = (WIDTH - 1) / 2,
  Z = (DEPTH - 1) / 2,
  COUNT = WIDTH * DEPTH,
  CELLS = 15600
const UNIT = 125 / (PITCH * PITCH)
const clamp = (x, a, b) => Math.max(a, Math.min(x, b))

function scatter(field, x, z, mm) {
  if (mm <= 0) return
  const u = clamp(x / PITCH + X, 2, WIDTH - 3),
    v = clamp(z / PITCH + Z, 2, DEPTH - 3)
  const i = u | 0,
    j = v | 0,
    p = i + WIDTH * j,
    fx = u - i,
    fz = v - j
  field[p] += mm * (1 - fx) * (1 - fz)
  field[p + 1] += mm * fx * (1 - fz)
  field[p + WIDTH] += mm * (1 - fx) * fz
  field[p + WIDTH + 1] += mm * fx * fz
}

function smooth(a, scratch, n) {
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < COUNT; i++) {
      const x = i % WIDTH
      scratch[i] = 0.5 * a[i] + 0.25 * (a[x ? i - 1 : i] + a[x < WIDTH - 1 ? i + 1 : i])
    }
    for (let i = 0; i < COUNT; i++) {
      a[i] =
        0.5 * scratch[i] +
        0.25 * (scratch[i < WIDTH ? i : i - WIDTH] + scratch[i >= COUNT - WIDTH ? i : i + WIDTH])
    }
  }
}

function read(a, p, fx, fz) {
  // Use the same two triangles as PlaneGeometry for dust, rain and grains.
  if (fx + fz <= 1) return a[p] * (1 - fx - fz) + a[p + 1] * fx + a[p + WIDTH] * fz
  return a[p + WIDTH + 1] * (fx + fz - 1) + a[p + 1] * (1 - fz) + a[p + WIDTH] * (1 - fx)
}

export function createBed() {
  const chips = new Float32Array(COUNT),
    grit = new Float32Array(COUNT),
    fines = new Float32Array(COUNT)
  const total = new Float32Array(COUNT),
    scratch = new Float32Array(COUNT)
  const drift = new Float32Array(CELLS * 6)
  const fresh = new Float32Array(COUNT)
  const relief = createRelief(WIDTH, DEPTH, PITCH)
  const { age, soil, surface, loose, terrain } = relief
  let peak = 0,
    litres = 0,
    ready = false
  let specimen = -1,
    wood = false,
    metal = false
  // Common random numbers for every replay and clone. The coarser fractions
  // stay nearest to the source. Fine grains can wash or blow farther away.
  function prepare(seed, birch, steel) {
    let n = (seed ^ 0xcf39527) >>> 0
    function rand() {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0
      return n / 4294967296
    }
    for (let i = 0; i < CELLS; i++) {
      const x = (i % 50) * 5 - 122.5,
        z = ((i / 650) | 0) * 5 - 57.5,
        h = (((i / 50) | 0) % 13) * 5
      const pocketX = Math.sin(0.097 * z + seed) * 7 + Math.sin(0.21 * x - 0.077 * z) * 3
      const pocketZ = Math.sin(0.089 * x - seed) * 7 + Math.cos(0.19 * z + 0.088 * x) * 4
      for (let k = 0; k < 3; k++) {
        const p = i * 6 + k * 2
        const span = (k === 0 ? 14 : k === 1 ? 26 : 51) + h * (0.34 + 0.09 * k)
        const angle = rand() * 6.28318530718
        const reach = span * Math.pow(rand(), 0.75)
        if (steel) {
          // Runoff from the upper face reaches a nearby rim. Lower cells
          // stain the original footprint. Small particles disperse farther
          // than curled scales, in irregular rivulets fixed to the specimen.
          const dx = 125 - Math.abs(x),
            dz = 60 - Math.abs(z)
          const side = dx < dz,
            edge = Math.min(dx, dz)
          const edgeFactor = Math.max(0, 1 - edge / 24)
          const drainage = Math.max(edgeFactor, (h / 60) ** 3)
          const wash = (k === 0 ? 5 : k === 1 ? 12 : 32) + h * (0.055 + 0.064 * k)
          const outward = drainage * (edge + wash * rand() ** 1.65)
          const across = (0.35 + 0.22 * k) * wash * Math.sin(angle)
          const streak = side ? pocketZ : pocketX
          const along = across + streak * (0.36 + 0.22 * k)
          const shift = outward + 0.32 * wash * Math.cos(angle) + 0.49 * streak
          drift[p] = side ? Math.sign(x) * shift : along
          drift[p + 1] = side ? along : Math.sign(z) * shift
        } else if (birch) {
          // Splinters spread along the grain. Detached fine material has a
          // wider footprint, with less directional memory of the parent.
          drift[p] = Math.cos(angle) * reach * 1.32 + pocketX + (0.06 + 0.045 * k) * x
          drift[p + 1] = Math.sin(angle) * reach * (0.8 + 0.23 * k) + pocketZ + (0.08 + 0.09 * k) * z
        } else {
          drift[p] = Math.cos(angle) * reach + pocketX + (0.055 + 0.04 * k) * x
          drift[p + 1] = Math.sin(angle) * reach + pocketZ + (0.085 + 0.08 * k) * z
        }
      }
    }
    specimen = seed
    wood = birch
    metal = steel
  }
  function rebuild(frame, birch = frame.material === 'birch', steel = frame.material === 'steel') {
    const { origins, seed } = frame.fractures
    const s = frame.sediment
    if (seed !== specimen || birch !== wood || steel !== metal) prepare(seed, birch, steel)
    chips.fill(0)
    grit.fill(0)
    fines.fill(0)
    soil.fill(0)
    fresh.fill(0)
    for (let i = 0; i < CELLS; i++) {
      const c = s.chips[i],
        g = s.grit[i],
        f = s.fines[i]
      const mixed = s.soil?.[i] ?? 0
      if (!(c + g + f + mixed > 0)) continue
      const p = 6 * i,
        x = metal ? (i % 50) * 5 - 122.5 : origins[i * 2],
        z = metal ? ((i / 650) | 0) * 5 - 57.5 : origins[i * 2 + 1]
      if (mixed > 0) scatter(soil, x + drift[p + 4], z + drift[p + 5], UNIT * mixed)
      const active = s.looseness?.[i] ?? 1
      if (!metal && !wood) {
        // The cumulative wetting/age clock also controls the widening of
        // the toe. Old fine grains travel farther than fresh brittle chips.
        const weathering = 1 - active
        const reach = 1 + 0.35 * weathering
        const sand = 1.08 + 0.42 * weathering
        const dust = 1.04 + 0.31 * weathering
        const cx = x + reach * drift[p],
          cz = z + reach * drift[p + 1]
        const gx = x + sand * drift[p + 2],
          gz = z + sand * drift[p + 3]
        const fx = x + dust * drift[p + 4],
          fz = z + dust * drift[p + 5]
        scatter(chips, cx, cz, UNIT * c)
        scatter(grit, gx, gz, UNIT * g)
        scatter(fines, fx, fz, UNIT * f)
        scatter(fresh, cx, cz, UNIT * active * c)
        scatter(fresh, gx, gz, UNIT * active * g)
        scatter(fresh, fx, fz, UNIT * active * f)
        continue
      }
      scatter(chips, x + drift[p], z + drift[p + 1], UNIT * c)
      scatter(grit, x + drift[p + 2], z + drift[p + 3], UNIT * g)
      scatter(fines, x + drift[p + 4], z + drift[p + 5], UNIT * f)
      scatter(fresh, x + drift[p], z + drift[p + 1], UNIT * active * c)
      scatter(fresh, x + drift[p + 2], z + drift[p + 3], UNIT * active * g)
      scatter(fresh, x + drift[p + 4], z + drift[p + 5], UNIT * active * f)
    }
    // Rust washed down the face spreads through pores further than rubble.
    smooth(chips, scratch, steel ? 3 : 1)
    smooth(grit, scratch, steel ? 5 : 1)
    smooth(fines, scratch, steel ? 8 : 2)
    smooth(fresh, scratch, steel ? 5 : 1)
    smooth(soil, scratch, 4)
    const result = relief.relax(chips, grit, fines, total, fresh, frame)
    peak = result.peak
    litres = result.litres
    ready = true
  }
  function height(x, z, field = ready ? surface : total) {
    const u = x / PITCH + X,
      v = z / PITCH + Z
    if (u < 0 || u >= WIDTH - 1 || v < 0 || v >= DEPTH - 1) return 0
    const i = u | 0,
      j = v | 0
    return read(field, i + j * WIDTH, u - i, v - j)
  }
  function sample(x, z, out) {
    const u = x / PITCH + X,
      v = z / PITCH + Z
    if (u < 0 || u >= WIDTH - 1 || v < 0 || v >= DEPTH - 1) {
      out.soil = out.age = out.loose = out.height = out.chips = out.grit = out.fines = 0
    } else {
      const i = u | 0,
        j = v | 0,
        p = i + j * WIDTH,
        fx = u - i,
        fz = v - j
      out.chips = read(chips, p, fx, fz)
      out.grit = read(grit, p, fx, fz)
      out.fines = read(fines, p, fx, fz)
      out.height = read(ready ? surface : total, p, fx, fz)
      out.soil = read(soil, p, fx, fz)
      out.loose = read(loose, p, fx, fz)
      out.age = read(age, p, fx, fz)
    }
    return out
  }
  return {
    rebuild,
    chips,
    grit,
    fines,
    total,
    sample,
    height,
    soil,
    age,
    loose,
    surface,
    terrain,
    support: (x, z) => height(x, z, terrain),
    get peak() {
      return peak
    },
    get litres() {
      return litres
    },
  }
}
