import { DAY, MAX_YEARS, clamp } from './experiment.js'
import { coverDelay } from './sway.js'

// At high speeds the camera samples different years at the same hour of day.
// The year counter advances at the chosen rate. Within every four seconds the
// sample visits one full set of months; only integral years are skipped.
// Every snapshot is a real instant computed by the model, including on pause.
const YEAR_SECONDS = 4
const MILLIS = 86400000
function quarterMarks(start, sign) {
  const day = Math.floor(((Math.round(start * 525600) % 525600) + 15 * 60) / 1440)
  const ref = new Date(Date.UTC(2001, 5, 1 + day))
  const m = ref.getUTCMonth(),
    d = ref.getUTCDate()
  // The simulator uses a repeating 365-day year. 2001..2003 contain no leap day.
  const base = Date.UTC(2002, m, d)
  const offsets = [0]
  for (let i = 1; i <= 4; i++) {
    const month = m + sign * 3 * i
    const end = new Date(Date.UTC(2002, month + 1, 0)).getUTCDate()
    offsets.push((sign * (Date.UTC(2002, month, Math.min(end, d)) - base)) / MILLIS)
  }
  return offsets
}

export function playbackClock(start, rate, sign) {
  let elapsed = 0
  const fast = rate > 1 / YEAR_SECONDS
  const sampled = rate >= 7 * DAY
  const marks = rate >= 1 / YEAR_SECONDS ? quarterMarks(start, sign) : null
  function at(seconds) {
    if (Math.abs(seconds - Math.round(seconds)) < 1e-8) seconds = Math.round(seconds)
    const travelled = seconds * rate
    if (!sampled) return { date: clamp(start + sign * travelled, 0, MAX_YEARS), scene: null }
    let days = travelled * 365,
      skip = 0
    if (marks) {
      const cycles = Math.floor(seconds / YEAR_SECONDS)
      const phase = seconds - YEAR_SECONDS * cycles
      const k = Math.floor(phase)
      days = marks[k] + (marks[k + 1] - marks[k]) * (phase - k)
      // The wrap of the visible year counts as one of the elapsed years.
      skip = fast ? Math.floor(travelled) : cycles
    }
    const wholeDay = Math.min(marks ? 364 : Infinity, Math.floor(days + 1e-8))
    const sample = start + sign * (skip + wholeDay * DAY)
    // Interpolate neighbouring days at the same hour, never through midnight.
    // The scene clock is evaluated even when a mesh job is still in flight.
    const day = start + sign * wholeDay * DAY
    const meadow = start + sign * (days * DAY + Math.min(rate, 1 / YEAR_SECONDS) * coverDelay)
    return {
      date: clamp(sample, 0, MAX_YEARS),
      scene: {
        day: day - Math.floor(day),
        sign,
        mix: clamp(days - wholeDay, 0, 1),
        meadow: meadow - Math.floor(meadow),
        radius: Math.min(5, Math.round(rate * 365 * 0.055)),
      },
    }
  }
  return {
    at,
    step(dt) {
      elapsed += dt
      return at(elapsed)
    },
  }
}

// Visual weather is independent of particle and mesh work. Keep irreversible
// damage, point probes, dates, and physical maps on the unfiltered snapshot.
const keys = [
  'temp',
  'light',
  'rain',
  'snow',
  'snowCover',
  'wind',
  'humidity',
  'sun',
  'directX',
  'directY',
  'directZ',
]
function daily(model, phase, range) {
  if (!range) return model.weather(phase)
  const out = {}
  for (const key of keys) out[key] = 0
  const total = (range + 1) ** 2
  for (let i = -range; i <= range; i++) {
    const t = phase + i * DAY
    const w = model.weather(t - Math.floor(t))
    const weight = (range + 1 - Math.abs(i)) / total
    for (const key of keys) out[key] += w[key] * weight
  }
  return out
}
export function displayWeather() {
  let current,
    previousModel,
    previousKey,
    a,
    b,
    transition = false
  const out = {}
  function update(frame, scene, dt) {
    const model = frame.sceneModel
    const smooth = scene && model
    const w = frame.weather
    if (smooth) {
      const { day, sign, mix, radius } = scene
      const key = day + ';' + sign + ';' + radius
      if (previousModel !== model || previousKey !== key) {
        const next = day + sign * DAY
        a = daily(model, day, radius)
        b = daily(model, next - Math.floor(next), radius)
        previousModel = model
        previousKey = key
      }
      for (const field of keys) out[field] = a[field] + (b[field] - a[field]) * mix
    } else Object.assign(out, w)
    out.water = frame.stats.water
    out.ice = frame.stats.ice
    if (!current) current = { ...out }
    else if (!smooth && !transition) Object.assign(current, out)
    let distance = 0
    const k = 1 - Math.exp(-dt / (smooth ? 0.095 : 0.055))
    for (const field in out) {
      const diff = out[field] - current[field]
      current[field] += diff * k
      distance = Math.max(distance, Math.abs(diff))
    }
    transition = !!smooth || distance > 0.001
    if (!transition) Object.assign(current, out)
    current.waterShift = current.water - out.water
    current.iceShift = current.ice - out.ice
    // Grass and snow already have their own smooth response. Filtering their
    // target twice would put the spring thaw almost a month behind the clock.
    current.snowTarget = smooth ? model.weather(scene.meadow).snowCover : w.snowCover
    return current
  }
  return {
    update,
    get moving() {
      return transition
    },
  }
}
