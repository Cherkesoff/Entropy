// Millimetres in the sawn blank's original coordinate system. The solver
// samples the same pith, taper and knots as the procedural wood shader.
export function randomSource(seed) {
  let n = seed >>> 0
  return () => {
    n = (n + 0x6d2b79f5) >>> 0
    let a = Math.imul(n ^ (n >>> 15), n | 1)
    a ^= a + Math.imul(a ^ (a >>> 7), a | 61)
    return ((a ^ (a >>> 14)) >>> 0) / 4294967296
  }
}

export function birchAnatomy(seed) {
  const rand = randomSource(seed),
    signed = (n) => (rand() * 2 - 1) * n
  const stem = [-14 - rand() * 12, signed(13), 2.45 + rand() * 1.28, signed(0.00027)]
  const figure = [rand(), rand(), signed(0.026), signed(0.028)]
  const sign = rand() > 0.5 ? 1 : -1
  const a = signed(0.39),
    b = 0.9 + signed(0.18)
  const sproutA = [-sign * (16 + rand() * 72) - 24, Math.cos(a), Math.sin(a), 3.7 + rand() * 2.9]
  const sproutB = [sign * (22 + rand() * 61) - 19, Math.cos(b), Math.sin(b), 1.9 + rand() * 1.8]
  return { stem, figure, sproutA, sproutB }
}

// Effective disturbance of axial fibres near a branch. A 5 mm cell cannot
// resolve the fine vessel pattern, so average across the knot margin.
function disturbance(sprout, x, y, z) {
  const ray = Math.max(0, y * sprout[1] + z * sprout[2])
  if (ray <= 3) return 0
  const along = x - sprout[0] - 0.32 * ray
  const across = -y * sprout[2] + z * sprout[1]
  const r = sprout[3] * (0.14 + 0.011 * ray)
  const d = Math.hypot((0.56 + 0.033 * sprout[3]) * along, across + 0.13 * along)
  return Math.exp(-(((d - r) / (r * 0.6 + 3)) ** 2)) * Math.min(1, (ray - 3) / 18)
}

export function grainTraits(tree, x, y, z) {
  const { stem, figure, sproutA, sproutB } = tree
  const u = y - stem[0] - x * figure[2],
    v = (z - stem[1] - x * figure[3]) * 0.945
  const radius = Math.hypot(u, v) * (1 + stem[3] * x)
  // Broad bands of multiple growth rings are resolved on the solver grid.
  const band = Math.sin((2 * Math.PI * radius) / (stem[2] * 6) + figure[0] * 2 * Math.PI)
  const knot = Math.max(disturbance(sproutA, x, u, v), disturbance(sproutB, x, u, v))
  return { band, knot }
}
