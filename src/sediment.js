// Weathering products in original-cell volume equivalents. This is a reduced
// compartment model, not an estimate of sediment depth or measured service life.
import { presets } from './model.js'

const N = 50 * 13 * 24
const threshold = Math.log(13) / 3
const cache = new WeakMap()
const birchCache = new WeakMap()
const steelCache = new WeakMap()

function empty() {
  const field = () => new Float32Array(N)
  return {
    chips: field(),
    grit: field(),
    fines: field(),
    removed: field(),
    // Soil is a subset of removed, not an extra source of loose particles.
    soil: field(),
    // Fraction of the initial *excess* pore space left in the loose layer.
    looseness: field(),
    totals: { chips: 0, grit: 0, fines: 0, removed: 0, soil: 0, decayed: 0, wind: 0, water: 0 },
  }
}

// Newly detached grains are exposed to the surface weathering regime, not
// the former depth of the cell inside the ceramic. Use the same annual damage
// drivers as the brick, averaged over its outside layer. Rates are per year.
// The size ratios, transport efficiencies and shelter are illustrative.
function rates(model, config, birch) {
  const dose = model.dose(1)
  let sum = 0,
    cells = 0
  for (let i = 0; i < N; i++) {
    const x = i % 50,
      y = Math.floor(i / 50) % 13,
      z = Math.floor(i / 650)
    if (x === 0 || x === 49 || y === 0 || y === 12 || z === 0 || z === 23) {
      sum += dose[i]
      cells++
    }
  }
  const split = sum / (cells * threshold)
  const grind = 0.34 * split
  const wet = config.rain / 1000
  const airborne = (Math.max(0, config.wind - 2) / 4) ** 2 * (1 - config.humidity / 100)
  const transport = { grass: 0.57, soil: 0.76, stone: 1.15, sand: 0.94 }[config.ground] ?? 1
  const mix = { grass: 0.00027, soil: 0.00036, stone: 0, sand: 0.00008 }[config.ground] ?? 0
  if (birch) {
    // Scenario parameters for detached sapwood. Its surface dose already
    // contains weathering and rot. Some losses go straight to decomposition,
    // especially for fine, damp fibres in contact with an organic substrate.
    const contact = { grass: 0.85, soil: 1, stone: 0.35, sand: 0.5 }[config.ground] ?? 0.6
    const humid = Math.max(0, (config.humidity - 55) / 45)
    const moisture = Math.min(1, humid * 0.7 + wet * 0.55) * contact
    // Integrate an illustrative temperature response over the local year.
    let active = 0
    for (let day = 0; day < 365; day++) {
      const t = (model.weather(day / 365).temp + model.weather((day + 0.5) / 365).temp) / 2
      active += Math.max(0, Math.min(1, t / 22, (44 - t) / 13)) / 365
    }
    const decay = moisture * active * (0.054 + 0.64 * split)
    const wash = transport * 0.0045 * wet
    const wind = transport * 4.7 * 0.009 * airborne
    const shred = 1.16 * split
    const powder = 1.43 * split + 0.45 * decay
    return {
      split: shred,
      grind: powder,
      a: shred + decay + 0.05 * wash,
      b: powder + 1.6 * decay + 0.55 * wash,
      c: 2.8 * decay + 4.7 * wash + wind,
      washC: 0.05 * wash,
      washG: 0.55 * wash,
      washF: 4.7 * wash,
      wind,
      decay,
      burial: 0,
      // Humification is only part of biological breakdown. Decay of
      // the slower pool is integrated even after the last fibre has gone.
      humify: { grass: 0.27, soil: 0.31, stone: 0, sand: 0.12 }[config.ground] ?? 0,
      mineralise: 0.065 * decay,
      packing: 0.018 + 0.042 * wet + 0.45 * decay,
    }
  }
  const wash = transport * 0.0016 * wet
  const wind = transport * 4 * 0.0013 * airborne
  const burial = mix * wet
  return {
    split,
    grind,
    a: split + 0.015 * wash + burial,
    b: grind + 0.22 * wash + burial,
    // Fine dust is more easily entrained than sand-size particles and can
    // filter through the soil. Ratios are scenario parameters, not measured.
    c: 4 * wash + wind + 2 * burial,
    washC: 0.015 * wash,
    washG: 0.22 * wash,
    washF: 4 * wash,
    wind,
    burial,
    decay: 0,
    humify: 0,
    mineralise: 0,
    packing: 0.006 + 0.018 * wet,
  }
}

function conditions(model, birch) {
  const { phi, aggregate, itz } = model.material()
  const exposure = new Float32Array(N)
  const initialGrain = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const x = i % 50,
      y = Math.floor(i / 50) % 13,
      z = Math.floor(i / 650)
    const edgeDistance = Math.min(x, 49 - x, z, 23 - z) * 5
    // A catchment proxy. Debris originating low within the footprint is
    // sheltered compared with material washing over an exposed rim.
    const shelter = (1 - Math.exp(-edgeDistance / 14)) * (1 - (0.58 * y) / 12)
    if (aggregate) {
      // Aggregate survives exposure longer than the surrounding paste.
      exposure[i] =
        (1 - 0.67 * shelter) * (0.66 + (0.34 * phi[i]) / 0.13) * (1 - 0.58 * aggregate[i] + 0.37 * itz[i])
      initialGrain[i] = Math.min(
        0.4,
        Math.max(0.09, 0.235 + 0.84 * (phi[i] - 0.13) - 0.053 * aggregate[i] + 0.068 * itz[i]),
      )
    } else if (birch) {
      // Wicking keeps sheltered wood damp. Normalise against the wood
      // porosity reference, independently of the ceramic inventory.
      exposure[i] = (1 - 0.42 * shelter) * (0.5 + 0.5 * (phi[i] / 0.6))
      initialGrain[i] = Math.max(0.18, Math.min(0.34, 0.265 + 0.63 * (phi[i] - 0.6)))
    } else {
      exposure[i] = (1 - 0.72 * shelter) * (phi[i] / 0.23)
      initialGrain[i] = 0.22 + 1.05 * (phi[i] - 0.23)
    }
  }
  return { exposure, initialGrain, powderRatio: birch ? 0.38 : 0.22 }
}

// The same section object is reused by clones. Cache immutable boundary
// inventories, not a mutable "last frame", so queries can arrive in any order.
function prepare(history, index, birch) {
  const section = history[index]
  const inventory = birch ? birchCache : cache
  const saved = inventory.get(section)
  if (saved) return saved
  const prior = index ? prepare(history, index - 1, birch) : null
  const initial = prior ? evolve(prior, section.start, section.dose, threshold) : null
  const model = section.model
  const state = {
    section,
    initial,
    rates: rates(model, { ...presets[0], ...section.config }, birch),
    material: prior?.material ?? conditions(model, birch),
    detached: new Float64Array(N).fill(Infinity),
  }
  inventory.set(section, state)
  return state
}

// Integral of exp(-a*s) exp(-b*(t-s)) over [0,t]. Near coincident
// decay constants the regular expression would lose significant digits.
function transfer(a, b, ea, eb, t) {
  const delta = (a - b) * t
  if (Math.abs(delta) < 1e-4) return ea * t * (1 + delta * (0.5 + delta / 6))
  return (eb - ea) / (a - b)
}

// Exact constant-rate evolution of C -> G -> F with independent export from
// all three classes. The fourth class is the conserved complement. Quantise
// cumulative bins to a shared Float32 dyadic denominator, so even the sum of
// the four stored per-cell floats is exactly 1 (or 0 for intact cells).
const units = 2 ** 24
function evolve(state, years, lost, limit) {
  const { section, rates, material, detached, initial } = state
  const { a, b, c, split, grind } = rates
  const { start, dose } = section
  let pending
  for (let i = 0; i < N; i++) {
    if (lost[i] < limit || detached[i] !== Infinity) continue
    if (dose && dose[i] >= threshold) detached[i] = start
    else (pending ??= []).push(i)
  }
  if (pending) section.model.lossTimes(pending, dose, start, detached)
  const result = empty()
  const { chips, grit, fines, removed, soil } = result
  const { wind, washC, washG, washF, burial, decay, humify, mineralise } = rates
  let soilUnits = 0,
    windUnits = Math.round((initial?.totals.wind ?? 0) * N * units),
    waterUnits = Math.round((initial?.totals.water ?? 0) * N * units)
  let coarseSum = 0,
    grainSum = 0,
    finesSum = 0,
    goneSum = 0
  for (let i = 0; i < N; i++) {
    if (lost[i] < limit) continue
    const inherited = initial && dose[i] >= threshold
    const G = inherited ? initial.grit[i] : material.initialGrain[i]
    const F = inherited ? initial.fines[i] : G * material.powderRatio
    const C = inherited ? initial.chips[i] : 1 - G - F
    const t = Math.max(0, years - detached[i]) * material.exposure[i]
    const ea = Math.exp(-a * t),
      eb = Math.exp(-b * t),
      ec = Math.exp(-c * t)
    const ab = transfer(a, b, ea, eb, t)
    const bc = transfer(b, c, eb, ec, t)
    // The two-step transfer is symmetric in the three exit rates. Pick the
    // better-conditioned denominator, with its Taylor limit at short times.
    let abc
    if ((a + b + c) * t < 1e-4) abc = 0.5 * t * t * (1 - ((a + b + c) * t) / 3)
    else if (Math.abs(a - c) >= Math.abs(b - c)) abc = (bc - ab) / (a - c)
    else abc = (transfer(a, c, ea, ec, t) - ab) / (b - c)
    const coarse = C * ea
    const grain = G * eb + split * C * ab
    const dust = F * ec + grind * G * bc + split * grind * C * abc
    const u = Math.round(coarse * units)
    const v = Math.max(u, Math.min(units, Math.round((coarse + grain) * units)))
    const w = Math.max(v, Math.min(units, Math.round((coarse + grain + dust) * units)))
    coarseSum += chips[i] = u / units
    grainSum += grit[i] = (v - u) / units
    finesSum += fines[i] = (w - v) / units
    goneSum += removed[i] = (units - w) / units
    if (w) {
      const startLoose = inherited ? initial.looseness[i] : 1
      result.looseness[i] = startLoose * Math.exp(-rates.packing * t)
    }
    // Integrate the *outgoing flux* of each reservoir over just this
    // climate interval. Old deposits must never be reassigned to the
    // current weather. Quantise only after computing the relative fluxes.
    const previousSoil = inherited ? initial.soil[i] * units : 0
    const delta = units - w - (inherited ? initial.removed[i] * units : 0)
    if (!delta && !previousSoil) continue
    let remaining = previousSoil
    const survival = mineralise ? Math.exp(-mineralise * t) : 1
    if (delta > 0) {
      // Integrated concentrations from the three local balance equations.
      const ic = a > 0 ? Math.max(0, (C - coarse) / a) : C * t
      const ig = b > 0 ? Math.max(0, (G - grain + split * ic) / b) : G * t
      const iff = c > 0 ? Math.max(0, (F - dust + grind * ig) / c) : F * t
      const rain = washC * ic + washG * ig + washF * iff
      const air = wind * iff
      const fixed = burial * (ic + ig + 2 * iff)
      const organic = decay * (ic + 1.6 * ig + 2.8 * iff)
      const flux = rain + air + fixed + organic
      const exportUnits = flux > 0 ? Math.round((delta * (air + rain)) / flux) : 0
      const airUnits = air > 0 ? Math.min(exportUnits, Math.round((delta * air) / flux)) : 0
      windUnits += airUnits
      waterUnits += exportUnits - airUnits
      if (!decay) remaining += delta - exportUnits
      else if (humify && organic > 0) {
        // Convolution with exp(-mineralise * age) accounts for the time
        // actually spent in humus. Its rate is strictly below a, b and c.
        const hc = C * transfer(a, mineralise, ea, survival, t)
        const hg = (G * survival - grain + split * hc) / (b - mineralise)
        const hf = (F * survival - dust + grind * hg) / (c - mineralise)
        const fraction = Math.max(0, Math.min(1, (decay * (hc + 1.6 * hg + 2.8 * hf)) / organic))
        remaining += (delta - exportUnits) * humify * fraction
      }
    }
    const retained = Math.round(remaining - previousSoil * (1 - survival))
    soilUnits += retained
    soil[i] = retained / units
  }
  const scale = N * units
  result.totals = {
    chips: coarseSum / N,
    grit: grainSum / N,
    fines: finesSum / N,
    removed: goneSum / N,
    soil: soilUnits / scale,
    wind: windUnits / scale,
    water: waterUnits / scale,
    decayed: (goneSum * units - soilUnits - windUnits - waterUnits) / scale,
  }
  return result
}

// Steel loses a continuously varying fraction of each voxel. Reconstruct the
// age distribution from cumulative recession at fixed exposure lags. This
// avoids stepping through years or resetting old oxides at a climate edit.
// The residence times and fractions are illustrative scenario parameters.
const oxideAges = [0.8, 4, 17, 58, 160, 440]
const oxideFields = oxideAges.map(() => new Float32Array(N))
const zero = new Float32Array(N)

function leaching(c) {
  const runoff = { grass: 0.72, soil: 0.86, stone: 1.24, sand: 1.1 }[c.ground] ?? 1
  const wet = c.rain / 650
  const blowing = (Math.max(0, c.wind - 2) / 5) ** 2 * (1 - c.humidity / 100)
  return runoff * (wet * (1 + 0.007 * c.salt) + 0.48 * blowing)
}

function oxideHistory(run, years) {
  const history = run.history
  let j = history.indexOf(run.at(years))
  const earlier = []
  for (let k = 0; k < oxideAges.length; k++) {
    let remaining = oxideAges[k] - (k ? oxideAges[k - 1] : 0)
    while (j >= 0) {
      const { config, start } = history[j]
      const rate = leaching(config)
      const span = (years - start) * rate
      if (span >= remaining && rate > 0) {
        years = Math.max(start, years - remaining / rate)
        break
      }
      remaining -= span
      years = start
      j--
    }
    if (j < 0) earlier.push(zero)
    else {
      const s = history[j]
      earlier.push(s.model.lossField(years, s.dose, s.start, oxideFields[k]))
    }
  }
  return earlier
}

// Leaching removes oxide from the visible surface. A fraction of its
// original metal stays bound in the soil. The rest leaves with air or water.
function paths(c) {
  const rain = (c.rain / 650) * (1 + 0.007 * c.salt)
  const air = 0.48 * (Math.max(0, c.wind - 2) / 5) ** 2 * (1 - c.humidity / 100)
  const capture = { grass: 0.36, soil: 0.29, sand: 0.17, stone: 0 }[c.ground] ?? 0
  const airShare = air / (air + rain || 1)
  return { fixed: capture * (1 - 0.8 * airShare), airShare }
}

function exported(a, b, c, d, e, f, i) {
  return Math.floor(
    (0.015 * a[i] + 0.035 * b[i] + 0.12 * c[i] + 0.24 * d[i] + 0.37 * e[i] + 0.22 * f[i]) * units,
  )
}

// Each climate edit freezes the partition of the oxide already displaced
// at that moment. Cache two cumulative fields only at real rate changes.
function steelPaths(run, index) {
  const section = run.history[index]
  const saved = steelCache.get(section)
  if (saved) return saved
  const { fixed, airShare } = paths(section.config)
  const prev = index ? steelPaths(run, index - 1) : null
  if (prev && prev.fixed === fixed && prev.airShare === airShare) {
    steelCache.set(section, prev)
    return prev
  }
  const state = { fixed, airShare, prior: zero, soil: zero, wind: 0 }
  if (prev) {
    const [a, b, c, d, e, f] = oxideHistory(run, section.start)
    const prior = (state.prior = new Float32Array(N))
    const soil = (state.soil = new Float32Array(N))
    state.wind = prev.wind
    let mobile = 0
    for (let i = 0; i < N; i++) {
      const total = (prior[i] = exported(a, b, c, d, e, f, i))
      const fresh = total - prev.prior[i]
      const retained = Math.round(fresh * prev.fixed)
      soil[i] = prev.soil[i] + retained
      mobile += fresh - retained
    }
    state.wind += Math.round(mobile * prev.airShare)
  }
  steelCache.set(section, state)
  return state
}

function steelSediment(run, frame) {
  const out = empty()
  out.adherent = new Float32Array(N)
  out.totals.adherent = 0
  if (!frame.stats.loss) return out
  const loss = frame.fields.loss
  const fate = steelPaths(run, run.history.indexOf(run.at(frame.years)))
  const [a, b, c, d, e, f] = oxideHistory(run, frame.years)
  let film = 0,
    flakes = 0,
    grit = 0,
    stain = 0,
    removed = 0,
    fixed = 0,
    mobile = 0
  for (let i = 0; i < N; i++) {
    const m = loss[i]
    if (!m) continue
    // Each difference is the metal oxidised during one exposure interval.
    // As the last metal disappears its unsupported crust becomes loose scale.
    const fresh = m - a[i],
      young = a[i] - b[i],
      aged = b[i] - c[i]
    const old = c[i] - d[i],
      settled = d[i] - e[i]
    const crust = 0.914 * fresh + 0.658 * young + 0.196 * aged
    const bond = Math.min(1, (1 - m) * 5)
    const attached = crust * bond
    const chips =
      0.014 * fresh + 0.098 * young + 0.244 * aged + 0.116 * old + 0.024 * settled + (crust - attached)
    const grains =
      0.024 * fresh + 0.091 * young + 0.154 * aged + 0.162 * old + 0.082 * settled + 0.016 * (e[i] - f[i])
    // Cumulative exported metal is a positive, unit-weighted combination
    // of past losses. Rewinding never depends on which frames were displayed.
    const gone = exported(a, b, c, d, e, f, i)
    // Use fixed 24-bit inventory units for export so the ledger cannot
    // move in a dry spell just because another exponent of loss was reached.
    // For the remaining stock, preserve even sub-micron partial cell loss.
    const scale = 2 ** (23 - Math.floor(Math.log2(m)))
    const total = m * scale
    const u = Math.min(total, (gone * scale) / units)
    const v = Math.min(total, u + Math.max(0, Math.round(attached * scale)))
    const w = Math.min(total, v + Math.max(0, Math.round(chips * scale)))
    const t = Math.min(total, w + Math.max(0, Math.round(grains * scale)))
    removed += out.removed[i] = u / scale
    const newFlux = out.removed[i] * units - fate.prior[i]
    const retained = Math.round(newFlux * fate.fixed)
    mobile += newFlux - retained
    fixed += out.soil[i] = (fate.soil[i] + retained) / units
    film += out.adherent[i] = (v - u) / scale
    flakes += out.chips[i] = (w - v) / scale
    grit += out.grit[i] = (t - w) / scale
    stain += out.fines[i] = (total - t) / scale
    // Only the detached part of each age cohort contributes to packing.
    // The oxide ages already advance with the local leaching clock.
    if (total > v) {
      const loose =
        fresh * (1 - 0.914 * bond) +
        0.7 * young * (0.985 - 0.658 * bond) +
        0.32 * aged * (0.95 - 0.196 * bond) +
        0.08 * old * 0.83 +
        0.01 * settled * 0.59
      out.looseness[i] = Math.max(0, Math.min(1, (loose * scale) / (total - v)))
    }
  }
  const wind = fate.wind + Math.round(mobile * fate.airShare)
  out.totals = {
    adherent: film / N,
    chips: flakes / N,
    grit: grit / N,
    fines: stain / N,
    removed: removed / N,
    soil: fixed / N,
    decayed: 0,
    wind: wind / (units * N),
    water: ((removed - fixed) * units - wind) / (units * N),
  }
  return out
}

export function sedimentState(run, frame) {
  const section = run.at(frame.years)
  const kind = frame.material ?? run.material ?? section.config.material
  if (kind === 'steel') return steelSediment(run, frame)
  if (!frame.stats.loss) return empty()
  const birch = kind === 'birch'
  const state = prepare(run.history, run.history.indexOf(section), birch)
  return evolve(state, frame.years, frame.fields.loss, 0.5)
}
