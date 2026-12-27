// Uncoated flat-sawn silver birch. X is longitudinal, Y radial, Z tangential.
// Water and ice are kg/kg of oven-dry wood. No bark or preservative coating.
// The temperatures and moisture history drive a relative deterioration index.
// This is not a calibrated lifetime predictor for a specific board.
//
// Glass & Zelinka, Wood Handbook (2021), ch. 4, especially eq. 4-5 and 4-7.
// https://research.fs.usda.gov/download/treesearch/62243.pdf
// Luostarinen & Verkasalo, Silva Fennica Monographs 1, p. 40, Betula pendula.
// https://silvafennica.fi/pdfMono/1#page=40
// Background for warm/wet exposure (the simplified kinetics below are ours).
// https://research.uni-hannover.de/en/publications/dose-response-relationships-between-wood-moisture-content-wood-te/

import { birchAnatomy, grainTraits } from './birchAnatomy.js'
const boundLimit = 0.3
const reference = 0.12
export const birchDryDensity = 610
const density = birchDryDensity
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const smooth = (x) => x * x * (3 - 2 * x)

// Hailwood–Horrobin fit with metric coefficients from the Wood Handbook.
// Relative humidity is fractional. Below zero, use the low-temperature limit
// and separately reduce transport through frozen pores.
export function equilibriumWater(temp, humidity) {
  const t = clamp(temp, 0, 65)
  const w = 349 + 1.29 * t + 0.0135 * t * t
  const k = 0.805 + 0.000736 * t - 0.00000273 * t * t
  const k1 = 6.27 - 0.00938 * t - 0.000303 * t * t
  const k2 = 1.91 + 0.0407 * t - 0.000293 * t * t
  const u = k * clamp(humidity),
    v = k1 * u,
    z = v * k2 * u
  return Math.min(boundLimit, (18 / w) * (u / (1 - u) + (v + 2 * z) / (1 + v + z)))
}

function frozen(t) {
  // The simplified model freezes only water in excess of cell-wall saturation.
  return t < 0 ? -t / (1.7 - t) : 0
}

export function birchIce(t, water) {
  return Math.max(0, water - boundLimit) * frozen(t)
}

// Irreversible rot index in the reference volume. The saturating loss of
// cohesion is evaluated using the SAME dose in the grain graph.
export function birchCohesion(rot) {
  const d = 1.1 * rot
  return 0.012 + 0.988 / (1 + d * d)
}

export function birchColonization(rot) {
  return -Math.expm1(-3.2 * rot)
}

export function birchDimensions(temperature, bound) {
  // Shrinkage coefficients are relative to the saturated dimension. Correct
  // the denominator because the nominal dimensions refer to 12% moisture.
  function change(mm, coefficient) {
    return bound === null
      ? null
      : (mm * coefficient * (bound - reference)) / (boundLimit - coefficient * (boundLimit - reference))
  }
  return {
    deltaLength: bound === null ? null : 250 * 3.8e-6 * (temperature - 20),
    deltaLong: change(250, 0.006),
    deltaHeight: change(65, 0.053),
    deltaWidth: change(120, 0.078),
  }
}

// Parallel bands with a slowly wandering direction, heterogeneous vessels
// and broad patches of locally denser fibre. All share the same specimen seed.
export function birchStructure(seed, random, lattice) {
  const size = lattice.idx.length
  const phi = new Float32Array(size),
    resistance = new Float32Array(size),
    multiplier = new Float32Array(size)
  const tree = birchAnatomy(seed)
  const wave = 2 * Math.PI * random()
  const tracts = Float32Array.from({ length: 13 * 24 }, () => random() - 0.5)
  for (let z = 0, i = 0; z < 24; z++)
    for (let y = 0; y < 13; y++)
      for (let x = 0; x < 50; x++, i++) {
        const { band: ring, knot } = grainTraits(tree, x * 5 - 122.5, y * 5 + 2.5, z * 5 - 57.5)
        const band = Math.sin(0.55 * z + 0.048 * x + 0.28 * y + wave)
        const trait = clamp(
          0.43 * ring + 0.25 * band + 0.72 * tracts[z * 13 + y] + 0.16 * (random() - 0.5),
          -1,
          1,
        )
        const dx = Math.min(x, 49 - x),
          dy = Math.min(y, 12 - y),
          dz = Math.min(z, 23 - z)
        const depth = 5 * Math.min(dx, dy, dz)
        // The freshly cut ends expose vessels along X. Soil contact exposes
        // the lower growth bands to prolonged wetting. Attenuate into the core.
        const exposed =
          0.66 + 0.68 * Math.exp(-dx / 2) + 0.31 * Math.exp(-dy) + 0.31 * Math.exp(-dz) + 0.18 * Math.exp(-y)
        phi[i] = 0.6 + 0.075 * trait
        resistance[i] = (1 + 0.24 * trait) * (1 + 0.21 * knot)
        multiplier[i] =
          (Math.exp(0.82 * trait) * exposed * (1 + 0.38 * knot)) / (1 + 0.041 * depth + 0.0025 * depth ** 2)
      }
  return { idx: lattice.idx, ex: lattice.ex, ey: lattice.ey, ez: lattice.ez, phi, resistance, multiplier }
}

export function integrateBirch(c, w, mesh) {
  const { N, H, DT, STEPS, dx, dy, dz, stencil, record, grid } = mesh
  const temp = record(),
    water = record(),
    stress = record(),
    dose = record(),
    rotDose = record()
  const cycles = new Float32Array(STEPS + 1)
  const T = grid().fill(w.temp[0]),
    storage = grid(),
    forcing = grid()
  const load = grid(),
    decay = grid(),
    damp = grid(),
    mobility = grid(),
    ice = grid(),
    sunshine = grid()
  let S = grid().fill(reference),
    next = grid(),
    cold = false,
    count = 0
  // Directional effective conductivity and moisture diffusivity. Each internal
  // transfer is charged to its source and credited to the adjacent volume.
  const kx = 0.365 / dx ** 2,
    ky = 0.184 / dy ** 2,
    kz = 0.155 / dz ** 2
  const ax = (3.8e-9 * DT) / (2 * dx ** 2)
  const ay = (3.3e-10 * DT) / (2 * dy ** 2)
  const az = (2.2e-10 * DT) / (2 * dz ** 2)
  const freezeShift = (1.2 * c.salt) / 100
  // One warm-up cycle for slow transverse moisture redistribution. The 12%
  // reference dimension is retained even when the outdoor equilibrium differs.
  for (let step = -STEPS; step < STEPS; step++) {
    const t = (step + STEPS) % STEPS
    const air = w.temp[t],
      wind = w.wind[t],
      rh = w.humidity[t] / 100
    const snow = w.snowCover[t],
      bare = 1 - snow
    const drip = w.flux[t]
    const h = 6.5 + 3.2 * wind,
      roof = h / (1 + snow * h * 0.19)
    const groundT = w.groundT[t] * (1 - 0.55 * snow)
    const sky = air - 1.6 * (1 - rh) * (1 - w.light[t])
    const soilWater = equilibriumWater(groundT, rh) + 0.75 * Math.max(0, w.groundS[t] - 0.24)
    const direct = 485 * (1 - 0.62 * clamp(w.rain[t] + w.snow[t]))
    const diffuse = 47 * w.sun[t]
    for (let i = 0; i < N; i++) {
      next[i] = S[i]
      mobility[i] = (0.62 + 2.8 * clamp((S[i] - 0.1) / 0.4)) * (1 - 0.91 * frozen(T[i] + freezeShift))
    }
    for (let i = 0; i < N; i++) {
      const n = stencil[i],
        a = n.x1,
        b = n.y1,
        d = n.z1
      const qx = ax * (S[a] - S[i]) * (mobility[a] + mobility[i])
      const qy = ay * (S[b] - S[i]) * (mobility[b] + mobility[i])
      const qz = az * (S[d] - S[i]) * (mobility[d] + mobility[i])
      next[i] += qx + qy + qz
      next[a] -= qx
      next[b] -= qy
      next[d] -= qz
    }
    for (let i = 0; i < N; i++) {
      const n = stencil[i],
        old = T[i],
        s = S[i]
      const ends = Math.abs(n.sx) / dx,
        faces = Math.abs(n.sz) / dz
      const sunlight =
        direct *
          (Math.max(0, n.sx * w.directX[t]) / dx +
            Math.max(0, n.sz * w.directZ[t]) / dz +
            n.top * w.directY[t] * bare) +
        diffuse * (n.top * bare + n.sides)
      sunshine[i] = sunlight
      const convection = n.sides * h + n.top * roof
      const ground = n.base * c.base.h
      // Approximate the surface vapour pressure from the air and local wood
      // temperatures. Capillary uptake and sorption are distinct boundary fluxes.
      const surfaceRH = clamp(rh * Math.exp(0.057 * (air - old)))
      const eq = equilibriumWater(old, surfaceRH)
      const thaw = 1 - 0.94 * frozen(old + freezeShift)
      const exchange = H * (0.00037 + 0.0001 * wind) * (n.top * bare + 1.65 * ends + 0.85 * faces)
      const evap = clamp(Math.min(0.18, exchange) * (s - eq), -0.006, 0.021) * thaw
      const contact = n.base ? H * c.base.k * (soilWater - s) * thaw : 0
      const wetted =
        (drip / density) *
        (0.4 * n.top + (0.085 + 0.068 * wind) * ends + (0.018 + 0.022 * wind) * faces * (n.sz < 0 ? 0.62 : 1))
      next[i] = clamp(next[i] + wetted + contact - evap, 0, 0.98)
      // Effective heat capacity includes fusion of the unbound water only.
      const span = 1.3 + 0.2 * Math.abs(air - old)
      const slope = (frozen(old + freezeShift - span) - frozen(old + freezeShift + span)) / (2 * span)
      const capacity = (density * (1450 + 4180 * s + 333500 * Math.max(0, s - boundLimit) * slope)) / DT
      forcing[i] =
        capacity * old + convection * sky + ground * groundT + sunlight - (evap * density * 2.45e6) / DT
      storage[i] = 1 / (capacity + convection + ground + 2 * (kx + ky + kz))
    }
    for (let it = 0; it < 9; it++)
      for (let i = 0; i < N; i++) {
        const n = stencil[i]
        const equilibrium =
          (forcing[i] + kx * (T[n.x0] + T[n.x1]) + ky * (T[n.y0] + T[n.y1]) + kz * (T[n.z0] + T[n.z1])) *
          storage[i]
        T[i] += 1.22 * (equilibrium - T[i])
      }
    let mean = 0,
      boundMean = 0
    for (let i = 0; i < N; i++) {
      mean += T[i]
      boundMean += Math.min(next[i], boundLimit)
    }
    mean /= N
    boundMean /= N
    if (mean <= -0.8 - freezeShift && !cold) {
      count++
      cold = true
    } else if (mean >= 0.1 - freezeShift) cold = false
    const out = (step + 1) * N
    for (let i = 0; i < N; i++) {
      const n = stencil[i],
        s = next[i],
        tempC = T[i]
      const bound = Math.min(s, boundLimit)
      const swelling = Math.abs(bound - Math.min(S[i], boundLimit))
      const frost = birchIce(tempC + freezeShift, s)
      const mismatch = (0.078 * Math.abs(bound - boundMean)) / boundLimit
      // Partial restraint: intact neighbours carry more stress across the grain.
      const pressure = 84 * mismatch + 0.013 * Math.abs(tempC - mean) + 1.2 * frost
      // Sustained moisture and warmth favour decay. Cold days, dry cells and
      // oxygen deprivation in heavily waterlogged tissue limit the rate.
      const wet = smooth(clamp((s - 0.24) / 0.17))
      const warm = smooth(clamp(tempC / 24)) * smooth(clamp((43 - tempC) / 14))
      const active = wet * warm * (1 - 0.66 * clamp((s - 0.74) / 0.24))
      damp[i] += (active - damp[i]) * (active > damp[i] ? 0.02 : 0.014)
      if (step >= 0) {
        const rot = (0.85 * active * Math.sqrt(damp[i]) * (n.base ? 1.25 : 1)) / STEPS
        decay[i] += rot
        const checks = 0.0012 * swelling * (0.12 + Math.min(1.5, pressure / 2))
        const freezing = 0.0014 * Math.max(0, frost - ice[i])
        const radiation = (0.008 * sunshine[i] * dy) / (530 * STEPS)
        const wear =
          (n.top + n.sides) *
          dy *
          (drip * 6e-7 + (c.ground === 'sand' ? H * wind ** 3 * 1.2e-9 * (1 - rh) : 0))
        load[i] += rot + checks + freezing + radiation + wear
      }
      if (step >= -1) {
        temp[out + i] = tempC
        water[out + i] = s
        stress[out + i] = pressure
        dose[out + i] = load[i]
        rotDose[out + i] = decay[i]
      }
      ice[i] = frost
    }
    if (step === -1) count = 0
    if (step >= 0) cycles[step + 1] = count
    const swap = S
    S = next
    next = swap
  }
  for (const field of [temp, water, stress]) field.copyWithin(0, STEPS * N)
  return { temp, water, stress, dose, rotDose, cycles, freezeShift }
}
