// Aperiodic wind and rain. Only started by an explicit user gesture.
let ctx, wind, rain, drops
export function toggleSound() {
  if (!ctx) {
    ctx = new AudioContext()
    const noise = ctx.createBuffer(1, ctx.sampleRate * 6, ctx.sampleRate)
    const out = noise.getChannelData(0)
    for (let i = 0; i < out.length; i++) out[i] = Math.random() * 2 - 1
    const channel = (type, hz) => {
      const source = ctx.createBufferSource(),
        filter = ctx.createBiquadFilter(),
        gain = ctx.createGain()
      source.buffer = noise
      source.loop = true
      filter.type = type
      filter.frequency.value = hz
      filter.Q.value = 0.55
      gain.gain.value = 0
      source.connect(filter).connect(gain).connect(ctx.destination)
      source.start(0, Math.random() * 4)
      return gain.gain
    }
    wind = channel('lowpass', 330)
    rain = channel('lowpass', 4100)
    drops = channel('bandpass', 900)
  }
  if (ctx.state === 'suspended') ctx.resume()
}
let last = 0
export function updateSound(enabled, w) {
  if (!ctx) return
  const t = ctx.currentTime
  const v = enabled ? 1 : 0
  wind.setTargetAtTime(
    v * Math.min(0.23, 0.035 + w.wind * 0.018) * (0.84 + 0.16 * Math.cos(t * 1.71)),
    t,
    0.34,
  )
  rain.setTargetAtTime(v * w.rain * 0.13, t, 0.15)
  if (enabled && t > last && w.rain > 0.01) {
    drops.cancelScheduledValues(t)
    drops.setValueAtTime(0.16 * w.rain, t)
    drops.exponentialRampToValueAtTime(0.0001, t + 0.065)
    last = t + 0.033 + (Math.random() * 0.1) / w.rain
  }
}
