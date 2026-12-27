// Reconstruct the runout of fragments from the recorded release positions.
// Incoming amounts and the four tracers are in mm of original solid per cell.
// There is no height limit or extra sink. Every packet goes to a receiver.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi))
function noise(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

export function mineralBank(width, depth, pitch) {
  const size = width * depth
  const destination = new Int32Array(size)
  const dist2 = new Float32Array(size)
  const active = new Uint8Array(size)
  // Euclidean distances to exposed soil. The old taxicab distance sent
  // everything in a straight line to one of four rectangular ridges.
  function candidate(i, j) {
    const p = destination[j]
    if (p < 0) return
    const dx = (p % width) - (i % width),
      dz = ((p / width) | 0) - ((i / width) | 0)
    const d = dx * dx + dz * dz
    if (d < dist2[i]) {
      dist2[i] = d
      destination[i] = p
    }
  }
  function outlets(free) {
    for (let i = 0; i < size; i++) {
      if (free[i]) {
        destination[i] = i
        dist2[i] = 0
        continue
      }
      dist2[i] = Infinity
      destination[i] = -1
      candidate(i, i - 1)
      candidate(i, i - width)
      candidate(i, i - width - 1)
      candidate(i, i - width + 1)
    }
    for (let i = size - width - 2; i > width; i--)
      if (!free[i]) {
        candidate(i, i + 1)
        candidate(i, i + width)
        candidate(i, i + width - 1)
        candidate(i, i + width + 1)
      }
  }

  return function spread(frame, p, free, top, capacity, soil, loose, grains, pour) {
    const [chips, grit, fines, fresh] = grains
    const seed = frame.fractures.seed
    const wet = frame.ground === 'soil' || frame.ground === 'grass'
    outlets(free)
    // The outlet locates the base of a fall, not the resting point.
    // Approximate the distribution of travel after bouncing and sliding
    // using several samples. Scale travel with drop height, grain size and
    // weathering. Keep mass already wedged beneath the fragment in place.
    for (let i = width + 1; i < size - width - 1; i++) {
      if (free[i] || !loose[i]) continue
      const floor = top[i] ? capacity[i] : 0
      const amount = loose[i] - floor,
        j = destination[i]
      if (amount <= 0 || j < 0) continue
      const dx = (j % width) - (i % width),
        dz = ((j / width) | 0) - ((i / width) | 0)
      const length = Math.sqrt(dist2[i])
      const nx = dx / length,
        nz = dz / length
      const mass = chips[i] + grit[i] + fines[i]
      const age = 1 - Math.min(1, fresh[i] / mass)
      const fine = (grit[i] * 0.55 + fines[i]) / mass
      const key = seed ^ Math.imul(i + 1, 0x45d9f3b)
      const fallReach = 0.41 * top[i] + 0.25 * length * pitch
      const creep = age * (13 + fine * 32)
      const reach = ((fallReach + creep + 7) * (wet ? 0.86 : 1.04)) / pitch
      // Quantiles of a short-tailed fan. Neighbours need not empty into
      // the same outlet pixel even if they share the nearest point.
      const packets = 5
      const shift = noise(key)
      for (let k = 0; k < packets; k++) {
        const s = (k + shift) / packets
        const range = reach * (0.05 + 0.95 * s ** 1.16)
        const cross = (noise(key + k * 283 + 827) - 0.5) * (1.7 + range * 1.36)
        const x = clamp(Math.round((j % width) + nx * range - nz * cross), 2, width - 3)
        const z = clamp(Math.round(((j / width) | 0) + nz * range + nx * cross), 2, depth - 3)
        let to = x + z * width
        if (!free[to]) to = j
        const volume = k === packets - 1 ? loose[i] - floor : amount / packets
        if (volume > 0) pour(i, to, Math.min(1, volume / loose[i]))
      }
    }
    // A graded mixture occupies less space than a sum of three separate
    // mono-sized heaps. Estimate the fine fraction that fits between
    // larger grains. It is bounded by both accessible pores and fines.
    for (let i = 0; i < size; i++) {
      if (!loose[i]) continue
      const c = chips[i],
        g = grit[i],
        f = fines[i]
      const packing = 1 - Math.min(1, fresh[i] / (c + g + f))
      const coarseVoids = c * (p.sizes[0] - 1)
      const sandVoids = g * (p.sizes[1] - 1)
      const fill = Math.min(coarseVoids * 0.68, g * 0.65 + f * 0.4) + Math.min(sandVoids * 0.55, f * 0.58)
      loose[i] -= fill * (0.6 + 0.4 * packing)
    }
    const slope = p.slope * pitch,
      diag = Math.SQRT2 * slope
    const surface = dist2
    for (let i = 0; i < size; i++) surface[i] = Math.max(top[i], soil[i] + loose[i])
    active.fill(0)
    // Conservative eight-neighbour relaxation. Along a solid face the
    // vertical step is supported by the material itself. Across open soil
    // the limit also accounts for the greater diagonal travel distance.
    for (let pass = 0; pass < 36; pass++) {
      const dir = pass & 1 ? -1 : 1
      let biggest = 0
      for (let i = dir === 1 ? width + 1 : size - width - 2; i > width && i < size - width - 1; i += dir) {
        if (active[i] < pass) continue
        // A pocket enclosed in plan view may receive overflow from its
        // neighbours. With no solid overhead, none of it is trapped.
        const mobile = loose[i] - (top[i] ? capacity[i] : 0)
        if (mobile < 0.015 || !(i % width) || !((i + 1) % width)) continue
        const h = soil[i] + loose[i]
        let j = i,
          d = h
        if (surface[i - dir] + slope < d) d = surface[(j = i - dir)] + slope
        if (surface[i + dir] + slope < d) d = surface[(j = i + dir)] + slope
        if (surface[i - width] + slope < d) d = surface[(j = i - width)] + slope
        if (surface[i + width] + slope < d) d = surface[(j = i + width)] + slope
        if (surface[i - width - 1] + diag < d) d = surface[(j = i - width - 1)] + diag
        if (surface[i - width + 1] + diag < d) d = surface[(j = i - width + 1)] + diag
        if (surface[i + width - 1] + diag < d) d = surface[(j = i + width - 1)] + diag
        if (surface[i + width + 1] + diag < d) d = surface[(j = i + width + 1)] + diag
        if (j === i || h - d < 0.035 || j < width || j >= size - width || !((j + 1) % width) || !(j % width))
          continue
        const flux = Math.min(mobile, (h - d) * 0.63)
        biggest = Math.max(biggest, flux)
        pour(i, j, flux / loose[i])
        surface[i] = Math.max(top[i], soil[i] + loose[i])
        surface[j] = Math.max(top[j], soil[j] + loose[j])
        // Only the donor's neighbours and the receiving cell can develop
        // a new downhill outlet. Avoid re-evaluating the whole bank.
        const next = pass + 1
        active[j] = active[i] = active[i - 1] = active[i + 1] = next
        active[i - width - 1] = active[i - width] = active[i - width + 1] = next
        active[i + width - 1] = active[i + width] = active[i + width + 1] = next
      }
      if (biggest < 0.07) break
    }
  }
}

// A pocket under a fragment may hide a column standing higher than
// every neighbouring cell. Let the excess spill to exposed ground.
// Limit each receiving cell too, so that a spike cannot simply migrate.
export function shedColumns(width, depth, edge, free, loose, pour) {
  function limit(i) {
    return (
      Math.max(
        loose[i - 1],
        loose[i + 1],
        loose[i - width],
        loose[i + width],
        loose[i - width - 1],
        loose[i - width + 1],
        loose[i + width - 1],
        loose[i + width + 1],
      ) + edge
    )
  }
  for (let i = width + 1; i < loose.length - width - 1; i++) {
    if (loose[i] <= edge || !(i % width) || !((i + 1) % width)) continue
    let excess = loose[i] - limit(i)
    if (excess <= 0.01) continue
    const x = i % width,
      z = (i / width) | 0
    for (let r = 1; r < Math.max(width, depth) && excess > 0.01; r++) {
      for (let dz = -r; dz <= r && excess > 0.01; dz++) {
        if (z + dz < 1 || z + dz >= depth - 1) continue
        for (let dx = -r; dx <= r && excess > 0.01; dx += Math.abs(dz) === r ? 1 : 2 * r) {
          if (x + dx < 1 || x + dx >= width - 1) continue
          const j = i + dx + dz * width
          if (!free[j] || loose[j] >= loose[i]) continue
          const transfer = Math.min(excess, limit(j) - loose[j], (loose[i] - loose[j]) / 2)
          if (transfer <= 0.001) continue
          pour(i, j, transfer / loose[i])
          excess = loose[i] - limit(i)
        }
      }
    }
  }
}
