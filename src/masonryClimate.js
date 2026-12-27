// Two-hour heat and moisture reservoirs for the intact wall. Each joint
// exchanges water with the bricks on either side of it through finite
// hydraulic conductance, using equal and opposite volume increments.
const STEPS = 4380
const SLICES = 60
const INTERVAL = STEPS / SLICES
const sat = (x) => Math.max(0, Math.min(1, x))
export function frozenFraction(temp, salt) {
  const under = Math.max(0, -temp - 2 * salt)
  return (0.96 * under) / (1.65 + under)
}

function drivers(model) {
  // The actual multi-cell ceramic model supplies the cumulative action
  // of thermal cycling, frost, wetting/drying and salts across one year.
  const reference = new Float64Array(SLICES + 1)
  for (let k = 1; k <= SLICES; k++) {
    const d = model.dose(k / SLICES)
    let sum = 0
    for (let i = 0; i < d.length; i++) sum += d[i]
    reference[k] = Math.max(reference[k - 1], sum / d.length)
  }
  return reference
}

export function masonryClimate(c, model, layout) {
  const { elements, wall } = layout
  const n = elements.length
  const table = () => new Float32Array((STEPS + 1) * n)
  const temp = table(),
    water = table(),
    stress = table()
  const profile = new Float64Array((SLICES + 1) * n)
  const reference = drivers(model)
  const state = () => new Float64Array(n)
  const T = state(),
    S = state(),
    wet = state(),
    frozen = state(),
    load = state(),
    moisture = state(),
    cycling = state(),
    iceGrowth = state()
  const salt = c.salt / 100
  const ground = { grass: 0.75, soil: 1, stone: 0.06, sand: 0.29 }[c.ground] ?? 0.55
  const elementsData = elements.map((e) => {
    const m = e.kind === 'mortar',
      lime = m && c.mortar === 'lime'
    const uptake = !m ? 0.86 : lime ? 1.16 : 0.53
    const conductance = !m ? 1 : lime ? 1.22 : 0.78
    const top = !wall || (e.row === 5 && (!m || e.vertical)) ? e.sx * e.sz : 0
    const ends = Math.abs(e.x) + e.sx / 2 >= layout.width / 2 - 0.01 ? e.sy * e.sz : 0
    const face = e.sx * e.sy
    const capacity = e.sx * e.sy * e.sz * e.phi
    const footprint = top / capacity
    const side = (face + ends * 0.6) / capacity
    const air = (2 * face + top + ends) / capacity
    const base = e.row === 0 && (!m || e.vertical) ? ground : 0
    const inertia = 1 - Math.exp((-7200 * 10 * air * e.phi) / 1500)
    const exposure = wall ? 0.53 + 0.23 * (top > 0) + 0.19 * base + 0.13 * (ends > 0) : 1
    return { uptake, conductance, footprint, side, air, base, inertia, exposure }
  })
  const links = []
  for (const e of elements) {
    if (e.kind !== 'mortar') continue
    for (const b of e.owners) {
      const rate = (c.mortar === 'lime' ? 0.088 : 0.046) / e.owners.length
      links.push([e.id, b, rate, (rate * e.volume * e.phi) / (elements[b].volume * elements[b].phi)])
    }
  }
  let soil = 0.35,
    snow = 0
  S.fill(0.23)
  T.fill(model.weather(0).temp)
  // 60 days for the thermal reservoirs and joint moisture to spin up.
  for (let step = -720; step < STEPS; step++) {
    const w = model.weather(((step + STEPS) % STEPS) / STEPS)
    const rain = -2 * Math.log(Math.max(0.0001, 1 - w.rain))
    const drip = rain + Math.max(0, snow - w.snowCover) * 12
    snow = w.snowCover
    soil = sat(soil * Math.exp(-0.009 * (1 + Math.max(0, w.temp) * 0.037)) + drip / 23)
    const rh = w.humidity / 100
    const sun = w.sun * (1 - 0.7 * w.rain)
    const evaporation = (0.084 + 0.026 * w.wind) * Math.exp(0.048 * Math.min(52, w.temp)) * (1 - rh)
    const t = (step + 1) * n
    for (let i = 0; i < n; i++) {
      const u = elementsData[i],
        old = S[i],
        ice = frozen[i]
      const capture = u.footprint + 0.065 * w.wind * u.side
      const drying = (evaporation * u.air + 0.35 * sun * (u.footprint + 0.46 * u.side)) * u.conductance
      const equilibrium = 0.018 + 0.18 * rh ** 3
      wet[i] =
        old +
        drip * capture * u.uptake * (1 - old * 0.63) +
        (0.13 * u.base * (0.19 * rh + soil * 0.82 - old) - Math.min(0.58, drying) * (old - equilibrium)) *
          (1 - ice * 0.91)
    }
    for (let j = 0; j < links.length; j++) {
      const link = links[j],
        a = link[0],
        b = link[1]
      const delta = (S[a] - S[b]) * (1 - 0.84 * Math.max(frozen[a], frozen[b]))
      wet[a] -= link[2] * delta
      wet[b] += link[3] * delta
    }
    for (let i = 0; i < n; i++) {
      const e = elements[i],
        u = elementsData[i]
      const old = T[i],
        target = w.temp + sun * (u.footprint ? 12 : 7) - 0.8 * (1 - rh)
      T[i] += (target - old) * u.inertia * (1 - 0.38 * u.base) * (1 - 0.4 * snow)
      const now = frozenFraction(T[i], salt)
      const uptake = sat(wet[i])
      const ds = Math.abs(S[i] - uptake)
      const frost = Math.max(0, now - frozen[i]) * Math.max(0, uptake - 0.36) ** 2
      frozen[i] = now
      S[i] = uptake
      if (step < 0) continue
      moisture[i] += uptake / STEPS
      cycling[i] += ds
      iceGrowth[i] += frost
      temp[t + i] = T[i]
      water[t + i] = uptake
      const stressMPa = 0.018 * Math.abs(T[i] - old) + 0.065 * Math.abs(T[i] - w.temp) + 2.4 * frost
      stress[t + i] = stressMPa
      load[i] += 0.0014 * frost + ds * (0.000003 + salt * 0.000025)
      if ((step + 1) % INTERVAL === 0) {
        const k = (step + 1) / INTERVAL
        profile[k * n + i] = e.vulnerability * (reference[k] * u.exposure + load[i])
      }
    }
  }
  for (const a of [temp, water, stress]) a.set(a.subarray(STEPS * n), 0)
  return {
    n,
    profile,
    // Keep only small climate moments in branch history. Rain, frost and
    // salt alter face exposure from this period onward.
    surface: { salt, ground, moisture, cycling, iceGrowth, rain: c.rain, wind: c.wind },
    read(years, id, result) {
      const tick = (years % 1) * STEPS,
        j = Math.floor(tick),
        f = tick - j,
        i = j * n + id
      result.temp = temp[i] + (temp[i + n] - temp[i]) * f
      result.water = water[i] + (water[i + n] - water[i]) * f
      result.stress = stress[i] + (stress[i + n] - stress[i]) * f
    },
  }
}

export function clock(profile, n, years, i) {
  const full = Math.floor(years),
    pos = (years - full) * SLICES
  const j = Math.floor(pos),
    k = j * n + i
  return full * profile[SLICES * n + i] + profile[k] + (pos - j) * (profile[k + n] - profile[k])
}
