// The steel mesh recedes continuously, even where an outer 5 mm cell
// survives. Reconstruct the basal rim in the same coordinates as the six
// moving fronts in brickSurface.js, independently of any display section.
const clamp = (x, high = 1) => Math.max(0, Math.min(x, high))
function front(f, x, z, n, last) {
  const i = Math.min(n - 2, x | 0),
    j = Math.min(last - 1, z | 0)
  const u = x - i,
    v = z - j,
    k = i + j * n
  return ((1 - u) * f[k] + u * f[k + 1]) * (1 - v) + v * ((1 - u) * f[k + n] + u * f[k + n + 1])
}

const scratch = new WeakMap()
function makeBuffer(n) {
  return { edge: new Int32Array(n), goal: new Float32Array(n), floor: new Float32Array(n) }
}

export function fitSteel(frame, layer) {
  const d = frame.fields?.depths,
    pose = frame.fractures?.poses?.[0]
  if (!d || !pose || frame.stats.loss === 0 || frame.stats.loss === 1) return
  const { width, depth, pitch, soil, loose, terrain, surface, age, chips, grit, fines, total } = layer
  if (!scratch.has(surface)) scratch.set(surface, makeBuffer(surface.length))
  const { edge, goal, floor } = scratch.get(surface)
  let count = 0
  goal.fill(0)
  const scale = 1 + (frame.stats.deltaLength ?? 0) / 250
  const dx = pitch / scale,
    cx = (width - 1) / 2,
    cz = (depth - 1) / 2
  const rx = Math.min(cx - 1, Math.ceil(125 / dx) + 2),
    rz = Math.min(cz - 1, Math.ceil(60 / dx) + 2)
  for (let j = -rz; j <= rz; j++) {
    const z = j * dx,
      w = clamp(z / 5 + 11.5, 23)
    for (let i = -rx; i <= rx; i++) {
      const x = i * dx,
        u = clamp(x / 5 + 24.5, 49),
        p = cx + i + (cz + j) * width
      const y = front(d[2], u, w, 50, 23)
      if (y + front(d[3], u, w, 50, 23) >= 65) continue
      const v = clamp(y / 5 - 0.5, 12)
      const l = Math.min(125 - x - front(d[1], v, w, 13, 23), 125 + x - front(d[0], v, w, 13, 23))
      const r = Math.min(60 - z - front(d[5], u, v, 50, 12), 60 + z - front(d[4], u, v, 50, 12))
      const margin = Math.min(l, r)
      const base = Math.max(0, (y + pose.p.y) * scale)
      if (margin > 0) terrain[p] = Math.min(surface[p], base)
      if (margin < -1.6 * dx || margin > 1.8 * dx) continue
      // Account for the rounded lip of the 2.5 mm surface-net cells. The
      // fill target tapers on both sides. No unseen stock is invented if
      // the apron is dry or a deep corrosion pit has exhausted its supply.
      const reach = clamp(1.58 - Math.abs(margin - 0.14 * dx) / dx)
      goal[p] = (base + 1.24) * reach
      floor[p] = margin > 0 ? base : Infinity
      edge[count++] = p
    }
  }

  // Redistribute existing mobile oxides down the local slope. Transferring
  // a common fraction preserves both each iron stock and the bulk volume.
  // Never move the immobile stain already incorporated into the soil.
  function move(a, b, h) {
    const t = h / loose[a]
    const transfer = total[a] * t
    if (total[b] + transfer > 0) age[b] = (age[b] * total[b] + age[a] * transfer) / (total[b] + transfer)
    const c = chips[a] * t,
      g = grit[a] * t,
      f = fines[a] * t
    chips[a] -= c
    chips[b] += c
    grit[a] -= g
    grit[b] += g
    fines[a] -= f
    fines[b] += f
    total[a] = chips[a] + grit[a] + fines[a]
    total[b] = chips[b] + grit[b] + fines[b]
    loose[a] -= h
    loose[b] += h
    surface[a] = soil[a] + loose[a]
    surface[b] = soil[b] + loose[b]
    terrain[a] = Math.min(terrain[a], surface[a])
  }
  for (let pass = 0; pass < 6; pass++) {
    let largest = 0
    for (let k = 0; k < count; k++) {
      const p = edge[pass & 1 ? count - 1 - k : k]
      const need = goal[p] - surface[p]
      if (need <= 0.002) continue
      let best = p,
        flow = 0
      for (let dz = -width; dz <= width; dz += width) {
        for (let di = -1; di <= 1; di++) {
          const q = p + di + dz
          const amount = Math.min(
            0.75 * loose[q],
            0.48 * (surface[q] - surface[p]),
            surface[q] - 0.8 * goal[q],
          )
          if (amount > flow) {
            flow = amount
            best = q
          }
        }
      }
      if (best === p) continue
      const amount = Math.min(need, flow)
      move(best, p, amount)
      largest = Math.max(largest, amount)
    }
    if (largest < 0.005) break
  }
  // Part of the local runoff dries at the foot of the corroding face.
  // First assign that part to a contact pocket, rather than spreading
  // it over the whole apron. Limit supply by nearby loose stock, keep
  // the remainder on the apron and leave deep unfilled pits visible.
  const radius = Math.min(5, Math.ceil(15 / pitch))
  const donors = new Int32Array((2 * radius + 1) ** 2)
  const shares = new Float64Array(donors.length)
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < count; k++) {
      const p = edge[pass ? count - 1 - k : k],
        need = goal[p] - surface[p]
      if (need <= 0.01) continue
      let n = 0,
        supply = 0
      for (let j = -radius; j <= radius; j++)
        for (let i = -radius; i <= radius; i++) {
          const q = p + j * width + i,
            distance = i * i + j * j
          if (distance > radius * radius || !(loose[q] > 0.01)) continue
          const mobile = Math.min(surface[q] - goal[q], loose[q])
          if (mobile <= 0.01) continue
          donors[n] = q
          supply += shares[n++] = mobile * (0.6 / (1 + distance))
        }
      if (supply < 0.001) continue
      const part = Math.min(1, need / supply)
      for (let j = 0; j < n; j++) move(donors[j], p, shares[j] * part)
    }
  }
  for (let k = 0; k < count; k++) {
    const p = edge[k]
    terrain[p] = Math.min(floor[p], surface[p])
  }
}
