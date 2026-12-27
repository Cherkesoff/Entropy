import { talusTop } from '../src/talusSurface.js'
// Use a fixed time step including the last partial step. A new peak can
// hide subsidence elsewhere, so also compare corresponding surface nodes.
export function probeBed(run, clip) {
  const { years, duration, seconds } = clip
  const steps = Math.ceil(60 * seconds - 1e-8)
  const result = { steps, stepPeak: 0, peakStep: 0, skinStep: 0, skinTime: 0, skinCell: 0, peakTime: 0 }
  let last, previous
  for (let j = 0; j <= steps; j++) {
    const fraction = j === steps ? 1 : j / (60 * seconds)
    const f = run.sample(years, { years, duration, fraction })
    const peak = f.stats.rubble.peak,
      h = talusTop(f.masonry.ground)
    if (j) {
      const d = Math.abs(peak - previous)
      if (j <= 6) result.stepPeak = Math.max(result.stepPeak, d)
      if (d > result.peakStep) {
        result.peakStep = d
        result.peakTime = fraction * seconds
      }
      for (let k = 0; k < h.length; k++) {
        const dh = Math.abs(h[k] - last[k])
        if (dh > result.skinStep) {
          result.skinStep = dh
          result.skinCell = k
          result.skinTime = fraction * seconds
        }
      }
    }
    last = h
    previous = peak
  }
  return result
}
