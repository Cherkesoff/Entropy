const smooth = (lo, hi, value) => {
  const u = Math.max(0, Math.min(1, (value - lo) / (hi - lo)))
  return u * u * (3 - 2 * u)
}

// Use the local seasonal temperature curve, not the instantaneous night
// temperature. Snow presses even a still-green meadow down and delays
// regrowth on the first warm days. Pure function for reversible scrubbing.
export function meadowDormancy(years, config, snow) {
  const phase = ((years % 1) - 41 / 365) * 2 * Math.PI
  const heat = (config.max + config.min + (config.max - config.min) * Math.cos(phase)) * 0.5
  const senescence = 1 - smooth(0, 20, heat)
  return Math.max(senescence, smooth(0.02, 0.39, snow))
}

// Visual response of flexible stems, in seconds of screen time. No change
// to the meteorological sample used by the heat/moisture calculation.
function spring(state, target, frequency, dt) {
  // Analytic critically damped step. Keep velocity at a weather transition.
  const error = state.value - target
  const impulse = (state.velocity + frequency * error) * dt
  const decay = Math.exp(-frequency * dt)
  state.value = target + (error + impulse) * decay
  state.velocity = (state.velocity - frequency * impulse) * decay
  if (Math.abs(state.velocity) + Math.abs(state.value - target) < 1e-5) {
    state.value = target
    state.velocity = 0
  }
}

const coverFrequency = 11
// Group delay of the critically damped response. Aim a little ahead on
// the repeating weather curve so thaw is centred on its calendar date.
export const coverDelay = 2 / coverFrequency

export function meadowMotion() {
  const variable = () => ({ value: 0, velocity: 0, goal: 0 })
  const wind = variable(),
    cover = variable(),
    winter = variable()
  let started = false
  function aim(speed, snow, dormancy) {
    wind.goal = Math.min(8, Math.max(0, speed))
    cover.goal = snow
    winter.goal = dormancy
    if (!started) {
      for (const v of [wind, cover, winter]) v.value = v.goal
      started = true
    }
  }
  function advance(dt) {
    spring(wind, wind.goal, 6, dt)
    spring(cover, cover.goal, coverFrequency, dt)
    spring(winter, winter.goal, 10, dt)
  }
  return {
    aim,
    advance,
    wind,
    cover,
    winter,
    get moving() {
      return wind.goal > 0 || wind.value !== 0 || cover.value !== cover.goal || winter.value !== winter.goal
    },
  }
}
