// Integrals of the actual synthetic weather. Cosmetic greying/wetting is
// independent of strength loss and cannot itself cause a split.
const history = new WeakMap()
const steps = 4380
function integral(a, years) {
  const whole = Math.floor(years),
    pos = (years - whole) * steps
  const i = Math.min(steps - 1, Math.floor(pos))
  return whole * a[steps] + a[i] + (a[i + 1] - a[i]) * (pos - i)
}
function record(sections, i) {
  const s = sections[i]
  if (history.has(s)) return history.get(s)
  const prior = i ? record(sections, i - 1).at(s.start) : { light: 0, water: 0 }
  const model = s.model,
    light = new Float64Array(steps + 1),
    water = new Float64Array(steps + 1)
  for (let k = 0; k < steps; k++) {
    const w = model.weather(k / steps)
    light[k + 1] = light[k] + 2 * w.sun * (1 - w.snowCover)
    water[k + 1] = water[k] + 2 * Math.min(1, w.rain + w.snowCover * Math.max(w.temp, 0) * 0.05)
  }
  const offsetSun = integral(light, s.start)
  const offsetWet = integral(water, s.start)
  const result = {
    at(t) {
      return {
        light: prior.light + integral(light, t) - offsetSun,
        water: prior.water + integral(water, t) - offsetWet,
      }
    },
  }
  history.set(s, result)
  return result
}
export function birchExposure(run, years) {
  const s = run.at(years)
  const h = record(run.history, run.history.indexOf(s)).at(years)
  return { sun: 1 - Math.exp(-h.light / 2200), wet: 1 - Math.exp(-h.water / 1500) }
}
