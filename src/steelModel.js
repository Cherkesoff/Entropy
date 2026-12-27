// Uncoated carbon steel. This is a reduced model of film-controlled corrosion.
// See docs/steel.md for the assumptions, units and sources.
const NX = 50,
  NY = 13,
  NZ = 24,
  N = NX * NY * NZ
const FACE = [NY * NZ, NY * NZ, NX * NZ, NX * NZ, NX * NY, NX * NY]
const FRONT_SIZE = FACE.reduce((sum, n) => sum + n, 0)
const AREA = FACE.map((n) => n * 25e-6) // exposed m² of one initial face
const SIZE = [250, 250, 65, 65, 120, 120] // normal dimensions, mm
const HEAT_CAPACITY = 7850 * 480 * 0.25 * 0.065 * 0.12 // J/K
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const lerp = (a, b, t) => a + t * (b - a)
const float = (n) => new Float32Array(n)
const faces = () => FACE.map(float)
const cyclesCache = new WeakMap()

// One thermal mass plus quasi-steady gradients in a highly conductive block.
// Surface stores hold liquid + ice in units of 0.1 mm equivalent water.
function integrate(c, w) {
  const count = w.temp.length,
    dt = (365 * 86400) / count
  const bulk = float(count + 1),
    cycles = float(count + 1)
  const film = float(6 * (count + 1)),
    frost = float(6 * (count + 1)),
    delta = float(6 * (count + 1))
  const exposure = new Float64Array(12 * (count + 1))
  const salt = c.salt / 100
  const water = float(6),
    ice = float(6),
    heat = float(6),
    exchange = float(6),
    cooling = float(6)
  const hold = { stone: 0.07, sand: 0.28, grass: 0.72, soil: 0.94 }[c.ground] ?? 0.72
  let T = w.temp[0],
    freezes = 0,
    frozen = false
  for (let step = -count; step < count; step++) {
    const k = (step + count) % count
    const air = w.temp[k],
      wind = w.wind[k],
      snow = w.snowCover[k]
    const conv = 6 + 3.5 * wind,
      rh = w.humidity[k] / 100
    const irradiance = 505 * (1 - 0.68 * clamp(w.rain[k] + w.snow[k]))
    const runoff = w.flux[k]
    let input = 0,
      hA = 0
    for (let f = 0; f < 6; f++) {
      const component = f < 2 ? w.directX[k] : f < 4 ? w.directY[k] : w.directZ[k]
      const solar = irradiance * Math.max(0, (f & 1 ? 1 : -1) * component) + 52 * w.sun[k]
      const sky = air - (f === 3 ? 9 : 4) * (1 - rh) * (1 - w.light[k])
      if (f === 2) {
        exchange[f] = c.base.h
        heat[f] = c.base.h * w.groundT[k]
      } else {
        const bare = f === 3 ? 1 - snow : 1
        const insulation = f === 3 ? 1 / (1 + snow * 0.16 * (conv + 4)) : 1
        exchange[f] = (conv + 4) * insulation
        heat[f] = (conv * air + 4 * sky) * insulation + bare * solar
      }
      heat[f] -= cooling[f]
      hA += AREA[f] * exchange[f]
      input += AREA[f] * heat[f]
    }
    const equilibrium = input / hA
    T = equilibrium + (T - equilibrium) * Math.exp((-dt * hA) / HEAT_CAPACITY)
    const out = step + 1
    let hasIce = false
    for (let f = 0; f < 6; f++) {
      const bottom = f === 2,
        top = f === 3
      const deviation = ((heat[f] - exchange[f] * T) * SIZE[f]) / (6000 * 52)
      const local = T + deviation
      const surfaceRH = clamp(rh * Math.exp(0.06 * (air - local)), 0, 1.4)
      // Hygroscopic surface deposits let the electrolyte persist after rain.
      const uptake = clamp((surfaceRH - 0.82 + 0.24 * salt) / 0.23)
      const adsorbed = (0.17 + 0.24 * salt) * uptake * uptake
      const damp = bottom ? hold * clamp((w.groundS[k] - 0.08) / 0.66) : 0
      const rain = bottom ? 0.09 * hold : top ? 0.87 : 0.035 + wind * (f === 4 ? 0.012 : 0.027)
      const inputWater = 10 * rain * runoff + 0.5 * Math.max(0, surfaceRH - 0.98)
      const wet = clamp(Math.max(water[f] + inputWater, adsorbed, damp))
      const frostFraction = clamp((-local - 3.3 * salt) / 2.2)
      const drying =
        (0.65 + 0.2 * wind) *
        Math.exp(clamp(0.044 * local, -2, 2)) *
        Math.max(0, 1 - surfaceRH) *
        (bottom ? 0.21 : top ? 1 - snow : 1)
      const next = Math.max(adsorbed, damp, wet * Math.exp(-drying * (1 - 0.96 * frostFraction)))
      const before = water[f] - ice[f]
      const liquid = next * (1 - frostFraction)
      const frozenWater = next - liquid
      cooling[f] = (0.1 / dt) * (2.45e6 * (wet - next) - 333500 * (frozenWater - ice[f]))
      if (frozenWater > 0.02) hasIce = true
      water[f] = next
      ice[f] = frozenWater
      if (step < 0) continue
      const j = out * 6 + f
      film[j] = next
      frost[j] = frozenWater
      delta[j] = deviation
      // Thin-film electrolyte availability with an oxygen penalty in a thick
      // film. Oxidation accelerates when wet metal is re-aerated on drying.
      const reactive = (liquid / (liquid + 0.075)) * (1 - 0.25 * liquid) * (1 - frostFraction)
      const dryingCycle = clamp(before - liquid) * (1 - frostFraction)
      const thermal = Math.exp(clamp(0.033 * (local - 15), -1.3, 0.75))
      const soil = bottom ? 0.86 + 0.34 * hold : 1
      const increment = (0.084 * thermal * (reactive + 0.41 * dryingCycle) * (1 + 3.65 * salt) * soil) / count
      const offset = out * 12 + f
      exposure[offset] = exposure[offset - 12] + increment
      exposure[offset + 6] = exposure[offset - 6] + increment * (0.28 + 1.15 * salt + 0.56 * dryingCycle)
    }
    if (step >= 0) {
      if (hasIce && !frozen) freezes++
      bulk[out] = T
      cycles[out] = freezes
    }
    frozen = hasIce
  }
  for (const field of [film, frost, delta]) field.copyWithin(0, 6 * count)
  bulk[0] = bulk[count]
  return { bulk, film, frost, delta, exposure, cycles, count }
}

// Seeded surface susceptibility and local pit nuclei. These maps stay in
// material coordinates through seasonal changes and climate edits.
const specimens = new Map()
function specimen(seed) {
  if (specimens.has(seed)) return specimens.get(seed)
  let state = Math.imul(seed, 0x9e3779b1) >>> 0
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const spread = faces(),
    pits = faces(),
    staining = faces(),
    pinning = faces()
  for (let f = 0; f < 6; f++) {
    const width = f < 2 ? NY : NX,
      height = FACE[f] / width
    const phase = 2 * Math.PI * random(),
      phase2 = 2 * Math.PI * random()
    for (let j = 0; j < FACE[f]; j++) {
      const u = j % width,
        v = Math.floor(j / width)
      const vein =
        0.45 * Math.sin(u * 0.34 + v * 0.27 + phase) +
        0.35 * Math.cos(v * 0.61 - u * 0.18 + phase2) +
        0.2 * Math.sin(1.6 * u + 1.8 * v)
      const texture = vein + 0.64 * (random() - 0.5)
      const rim = Math.exp(-Math.min(u, v, width - u - 1, height - v - 1) / 1.6)
      const foot = f === 2 || f === 3 ? 0 : Math.exp(-(f < 2 ? u : v) / 2)
      spread[f][j] = Math.exp(0.38 * texture) * (0.88 + 0.26 * rim + 0.43 * foot)
      staining[f][j] = Math.exp(1.42 * texture + 0.8 * (random() - 0.5))
      pinning[f][j] = 0.001 + 0.026 * random()
    }
    for (let p = 0; p < FACE[f] * 0.022; p++) {
      const u0 = width * random(),
        v0 = height * random(),
        sigma = 0.5 + 0.88 * random()
      const growth = 0.35 + 1.28 * random()
      for (let v = Math.max(0, Math.floor(v0 - 3 * sigma)); v < height && v <= v0 + 3 * sigma; v++)
        for (let u = Math.max(0, Math.floor(u0 - 3 * sigma)); u < width && u <= u0 + 3 * sigma; u++) {
          const r2 = ((u - u0) ** 2 + (v - v0) ** 2) / (sigma * sigma)
          const i = u + width * v
          pits[f][i] = Math.max(pits[f][i], growth * Math.exp(-0.5 * r2))
        }
    }
  }
  const material = { spread, pits, staining, pinning }
  if (specimens.size >= 6) specimens.delete(specimens.keys().next().value)
  specimens.set(seed, material)
  return material
}

function phase(t, count) {
  const year = Math.floor(t),
    at = (t - year) * count
  const step = Math.min(count - 1, Math.floor(at))
  return { year, step, u: at - step }
}

function at(series, time, length, i) {
  const k = time.step * length + i
  return lerp(series[k], series[k + length], time.u)
}

// Sum of two monotone losses: a decelerating, partially protective oxide
// layer and extra local penetration in pits. No seasonal reset or preset age.
function front(material, dose, depths) {
  const { spread, pits, pinning } = material
  for (let f = 0; f < 6; f++) {
    const general = dose[f],
      localized = dose[6 + f]
    const h = 0.042
    const depth = 0.091 * general + 0.909 * h * (Math.sqrt(1 + (2 * general) / h) - 1)
    const map = depths[f]
    for (let i = 0; i < map.length; i++) {
      const pit = Math.max(0, localized - pinning[f][i])
      const extra = (pits[f][i] * (5.2 * pit)) / (1 + 0.56 * pit)
      map[i] = Math.min(SIZE[f], spread[f][i] * depth + extra)
    }
  }
  return depths
}

// Intersection of each 5 mm cell with all six surviving intervals. Opposite
// faces may meet inside the very same cell. Counting their losses separately
// would double-count steel at edges and could make the inventory negative.
function lossVolume(depths, target) {
  const [xm, xp, ym, yp, zm, zp] = depths
  let total = 0
  for (let z = 0, i = 0; z < NZ; z++)
    for (let y = 0; y < NY; y++) {
      const a = y + NY * z
      for (let x = 0; x < NX; x++, i++) {
        const b = x + NX * z,
          c = x + NX * y
        const vx = Math.max(0, Math.min(5, 250 - xp[a] - 5 * x) - Math.max(0, xm[a] - 5 * x))
        const vy = Math.max(0, Math.min(5, 65 - yp[b] - 5 * y) - Math.max(0, ym[b] - 5 * y))
        const vz = Math.max(0, Math.min(5, 120 - zp[c] - 5 * z) - Math.max(0, zm[c] - 5 * z))
        const loss = Math.fround(1 - (vx * vy * vz) / 125)
        if (target) target[i] = loss
        total += loss
      }
    }
  return total / N
}

export function createSteelModel(config, weatherYear, seed, weather) {
  if (!cyclesCache.has(weatherYear)) cyclesCache.set(weatherYear, integrate(config, weatherYear))
  const cycle = cyclesCache.get(weatherYear),
    material = specimen(seed)
  const { count, exposure } = cycle
  const scratch = faces()
  function dose(years, initialDose = null, sinceYear = 0) {
    const now = phase(years, count),
      start = phase(sinceYear, count),
      out = new Float64Array(12)
    for (let i = 0; i < 12; i++) {
      const annual = exposure[count * 12 + i]
      out[i] =
        (initialDose?.[i] ?? 0) +
        Math.max(0, (now.year - start.year) * annual + at(exposure, now, 12, i) - at(exposure, start, 12, i))
    }
    return out
  }
  function lossField(years, initialDose = null, sinceYear = 0, target = float(N)) {
    lossVolume(front(material, dose(years, initialDose, sinceYear), scratch), target)
    return target
  }
  function lossFraction(years, initialDose = null, sinceYear = 0) {
    return lossVolume(front(material, dose(years, initialDose, sinceYear), scratch))
  }
  function cycles(years, sinceYear = 0) {
    const now = phase(years, count),
      start = phase(sinceYear, count)
    return (now.year - start.year) * cycle.cycles[count] + cycle.cycles[now.step] - cycle.cycles[start.step]
  }
  function sample(years, initialDose = null, sinceYear = 0) {
    const time = phase(years, count)
    const depths = front(material, dose(years, initialDose, sinceYear), faces())
    const loss = float(N),
      temp = float(N),
      stress = float(N),
      water = float(N),
      ice = float(N),
      damage = float(N)
    const lost = lossVolume(depths, loss)
    const heat = at(cycle.bulk, time, 1, 0)
    const film = [],
      frost = [],
      delta = [],
      coating = faces()
    let penetration = 0,
      maxPit = 0
    for (let f = 0; f < 6; f++) {
      film[f] = at(cycle.film, time, 6, f)
      frost[f] = at(cycle.frost, time, 6, f)
      delta[f] = at(cycle.delta, time, 6, f)
      for (let j = 0; j < FACE[f]; j++) {
        const d = depths[f][j]
        penetration += d
        maxPit = Math.max(maxPit, d)
        coating[f][j] = 1 - Math.exp((-d * material.staining[f][j]) / 0.041)
      }
    }
    let countFilm = 0,
      damp = 0,
      frozen = 0,
      rustSum = 0,
      airArea = 0
    let stressSum = 0,
      tempSum = 0,
      damageSum = 0
    const distances = new Float64Array(6)
    const gradient = (u, a, b) => 0.5 * ((b - a) * u + (a + b) * (u * u - 1 / 3))
    for (let z = 0, i = 0; z < NZ; z++) {
      const gz = gradient((2 * z + 1) / NZ - 1, delta[4], delta[5])
      for (let y = 0; y < NY; y++) {
        const a = y + NY * z
        const gy = gz + gradient((2 * y + 1) / NY - 1, delta[2], delta[3])
        for (let x = 0; x < NX; x++, i++) {
          const b = x + NX * z,
            c = x + NX * y
          const thermal = gy + gradient((2 * x + 1) / NX - 1, delta[0], delta[1])
          temp[i] = heat + thermal
          distances[0] = 5 * x + 2.5 - depths[0][a]
          distances[1] = 247.5 - 5 * x - depths[1][a]
          distances[2] = 5 * y + 2.5 - depths[2][b]
          distances[3] = 62.5 - 5 * y - depths[3][b]
          distances[4] = 5 * z + 2.5 - depths[4][c]
          distances[5] = 117.5 - 5 * z - depths[5][c]
          let oxide = 0,
            wet = 0,
            cold = 0
          for (let f = 0; f < 6; f++) {
            const d = distances[f]
            if (Math.abs(d) > 5) continue
            const j = f < 2 ? a : f < 4 ? b : c
            oxide = Math.max(oxide, coating[f][j])
            wet = Math.max(wet, film[f])
            cold = Math.max(cold, frost[f])
            if (d > -2.5 && d <= 2.5 && loss[i] < 1) {
              countFilm++
              damp += film[f]
              frozen += frost[f]
              if (f !== 2) {
                rustSum += coating[f][j]
                airArea++
              }
            }
          }
          water[i] = wet
          ice[i] = cold
          damage[i] = oxide
          stress[i] = 0.95 * Math.abs(thermal) + 1.4 * oxide * (0.44 + 0.56 * wet)
          tempSum += (1 - loss[i]) * temp[i]
          stressSum += (1 - loss[i]) * stress[i]
          damageSum += (1 - loss[i]) * oxide
        }
      }
    }
    const remaining = Math.max(1e-8, N * (1 - lost))
    const meanTemp = tempSum / remaining
    return {
      years,
      weather: weather(years),
      fields: { temp, stress, water, ice, damage, porosity: loss, loss, depths, coating },
      stats: {
        temp: meanTemp,
        water: damp / (countFilm || 1),
        ice: frozen / (countFilm || 1),
        stress: stressSum / remaining,
        damage: damageSum / remaining,
        porosity: lost,
        loss: lost,
        penetration: penetration / FRONT_SIZE,
        maxPit,
        rust: rustSum / (airArea || 1),
        deltaLength: lost === 1 ? null : 250 * 12e-6 * (meanTemp - 20),
        cycles: cycles(years, sinceYear),
      },
    }
  }
  return { weather, dose, cycles, sample, lossField, lossFraction }
}
