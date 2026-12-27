import { fitSteel } from './steelContact.js'
import { mineralBank, shedColumns } from './mineralRunout.js'
// Mass is dry material (original Fe for steel). Distances are mm.
// Each factor is mm³ on the bed per mm³ removed from the original specimen.
// Rust staining/infiltration mainly fills pores; it is not a layer of iron.
export const media = {
  brick: {
    rho: 1800,
    sizes: [1800 / 1130, 1800 / 1480, 1800 / 1370],
    loose: 0.14,
    mixed: 1800 / 1750,
    slope: 0.6,
  },
  concrete: {
    rho: 2350,
    sizes: [2350 / 1390, 2350 / 1580, 2350 / 1420],
    loose: 0.13,
    mixed: 2350 / 1850,
    slope: 0.65,
  },
  birch: { rho: 610, sizes: [2.15, 2.38, 1.52], loose: 0.32, mixed: 610 / 560, slope: 0.88 },
  steel: { rho: 7850, sizes: [2.42, 2.19, 0.12], loose: 0.1, mixed: 0.24, slope: 0.63 },
}

export function massInventory(frame, bed) {
  const b = frame.sediment.totals
  const initial = 0.25 * 0.12 * 0.065 * media[frame.material].rho
  const loose = b.chips + b.grit + b.fines
  const m = {
    initial,
    intact: initial * (1 - frame.stats.loss),
    kg: initial * loose,
    film: initial * (b.adherent ?? 0),
    buried: initial * (b.soil ?? 0),
    decayed: initial * (b.decayed ?? 0),
    water: initial * (b.water ?? 0),
    wind: initial * (b.wind ?? 0),
    peak: bed.peak,
    litres: bed.litres,
  }
  return m
}

// Transfer material to the closest free footprint before local avalanching.
// Material under an already supported piece stays trapped. A later deposit
// cannot lift the same fragment, but it can form a ramp against its side.
export function createRelief(width, depth, pitch) {
  const N = width * depth,
    field = () => new Float32Array(N)
  const surface = field(),
    loose = field(),
    soil = field(),
    age = field(),
    terrain = field()
  const capacity = field(),
    top = field(),
    distance = new Uint16Array(N),
    target = new Uint16Array(N)
  const perimeter = new Uint8Array(N),
    queue = new Uint16Array(N)
  const X = (width - 1) / 2,
    Z = (depth - 1) / 2
  const settleMinerals = mineralBank(width, depth, pitch)
  function footprint(frame) {
    const poses = frame.fractures.rest ?? frame.fractures.poses
    const { ids } = frame.fractures
    const loss = frame.fields?.loss
    top.fill(0)
    capacity.fill(Infinity)
    if (!poses || !loss) return
    const steel = frame.material === 'steel'
    const rot = poses.map((p) => {
      if (!p) return
      const { x, y, z, w } = p.q
      return [
        1 - 2 * (y * y + z * z),
        2 * (x * y - z * w),
        2 * (x * z + y * w),
        2 * (x * y + z * w),
        1 - 2 * (x * x + z * z),
        2 * (y * z - x * w),
        2 * (x * z - y * w),
        2 * (y * z + x * w),
        1 - 2 * (x * x + y * y),
        p.p.x,
        p.p.y,
        p.p.z,
      ]
    })
    for (let i = 0; i < loss.length; i++) {
      if (loss[i] >= (steel ? 0.98 : 0.5)) continue
      const m = rot[ids?.[i] ?? 0]
      if (!m) continue
      const dx = 5 * (i % 50) - 122.5,
        dy = 5 * (Math.floor(i / 50) % 13) + 2.5,
        dz = 5 * Math.floor(i / 650) - 57.5
      const x = (dx * m[0] + dy * m[1] + dz * m[2] + m[9]) / pitch + X
      const y = dx * m[3] + dy * m[4] + dz * m[5] + m[10]
      const z = (dx * m[6] + dy * m[7] + dz * m[8] + m[11]) / pitch + Z
      const left = Math.max(1, Math.ceil(x - 2.55 / pitch)),
        right = Math.min(width - 2, Math.floor(x + 2.55 / pitch))
      const end = Math.min(depth - 2, Math.floor(z + 2.55 / pitch))
      for (let j = Math.max(1, Math.ceil(z - 2.55 / pitch)); j <= end; j++)
        for (let k = j * width + left; k <= j * width + right; k++) {
          capacity[k] = Math.min(capacity[k], Math.max(0, y - 2.45))
          top[k] = Math.max(top[k], y + 2.45)
        }
    }
  }
  function nearest(i, j) {
    if (distance[j] + 1 >= distance[i]) return
    distance[i] = distance[j] + 1
    target[i] = target[j]
  }
  // Only an opening connected to the outside can receive falling grains.
  // A single gap between support voxels under the block is not a funnel.
  function openings() {
    perimeter.fill(0)
    let start = 0,
      end = 1
    queue[0] = 0
    perimeter[0] = 1
    function visit(j) {
      if (perimeter[j] || top[j] > 0) return
      perimeter[j] = 1
      queue[end++] = j
    }
    while (start < end) {
      const i = queue[start++]
      if (i % width) visit(i - 1)
      if ((i + 1) % width) visit(i + 1)
      if (i >= width) visit(i - width)
      if (i < N - width) visit(i + width)
    }
  }
  function pour(i, j, share) {
    const move = loose[i] * share
    loose[i] -= move
    loose[j] += move
    for (const f of grains) {
      const amount = f[i] * share
      f[i] -= amount
      f[j] += amount
    }
  }
  let grains
  function relax(chips, grit, fines, total, fresh, frame) {
    const material = frame.material ?? 'brick'
    const p = media[material]
    const mineral = material === 'concrete' || material === 'brick'
    const [c, g, f] = p.sizes
    const wet = frame.ground === 'grass' || frame.ground === 'soil'
    grains = [chips, grit, fines, fresh]
    footprint(frame)
    openings()
    // The below-ground share may raise the terrain but cannot displace
    // an intact core. The visible side of the layer uses this same datum.
    for (let i = 0; i < N; i++) {
      const sum = chips[i] + grit[i] + fines[i]
      const porosity = sum > 0 ? Math.min(1, fresh[i] / sum) : 0
      loose[i] = (chips[i] * c + grit[i] * g + fines[i] * f) * (1 + p.loose * porosity)
      soil[i] *= p.mixed
      capacity[i] = Math.max(0, capacity[i] - soil[i])
      if (mineral) continue
      if (!perimeter[i]) distance[i] = 65000
      else {
        distance[i] = 0
        target[i] = i
      }
      if (distance[i]) {
        nearest(i, i - 1)
        nearest(i, i - width)
      }
    }
    if (mineral) settleMinerals(frame, p, perimeter, top, capacity, soil, loose, grains, pour)
    else {
      for (let i = N - width - 1; i > width; i--)
        if (distance[i]) {
          nearest(i, i + 1)
          nearest(i, i + width)
          const locked = top[i] ? capacity[i] : 0
          if (loose[i] > locked) pour(i, target[i], 1 - locked / loose[i])
        }
      // Crumbs and oxide scales move down local slopes together. Each
      // exchange transfers all dry fractions in the same proportion.
      const slope = pitch * (p.slope + (wet ? 0.045 : 0))
      let maxD = 0
      for (let k = 0; k < 22; k++) {
        const dir = k % 2 ? -1 : 1
        maxD = 0
        for (let i = dir === 1 ? width + 1 : N - width - 2; i > width && i < N - width - 1; i += dir) {
          if (loose[i] < 0.02 || !((i + 1) % width) || !(i % width)) continue
          const src = loose[i] + soil[i]
          let j = i,
            level = src - slope
          for (let d = 0; d < 4; d++) {
            const a = i + (d === 0 ? dir : d === 1 ? -dir : d === 2 ? width * dir : -width * dir)
            if (a < width || a >= N - width || !(a % width) || !((a + 1) % width)) continue
            const h = loose[a] + soil[a]
            if (h >= level) continue
            if (distance[a] && src < top[a] + slope) continue
            const real = Math.max(h, top[a])
            if (real < level) {
              j = a
              level = real
            }
          }
          if (i === j) continue
          const dh = Math.min(loose[i], (src - level - slope) * 0.55)
          if (dh <= 0) continue
          maxD = Math.max(maxD, dh)
          pour(i, j, dh / loose[i])
        }
        if (maxD < 0.09) break
      }
    }
    if (mineral || material === 'birch')
      shedColumns(width, depth, pitch * p.slope * Math.SQRT2, perimeter, loose, pour)
    let peak = 0,
      litres = 0
    for (let i = 0; i < N; i++) {
      const h = loose[i]
      total[i] = chips[i] + grit[i] + fines[i]
      const maturity = total[i] > 0 ? 1 - Math.min(1, fresh[i] / total[i]) : 0
      const root = soil[i] / (0.35 + soil[i] + h * 0.4)
      age[i] = Math.min(1, root + maturity * (1 - root) * (material === 'birch' ? 0.78 : 0.46))
      surface[i] = soil[i] + h
      terrain[i] = Math.min(top[i] ? capacity[i] + soil[i] : Infinity, surface[i])
      peak = Math.max(peak, h)
      litres += h
    }
    if (material === 'steel') {
      fitSteel(frame, {
        width,
        depth,
        pitch,
        soil,
        loose,
        terrain,
        surface,
        age,
        chips,
        grit,
        fines,
        total,
        top,
        capacity,
      })
      peak = litres = 0
      for (let i = 0; i < N; i++) {
        peak = Math.max(peak, loose[i])
        litres += loose[i]
      }
    }
    return { peak, litres: litres * pitch * pitch * 1e-6 }
  }
  return { surface, loose, soil, age, terrain, relax }
}
