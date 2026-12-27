import { playbackClock } from './playback.js'
import { MAX_YEARS } from './experiment.js'

export function resolution(size, shape) {
  const long = (size / 9) * 16
  const width = shape === 'wide' ? long : size
  const height = shape === 'tall' ? long : size
  return { width, height }
}

const score = (e) => (e.travel || 0) + (e.broken || 0) * 10 + (e.cells || 0) ** 0.6
const ease = (t) => t * t * (3 - 2 * t)

// A monotone map from frame index to calendar time. Freeze the ageing
// clock during a replay and advance only the event's physical clock.
export function filmPlan({ from, to, seconds, fps, camera, mode }, events = []) {
  if (!(from >= 0 && to <= MAX_YEARS && from < to && seconds > 0 && fps > 0))
    throw new RangeError('Invalid film range')
  const count = Math.round(seconds * fps)
  const cinema = mode === 'cinema'
  const finish = cinema ? Math.round(count * 0.86) : count - 1
  const span = to - from
  const highlights = []
  if (cinema) {
    const limit = Math.max(1, Math.min(5, Math.floor(seconds / 7)))
    const eligible = events.filter((e) => e.years > from && e.years < to)
    for (const e of eligible.sort((a, b) => score(b) - score(a))) {
      if (highlights.every((h) => Math.abs(h.years - e.years) > span / (limit * 2))) highlights.push(e)
      if (highlights.length === limit) break
    }
    highlights.sort((a, b) => a.years - b.years)
  }
  const hold = Math.round(fps * Math.min(3.2, (seconds * 0.35) / Math.max(1, highlights.length)))
  const fast = finish - hold * highlights.length
  const clock = playbackClock(from, (span * fps) / fast, 1)
  const stops = highlights.map((event, j) => ({
    event,
    at: Math.max(1, Math.min(fast - 1, Math.round(((event.years - from) / span) * fast))) + j * hold,
  }))
  // Arrive gently at a replay and accelerate out of it. Limit the
  // easing interval to half a second on either side of the event.
  function frame(i) {
    let event,
      fraction,
      k = Math.min(i, finish),
      age
    for (const stop of stops) {
      if (i < stop.at) break
      if (i <= stop.at + hold) {
        event = stop.event
        fraction = (i - stop.at) / hold
        age = event.years
        k -= i - stop.at
        break
      }
      k -= hold
    }
    if (!event) {
      for (let j = 0; j < stops.length; j++) {
        const pivot = stops[j].at - j * hold
        const reach = Math.min(fps * 0.5, pivot, fast - pivot, fast / (Math.max(1, highlights.length) * 5))
        const distance = Math.abs(k - pivot)
        if (distance >= reach) continue
        const u = distance / reach
        const stopTime = ((stops[j].event.years - from) / span) * fast
        k = stopTime + (pivot + Math.sign(k - pivot) * reach - stopTime) * u * u * (2 - u)
        break
      }
    }
    const progress = k / fast
    const u = Math.min(1, i / finish)
    const orbit = camera === 'orbit' ? (cinema ? Math.sin(2 * Math.PI * u) * 0.66 : ease(u) * 1.65) : 0
    const season = clock.at(k / fps).scene
    return {
      age: age ?? (k >= fast ? to : from + span * progress),
      event,
      fraction,
      pose: { orbit },
      dt: i ? 1 / fps : 1.5,
      season,
      compare: i > finish ? ease((i - finish) / (count - 1 - finish)) : 0,
    }
  }
  return { frame, count, highlights }
}
