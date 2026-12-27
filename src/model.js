// Entropy • reduced-order hygrothermal model of a fired clay brick or uncoated birch.
// See docs/model.md for assumptions, parameter units and limits of extrapolation.
import {
  birchCohesion,
  birchColonization,
  birchDimensions,
  birchIce,
  birchStructure,
  integrateBirch,
} from './birchModel.js'
import { createSteelModel } from './steelModel.js'
import {
  concrete,
  concreteDamage,
  concreteFrozen,
  concreteStructure,
  transferDamage,
} from './concreteModel.js'

export const DEFAULT_SEED = 307197

export function validSeed(seed) {
  return Number.isInteger(seed) && seed >= 1 && seed <= 2147483647
}

export const presets = [
  {
    id: 'mid',
    name: 'Средняя полоса',
    min: -15,
    max: 26,
    rain: 650,
    humidity: 72,
    wind: 3,
    sun: 65,
    ground: 'grass',
    salt: 0,
  },
  {
    id: 'sahara',
    name: 'Сахара',
    min: 9,
    max: 45,
    rain: 30,
    humidity: 20,
    wind: 6,
    sun: 96,
    ground: 'sand',
    salt: 0,
  },
  {
    id: 'tropics',
    name: 'Влажные тропики',
    min: 23,
    max: 33,
    rain: 2600,
    humidity: 89,
    wind: 2,
    sun: 76,
    ground: 'soil',
    salt: 0,
  },
  {
    id: 'arctic',
    name: 'Арктика',
    min: -37,
    max: 5,
    rain: 210,
    humidity: 79,
    wind: 7,
    sun: 45,
    ground: 'stone',
    salt: 0,
  },
  {
    id: 'coast',
    name: 'Морское побережье',
    min: -1,
    max: 24,
    rain: 950,
    humidity: 81,
    wind: 7,
    sun: 68,
    ground: 'sand',
    salt: 55,
  },
  {
    id: 'mountain',
    name: 'Высокогорье',
    min: -23,
    max: 18,
    rain: 1100,
    humidity: 62,
    wind: 5,
    sun: 90,
    ground: 'stone',
    salt: 0,
  },
]
const TAU = Math.PI * 2
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const lerp = (a, b, f) => a + (b - a) * f
const smooth = (x) => x * x * (3 - 2 * x)
const H = 2,
  STEPS = (365 * 24) / H,
  DT = 3600 * H
const NX = 5,
  NY = 3,
  NZ = 4,
  XY = NX * NY,
  N = XY * NZ
const X = 50,
  Y = 13,
  Z = 24,
  SIZE = X * Y * Z
const array = (n) => new Float32Array(n)
const grid = () => array(N)
const record = () => array(N * (STEPS + 1))
const ground = {
  // Heat transfer W/(m² K), water exchange rate per hour, retention.
  grass: { h: 12, k: 0.038, hold: 0.8 },
  soil: { h: 22, k: 0.07, hold: 1.0 },
  stone: { h: 31, k: 0.001, hold: 0.15 },
  sand: { h: 10, k: 0.012, hold: 0.32 },
}

function generator(seed) {
  let s = seed
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}

// One reproducible weather year. Totals are normalised *after* storm generation.
function climate(c) {
  const rad = Math.PI / 180
  const lat = ({ mid: 55, sahara: 23, tropics: 4, arctic: 72, coast: 45, mountain: 43 }[c.id] ?? 55) * rad
  // The storm sequence is independent of the ceramic specimen.
  const random = generator(307197)
  const data = Object.fromEntries(
    [
      'temp',
      'light',
      'rain',
      'snow',
      'snowCover',
      'wind',
      'humidity',
      'sun',
      'flux',
      'airWet',
      'groundT',
      'groundS',
      'directX',
      'directY',
      'directZ',
    ].map((key) => [key, array(STEPS)]),
  )
  const mean = (c.min + c.max) * 0.5
  const span = (c.max - c.min) * 0.5
  const amp = (Math.min(span * 0.52, 4 + 8 * (1 - c.humidity / 100)) * c.sun) / 100
  let cloud = 0.17,
    storm = 0,
    total = 0
  for (let t = 0; t < STEPS; t++) {
    const day = (t * H) / 24
    const hour = (15 + t * H) % 24
    const season = Math.cos((TAU * (day - 45)) / 365)
    const phase = (TAU * (hour - 12)) / 24
    const dec = 23.44 * rad * Math.cos((TAU * (day - 20)) / 365)
    const elevation = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(phase)
    const clear = day < 1 || day > 361
    const start = random(),
      length = random(),
      strength = random()
    if (clear) storm = 0
    else if (c.rain > 0 && !storm && start < 0.006 + (0.08 * c.rain) / (c.rain + 700))
      storm = 1 + Math.floor(length * 4)
    if (storm) {
      total += data.flux[t] = 0.12 + strength ** 2
      storm--
    }
    cloud = clear ? 0.04 : clamp(0.84 * cloud + 0.16 * random() + (data.flux[t] ? 0.24 : -0.02))
    const synoptic =
      0.5 * Math.sin((TAU * day * 36) / 365) +
      0.32 * Math.cos((TAU * day * 19) / 365) +
      0.18 * Math.sin((TAU * day * 55) / 365)
    const wave = Math.min(span * 0.26, 5) * synoptic
    const air = mean + (span - amp) * season + amp * Math.cos(phase - Math.PI / 4) * (1 - 0.45 * cloud) + wave
    data.temp[t] = clamp(air, c.min, c.max)
    data.light[t] = smooth(clamp((elevation + 0.12) / 0.49))
    const sky = (c.sun / 100) * (1 - 0.82 * cloud) * clamp(elevation * 5)
    data.directX[t] = -sky * Math.sin(phase) * Math.cos(dec)
    data.directY[t] = sky * Math.max(0, elevation)
    data.directZ[t] = sky * (Math.sin(lat) * Math.cos(dec) * Math.cos(phase) - Math.cos(lat) * Math.sin(dec))
    data.sun[t] = clamp(data.directY[t] * 1.32)
    data.wind[t] = c.wind * (0.6 + 0.8 * random())
    data.humidity[t] = clamp(c.humidity + 12 * (cloud - 0.4) - 7 * Math.cos(phase - Math.PI / 4), 0, 100)
    data.groundT[t] = mean + 0.85 * (span - amp) * Math.cos((TAU * (day - 51)) / 365) + 0.25 * wave
  }
  // Run in the snow store and soil reservoir before the start of the displayed year.
  let pack = 0,
    reservoir = 0.3
  for (let i = -STEPS; i < STEPS; i++) {
    const t = (i + STEPS) % STEPS,
      mm = (data.flux[t] * c.rain) / (total || 1)
    const air = data.temp[t],
      snow = mm * clamp((1.5 - air) / 3),
      rain = mm - snow
    const melt = Math.min(pack, H * 0.13 * Math.max(0, air + 1.5 * data.sun[t]))
    pack = clamp(pack + snow - melt - 0.002 * H * data.wind[t], 0, 45)
    const intensity = 1 - Math.exp(-mm / H)
    const rh = lerp(data.humidity[t], 99, intensity)
    reservoir = clamp(reservoir * Math.exp((-H * (1 + Math.max(air, 0) * 0.05)) / 220) + (rain + melt) / 25)
    if (i < 0) continue
    data.rain[t] = 1 - Math.exp(-rain / H)
    data.snow[t] = 1 - Math.exp(-snow / H)
    data.humidity[t] = rh
    data.snowCover[t] = clamp(pack / 12)
    data.flux[t] = rain + melt
    data.groundS[t] = clamp(0.17 * (rh / 100) ** 3 + c.base.hold * ((0.25 * rh) / 100 + 0.83 * reservoir))
    data.airWet[t] = 0.015 + 0.16 * (rh / 100) ** 3
  }
  return data
}

const WX = 'temp light rain snow snowCover wind humidity sun directX directY directZ'.split(' ')
const dx = 0.25 / NX,
  dy = 0.065 / NY,
  dz = 0.12 / NZ
// Precompute the six neighbours and exterior faces of each control volume.
const stencil = Array.from({ length: N }, (_, i) => {
  const x = i % NX,
    y = Math.floor(i / NX) % NY,
    z = Math.floor(i / XY)
  const sx = x === 0 ? -1 : x === NX - 1 ? 1 : 0
  const sy = y === 0 ? -1 : y === NY - 1 ? 1 : 0
  const sz = z === 0 ? -1 : z === NZ - 1 ? 1 : 0
  return {
    x0: sx < 0 ? i : i - 1,
    x1: sx > 0 ? i : i + 1,
    y0: sy < 0 ? i : i - NX,
    y1: sy > 0 ? i : i + NX,
    z0: sz < 0 ? i : i - XY,
    z1: sz > 0 ? i : i + XY,
    sx,
    sy,
    sz,
    sides: Math.abs(sx) / dx + Math.abs(sz) / dz,
    top: sy === 1 ? 1 / dy : 0,
    base: sy === -1 ? 1 / dy : 0,
  }
})

function frozen(T) {
  // A range of pore sizes yields progressive freezing and a residual unfrozen film.
  return T >= 0 ? 0 : (0.96 * -T) / (1.65 - T)
}

function integrate(c, w) {
  const cast = c.material === 'concrete'
  const { base } = c,
    salt = c.salt / 100,
    freezeShift = salt * (cast ? 2.6 : 2)
  const por = cast ? concrete.porosity : 0.23,
    conductivity = cast ? concrete.conductivity : 0.73
  const heatCapacity = cast ? concrete.capacity : 1.49e6
  const diffusivity = cast ? 0.42e-9 : 1e-9
  const critical = cast ? concrete.critical : 0.46
  const warmup = cast ? 1440 : 540
  const contactDamage = cast ? grid() : null
  const kx = conductivity / dx ** 2,
    ky = conductivity / dy ** 2,
    kz = conductivity / dz ** 2
  const temp = record(),
    water = record(),
    stress = record(),
    dose = record(),
    cycles = array(STEPS + 1)
  const T = grid().fill(w.temp[STEPS - warmup]),
    B = grid(),
    inv = grid(),
    evaporated = grid(),
    ice = grid(),
    load = grid()
  let S = grid().fill(0.25),
    next = grid(),
    frozenMean = false,
    count = 0
  const gradient = grid(),
    potential = grid(),
    mobility = grid()
  // Lower transport through mature cement paste requires a longer spin-up.
  for (let step = -warmup; step < STEPS; step++) {
    const t = (step + STEPS) % STEPS,
      air = w.temp[t],
      theta = w.snowCover[t],
      wind = w.wind[t]
    const ha = 7 + 3.4 * wind,
      ht = ha / (1 + theta * ha * 0.19)
    const sun = 1 - theta,
      RH = w.humidity[t] / 100
    const down = air - 1.6 * (1 - RH) * (1 - w.light[t]),
      cloud = 1 - 0.7 * (w.rain[t] + w.snow[t])
    const soilT = lerp(w.groundT[t], 0, 0.55 * theta),
      drip = w.flux[t]
    const vertical = 0.065 * wind,
      diffuse = 53 * w.sun[t]
    const solar = (cast ? 405 : 545) * cloud
    const sorption = cast ? 0.065 + 0.29 * RH ** 2.4 : w.airWet[t]
    // Nonlinear moisture diffusion. The per-face flux is added to one cell and
    // removed from the other. Ice creates suction and reduces hydraulic mobility.
    for (let i = 0; i < N; i++) {
      potential[i] = S[i] * (1 - 0.35 * ice[i])
      mobility[i] = (cast ? 0.44 + 1.4 * S[i] ** 2 : 0.8 + 0.4 * S[i]) * (1 - 0.92 * ice[i])
      next[i] = S[i]
    }
    for (let i = 0; i < N; i++) {
      const n = stencil[i]
      const a = n.x1,
        b = n.y1,
        d = n.z1
      const qx = (diffusivity * DT * (potential[a] - potential[i]) * (mobility[a] + mobility[i])) / dx ** 2
      const qy = (diffusivity * DT * (potential[b] - potential[i]) * (mobility[b] + mobility[i])) / dy ** 2
      const qz = (diffusivity * DT * (potential[d] - potential[i]) * (mobility[d] + mobility[i])) / dz ** 2
      next[i] += qx + qy + qz
      next[a] -= qx
      next[b] -= qy
      next[d] -= qz
    }
    for (let i = 0; i < N; i++) {
      const n = stencil[i],
        s = S[i],
        old = T[i]
      const contact = n.base * base.h,
        conv = n.sides * ha + n.top * ht
      const irradiation =
        solar *
          (Math.max(0, n.sx * w.directX[t]) / dx +
            Math.max(0, n.sz * w.directZ[t]) / dz +
            n.top * w.directY[t] * sun) +
        diffuse * (n.top * sun + n.sides)
      const groundFlow = n.base ? base.k * H * (w.groundS[t] - s) * (1 - 0.94 * ice[i]) : 0
      const wet = (drip * (n.top + vertical * n.sides * (n.sz < 0 ? 0.35 : 0.85))) / (1000 * por)
      const vapour = (0.048 + 0.024 * wind) * Math.exp(0.054 * clamp(old, -50, 60)) * (1 - RH)
      const drying = (H / (1000 * por)) * (vapour * (n.top * sun + n.sides) + 0.00045 * irradiation)
      const evap = Math.min(0.51, drying * (cast ? 0.31 : 1)) * (s - sorption) * (1 - ice[i])
      evaporated[i] = Math.max(0, evap)
      next[i] = clamp(next[i] + groundFlow * (cast ? 0.48 : 1) + wet * (cast ? 0.37 : 1) - evap)
      // Apparent volumetric heat capacity with latent heat near the phase change.
      const span = 1.1 + 0.26 * Math.abs(air - old)
      const slope = cast
        ? (concreteFrozen(old + freezeShift - span, s) - concreteFrozen(old + freezeShift + span, s)) /
          (2 * span)
        : (frozen(old + freezeShift - span) - frozen(old + freezeShift + span)) / (2 * span)
      const cap = (heatCapacity + por * s * (4.18e6 + 333.5e6 * slope)) / DT
      B[i] = cap * old + conv * down + contact * soilT + irradiation - (evap * por * 2.45e9) / DT
      inv[i] = 1 / (cap + conv + contact + 2 * (kx + ky + kz))
    }
    // Backward Euler for heat conduction, relaxed Gauss–Seidel sweeps.
    for (let iter = 0; iter < (cast ? 12 : 10); iter++) {
      for (let i = 0; i < N; i++) {
        const n = stencil[i]
        const estimate =
          (B[i] + kx * (T[n.x0] + T[n.x1]) + ky * (T[n.y0] + T[n.y1]) + kz * (T[n.z0] + T[n.z1])) * inv[i]
        T[i] += (cast ? 1.48 : 1.27) * (estimate - T[i])
      }
    }
    let mean = 0,
      sat = 0
    for (let i = 0; i < N; i++) {
      mean += T[i]
      sat += next[i]
    }
    mean /= N
    sat /= N
    if (mean <= -0.8 - freezeShift && !frozenMean) {
      count++
      frozenMean = true
    }
    if (mean >= 0.1 - freezeShift) frozenMean = false
    const out = (step + 1) * N
    for (let i = 0; i < N; i++) {
      const n = stencil[i],
        s = next[i],
        f = cast ? concreteFrozen(T[i] + freezeShift, s) : frozen(T[i] + freezeShift)
      const excess = clamp((s - critical) / (1 - critical)),
        grad = T[i] - mean
      const freeze = excess > 0 ? Math.max(0, f - (ice[i] * S[i]) / s) * excess * excess : 0
      const shock = Math.abs(grad - gradient[i])
      const wetDry = evaporated[i] + Math.max(0, S[i] - s) * 0.1
      const strain = cast
        ? 0.082 * Math.abs(grad) + 1.38 * Math.abs(s - sat) + 0.84 * wetDry
        : 0.038 * Math.abs(grad) + 0.45 * Math.abs(s - sat)
      const loadMPa = strain + (cast ? 8.6 : 6.4) * f * excess + 1.8 * salt * wetDry
      const exposed = (n.top + n.sides) * dy
      // Dimensionless fatigue doses. Coefficients describe a test material, not measured life.
      const dFrost = 0.0016 * freeze
      const dHeat = 0.00000058 * shock * strain ** 2
      const dWater = 0.000013 * wetDry * (1 + 24 * salt)
      const dWear = exposed * (drip * 1e-7 + (c.ground === 'sand' ? 4e-10 : 0) * H * wind ** 3 * (1 - RH))
      if (step >= 0) {
        if (cast) {
          contactDamage[i] = concreteDamage(
            freeze,
            Math.max(0, f * s - ice[i] * S[i]),
            shock,
            strain,
            wetDry,
            salt,
            exposed,
            s,
          )
          load[i] += 0.43 * dWear
        } else load[i] += dFrost + dHeat + dWater + dWear
      }
      if (step >= -1) {
        temp[out + i] = T[i]
        water[out + i] = s
        stress[out + i] = loadMPa
        if (!cast) dose[out + i] = load[i]
      }
      ice[i] = f
      gradient[i] = grad
    }
    if (cast && step >= 0) transferDamage(contactDamage, stencil, load, dose, out)
    if (step === -1) count = 0
    if (step >= 0) cycles[step + 1] = count
    const swap = S
    S = next
    next = swap
  }
  // The representative year repeats continuously, including across 31 May / 1 June.
  for (const field of [temp, water, stress]) field.copyWithin(0, STEPS * N)
  return { temp, water, stress, dose, cycles, freezeShift }
}

// Fine-grid interpolation and material texture. Identical across climates for a given specimen.
function interpolate(field, i, fx, fy, fz) {
  const a = lerp(lerp(field[i], field[i + 1], fx), lerp(field[i + NX], field[i + NX + 1], fx), fy)
  i += XY
  const b = lerp(lerp(field[i], field[i + 1], fx), lerp(field[i + NX], field[i + NX + 1], fx), fy)
  return lerp(a, b, fz)
}
// Irregular, partially overlapping patches of denser and more porous clay.
// The ellipsoids vary in size, depth and azimuth and have smooth boundaries.
function inclusions(random) {
  const field = array(SIZE)
  for (let n = 0; n < 52; n++) {
    const cx = random() * X,
      cy = random() * Y,
      cz = random() * Z
    const rx = 2.5 + 6 * random(),
      ry = 1.3 + 2.6 * random(),
      rz = 1.6 + 3.2 * random()
    const radius = Math.max(rx, rz),
      angle = TAU * random()
    const ca = Math.cos(angle),
      sa = Math.sin(angle)
    const intensity = (random() > 0.5 ? 1 : -1) * (0.25 + 0.34 * random())
    for (let z = Math.max(0, Math.ceil(cz - radius)); z < Z && z < cz + radius; z++)
      for (let y = Math.max(0, Math.ceil(cy - ry)); y < Y && y < cy + ry; y++)
        for (let x = Math.max(0, Math.ceil(cx - radius)); x < X && x < cx + radius; x++) {
          const u = ((x - cx) * ca + (z - cz) * sa) / rx
          const v = ((z - cz) * ca - (x - cx) * sa) / rz
          const inside = 1 - u * u - v * v - ((y - cy) / ry) ** 2
          if (inside > 0) field[x + X * (y + Y * z)] += intensity * inside * inside
        }
  }
  return field
}

function structure(seed) {
  const maps = {
    idx: new Uint8Array(SIZE),
    ex: array(SIZE),
    ey: array(SIZE),
    ez: array(SIZE),
    phi: array(SIZE),
    resistance: array(SIZE),
    multiplier: array(SIZE),
  }
  // Keep the original material stream and grain phases bit-for-bit for v1 files.
  const legacy = seed === DEFAULT_SEED
  const random = generator(legacy ? 9401 : Math.imul(seed, 0x9e3779b1)),
    patch = grid().map(() => random() - 0.5)
  const phaseX = legacy ? 0 : TAU * random()
  const phaseZ = legacy ? 0 : TAU * random()
  const inclusion = legacy ? null : inclusions(random)
  for (let z = 0, i = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++, i++) {
        const u = clamp(((x + 0.5) * NX) / X - 0.5, 0, NX - 1),
          v = clamp(((y + 0.5) * NY) / Y - 0.5, 0, NY - 1)
        const w = clamp(((z + 0.5) * NZ) / Z - 0.5, 0, NZ - 1)
        const a = Math.min(u | 0, NX - 2),
          b = Math.min(v | 0, NY - 2),
          d = Math.min(w | 0, NZ - 2)
        const j = a + b * NX + d * XY
        maps.idx[i] = j
        maps.ex[i] = u - a
        maps.ey[i] = v - b
        maps.ez[i] = w - d
        const coarse = interpolate(patch, j, u - a, v - b, w - d)
        const grain =
          0.25 * Math.sin(0.63 * x + 0.26 * z + 0.31 * y + phaseX) * Math.sin(0.57 * z - 0.74 * y + phaseZ) +
          0.35 * (random() - 0.5)
        const local = clamp((coarse + grain + (inclusion ? inclusion[i] : 0)) * 1.25, -1, 1)
        const phi = 0.23 + 0.052 * local
        const r = Math.min(x, X - x - 1),
          s = Math.min(y, Y - y - 1),
          t = Math.min(z, Z - z - 1)
        const depth = 5 * Math.min(r, s, t)
        const faces = Math.exp(-r * 0.98) + Math.exp(-s * 0.98) + Math.exp(-t * 0.98)
        maps.phi[i] = phi
        maps.resistance[i] = 1 + 0.27 * local
        maps.multiplier[i] =
          (Math.exp(1.0 * local) * (0.53 + 0.47 * faces)) / (1 + 0.061 * depth + 0.006 * depth ** 2)
      }
  return maps
}

const original = structure(DEFAULT_SEED)
const recentSpecimens = new Map()
function specimen(seed = DEFAULT_SEED, material = 'brick') {
  const wood = material === 'birch',
    cast = material === 'concrete'
  if (!validSeed(seed)) throw new RangeError('Номер образца должен быть целым числом от 1 до 2147483647.')
  if (!wood && !cast && seed === DEFAULT_SEED) return original
  const key = cast ? 'concrete-' + seed : wood ? -seed : seed
  const maps =
    recentSpecimens.get(key) ??
    (cast
      ? concreteStructure(seed, original)
      : wood
        ? birchStructure(seed, generator(Math.imul(seed, 0x9e3779b1)), original)
        : structure(seed))
  recentSpecimens.delete(key)
  recentSpecimens.set(key, maps)
  if (recentSpecimens.size > 4) recentSpecimens.delete(recentSpecimens.keys().next().value)
  return maps
}

// Fraction of solid ceramic carrying the load before any weathering.
export function solidFraction(index, seed = DEFAULT_SEED, material = 'brick') {
  return 1 - specimen(seed, material).phi[index]
}

// Analytical integration of dD/dA = (1-D)(1+2D).
export function damageFromDose(cumulative) {
  const remainder = Math.exp(-3 * cumulative)
  return (1 - remainder) / (1 + 2 * remainder)
}

function parameters(config) {
  const c = { ...presets[0], ...config }
  for (const key of ['min', 'max', 'humidity', 'wind', 'rain', 'sun', 'salt']) {
    c[key] = Number.isFinite(+c[key]) ? +c[key] : presets[0][key]
  }
  c.min = clamp(c.min, -90, 90)
  c.max = clamp(c.max, c.min, 90)
  c.wind = clamp(c.wind, 0, 70)
  c.rain = clamp(c.rain, 0, 15000)
  for (const key of ['humidity', 'sun', 'salt']) c[key] = clamp(c[key], 0, 100)
  c.base = Object.hasOwn(ground, c.ground) ? ground[c.ground] : ground.grass
  return c
}

function phase(age) {
  const years = Math.floor(age),
    step = (age - years) * STEPS
  const k = Math.min(STEPS - 1, Math.floor(step))
  return { years, k, f: step - k }
}

function doseAt(physics, at, i) {
  const { years, k, f } = at
  const field = physics.dose,
    j = k * N + i
  return years * field[STEPS * N + i] + lerp(field[j], field[j + N], f)
}

function currentDose(physics, at, origin) {
  const result = grid()
  for (let i = 0; i < N; i++) result[i] = Math.max(0, doseAt(physics, at, i) - doseAt(physics, origin, i))
  return result
}

function interpolateTime(field, at) {
  const result = grid(),
    j = at.k * N
  for (let i = 0; i < N; i++) result[i] = lerp(field[j + i], field[j + N + i], at.f)
  return result
}

function countCycles(physics, at) {
  return at.years * physics.cycles[STEPS] + physics.cycles[at.k]
}

// Changing specimens at fixed weather only needs new material maps. Keep the
// most recent, read-only transport cycle and leave long-term retention to the
// experiment's bounded model cache.
let lastCycle
function climateYear(c) {
  const key = JSON.stringify([c.id, c.min, c.max, c.rain, c.humidity, c.wind, c.sun, c.ground, c.salt])
  if (lastCycle?.key !== key) {
    lastCycle = { key, weatherYear: climate(c) }
  }
  return lastCycle.weatherYear
}
function transportCycle(c, wood) {
  const weatherYear = climateYear(c)
  if (c.material === 'concrete') {
    lastCycle.concrete ??= integrate(c, weatherYear)
    return { weatherYear, physics: lastCycle.concrete }
  }
  if (wood) {
    lastCycle.birch ??= integrateBirch(c, weatherYear, { N, H, DT, STEPS, dx, dy, dz, stencil, record, grid })
    return { weatherYear, physics: lastCycle.birch }
  }
  lastCycle.brick ??= integrate(c, weatherYear)
  return { weatherYear, physics: lastCycle.brick }
}

export function createModel(config = presets[0]) {
  if (config.material === 'steel') {
    const seed = config.seed === undefined ? DEFAULT_SEED : config.seed
    if (!validSeed(seed)) throw new RangeError('Номер образца должен быть целым числом от 1 до 2147483647.')
    const c = parameters(config)
    const year = climateYear(c)
    return createSteelModel(c, year, seed, (years) => readWeather(year, years))
  }
  const wood = config.material === 'birch'
  const cast = config.material === 'concrete'
  const { idx, ex, ey, ez, phi, resistance, multiplier, aggregate, itz } = specimen(
    config.seed,
    config.material,
  )
  const inclusions = cast ? { aggregate, itz } : {}
  // Shared read-only arrays. Sampling and branching never write to this material.
  const properties = Object.freeze({ phi, resistance, multiplier, ...inclusions })
  const { weatherYear, physics } = transportCycle(parameters(config), wood)
  const rotCycle = wood ? { dose: physics.rotDose } : null
  // The secondary exposure travels with the irreversible dose through
  // climate edits. Saved experiments reconstruct both from their history.
  function rotDose(years, initialDose = null, sinceYear = 0) {
    const annual = currentDose(rotCycle, phase(years), phase(sinceYear))
    const result = array(SIZE)
    const previous = initialDose?.rot
    for (let i = 0; i < SIZE; i++)
      result[i] = (previous?.[i] ?? 0) + multiplier[i] * interpolate(annual, idx[i], ex[i], ey[i], ez[i])
    return result
  }
  // Branches inherit irreversible exposure. The new climate supplies its own periodic fields.
  function dose(years, initialDose = null, sinceYear = 0) {
    const base = currentDose(physics, phase(years), phase(sinceYear)),
      target = array(SIZE)
    for (let i = 0; i < SIZE; i++) {
      target[i] =
        (initialDose ? initialDose[i] : 0) + multiplier[i] * interpolate(base, idx[i], ex[i], ey[i], ez[i])
    }
    if (wood) target.rot = rotDose(years, initialDose, sinceYear)
    return target
  }

  // Sample only the cells near a potential fracture. Match the Float32 rounding
  // at both stages of sample() so an event is visible on the very same frame.
  function damageAt(indices, years, initialDose = null, sinceYear = 0, target = array(indices.length)) {
    const base = currentDose(physics, phase(years), phase(sinceYear))
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k]
      const cumulative = Math.fround(
        (initialDose ? initialDose[i] : 0) + multiplier[i] * interpolate(base, idx[i], ex[i], ey[i], ez[i]),
      )
      target[k] = damageFromDose(cumulative)
    }
    return target
  }

  // Invert the same monotone dose as sample() at the requested cells. A full
  // annual dose brackets the crossing, so the search cost does not grow with
  // specimen age. Resolve the 2-hour forcing step to within one minute.
  function lossTimes(indices, initialDose = null, sinceYear = 0, target = new Float64Array(SIZE)) {
    const threshold = Math.log(13) / 3 // damage 0.8, loss 0.5
    const minute = 1 / (365 * 1440)
    const origin = phase(sinceYear)
    const offset = Float64Array.from({ length: N }, (_, k) => doseAt(physics, origin, k))
    const annual = physics.dose.subarray(STEPS * N)
    const taps = [0, 1, NX, NX + 1, XY, XY + 1, XY + NX, XY + NX + 1]
    const partial = grid()
    // Test the final bracket with the same Float32 roundings as sample().
    // Only the eight contributing transport cells are needed.
    function crossed(i, time) {
      if (time < sinceYear) return false
      const j = idx[i],
        at = phase(time)
      for (let h = 0; h < taps.length; h++) {
        const v = j + taps[h]
        partial[v] = Math.max(0, doseAt(physics, at, v) - offset[v])
      }
      const prior = initialDose ? initialDose[i] : 0
      return Math.fround(prior + multiplier[i] * interpolate(partial, j, ex[i], ey[i], ez[i])) >= threshold
    }
    for (let k = 0; k < indices.length; k++) {
      const i = indices[k]
      const prior = initialDose ? initialDose[i] : 0
      if (prior >= threshold) {
        target[i] = sinceYear
        continue
      }
      const j = idx[i],
        x = ex[i],
        y = ey[i],
        z = ez[i],
        scale = multiplier[i]
      const rate = interpolate(annual, j, x, y, z)
      if (rate <= 0) {
        target[i] = Infinity
        continue
      }
      const required = (threshold - prior) / scale + interpolate(offset, j, x, y, z)
      const year = Math.floor(required / rate)
      const remaining = required - year * rate
      let a = 0,
        b = STEPS,
        da = 0,
        db = rate
      while (b - a > 1) {
        const step = (a + b) >>> 1
        const amount = interpolate(physics.dose, step * N + j, x, y, z)
        if (amount < remaining) {
          a = step
          da = amount
        } else {
          b = step
          db = amount
        }
      }
      const estimate = year + (a + (db > da ? (remaining - da) / (db - da) : 0)) / STEPS
      let lo = estimate - minute / 2,
        hi = estimate + minute / 2
      if (crossed(i, lo) || !crossed(i, hi)) {
        // A flat stretch of the seasonal curve can magnify a rounding error.
        // Widen the bracket only for these cells.
        lo = Math.max(sinceYear, year - 1)
        hi = year + 2
        while (hi - lo > minute) {
          const mid = (lo + hi) / 2
          if (mid === lo || mid === hi) break
          if (crossed(i, mid)) hi = mid
          else lo = mid
        }
      }
      target[i] = hi
    }
    return target
  }

  const weather = (years) => readWeather(weatherYear, years)

  function cycles(years, sinceYear = 0) {
    return Math.max(0, countCycles(physics, phase(years)) - countCycles(physics, phase(sinceYear)))
  }

  function sample(years, initialDose = null, sinceYear = 0) {
    const at = phase(years),
      origin = phase(sinceYear)
    const coarseT = interpolateTime(physics.temp, at)
    const coarseS = interpolateTime(physics.water, at)
    const coarseStress = interpolateTime(physics.stress, at)
    const base = currentDose(physics, at, origin)
    const rot = wood ? rotDose(years, initialDose, sinceYear) : null
    const strength = wood ? array(SIZE) : null
    const colonization = wood ? array(SIZE) : null
    let strengthSum = 0,
      rotSum = 0
    const temp = array(SIZE),
      water = array(SIZE),
      ice = array(SIZE),
      stress = array(SIZE)
    const damage = array(SIZE),
      porosity = array(SIZE),
      loss = array(SIZE)
    let boundSum = 0,
      tsum = 0,
      wsum = 0,
      isum = 0,
      ssum = 0,
      dsum = 0,
      psum = 0,
      lost = 0
    for (let i = 0; i < SIZE; i++) {
      const j = idx[i],
        x = ex[i],
        y = ey[i],
        z = ez[i]
      const cumulative = Math.fround(
        (initialDose ? initialDose[i] : 0) + multiplier[i] * interpolate(base, j, x, y, z),
      )
      const D = damageFromDose(cumulative)
      const T = interpolate(coarseT, j, x, y, z)
      const S = interpolate(coarseS, j, x, y, z)
      const saturation = wood
        ? clamp(S + (0.25 * D + 0.45 * (resistance[i] - 1)) * S * (1 - S))
        : cast
          ? clamp(S + (0.39 * D + 0.8 * (resistance[i] - 1)) * S * (1 - S))
          : clamp(S + (D * 0.48 + resistance[i] - 0.99) * S * (1 - S))
      const frost = wood
        ? birchIce(T + physics.freezeShift, saturation)
        : cast
          ? saturation * concreteFrozen(T + physics.freezeShift, saturation)
          : saturation * frozen(T + physics.freezeShift)
      const sigma =
        interpolate(coarseStress, j, x, y, z) * resistance[i] * (wood ? 1 - 0.65 * D : 1 + 0.23 * D)
      const pore = phi[i] + D * (cast ? 0.16 : 0.2)
      temp[i] = T
      water[i] = saturation
      ice[i] = frost
      stress[i] = sigma
      porosity[i] = pore
      damage[i] = D
      loss[i] = smooth(clamp((D - 0.65) / 0.3))
      if (loss[i] >= 0.5) lost++
      else {
        if (wood) {
          boundSum += Math.min(saturation, 0.3)
          strengthSum += strength[i] = birchCohesion(rot[i])
          rotSum += colonization[i] = birchColonization(rot[i])
        }
        tsum += T
        wsum += saturation
        isum += frost
        ssum += sigma
        psum += pore
      }
      dsum += D
    }
    const alive = Math.max(1, SIZE - lost)
    return {
      years,
      weather: weather(years),
      fields: {
        temp,
        water,
        ice,
        stress,
        damage,
        porosity,
        loss,
        ...inclusions,
        ...(wood ? { colonization, strength } : {}),
      },
      stats: {
        temp: tsum / alive,
        water: wsum / alive,
        ice: isum / alive,
        stress: ssum / alive,
        damage: dsum / SIZE,
        porosity: psum / alive,
        loss: lost / SIZE,
        // Nominal free expansion (mm) of a 250 mm gauge relative to 20 °C.
        // The surviving mean temperature is used even when the shape is chipped.
        ...(wood
          ? {
              ...birchDimensions(tsum / alive, lost === SIZE ? null : boundSum / alive),
              strength: strengthSum / alive,
              colonization: rotSum / alive,
            }
          : {
              deltaLength:
                lost === SIZE ? null : 250 * (cast ? concrete.expansion : 7.2e-6) * (tsum / alive - 20),
            }),
        cycles: cycles(years, sinceYear),
      },
    }
  }
  return { sample, dose, damageAt, lossTimes, weather, cycles, material: () => properties }
}

// Display an empty meadow without allocating a specimen or integrating
// a new heat and moisture cycle while the material picker is open.
export function startingWeather() {
  return readWeather(climate(parameters(presets[0])), 0)
}

function readWeather(weatherYear, years) {
  const at = phase(years)
  const weather = {}
  for (const key of WX) {
    const series = weatherYear[key]
    weather[key] = lerp(series[at.k], series[(at.k + 1) % STEPS], at.f)
  }
  return weather
}
