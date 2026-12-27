// Mature, unreinforced normal-weight concrete, no protective coating.
// Values are illustrative. See docs/concrete.md for references and limits.
export const concrete = Object.freeze({
  porosity: 0.13,
  conductivity: 1.75, // W/(m K)
  capacity: 2.2e6, // J/(m³ K)
  expansion: 10e-6, // 1/K
  critical: 0.85,
})

const clamp = (x) => Math.min(1, Math.max(0, x))
const smooth = (x) => x * x * (3 - 2 * x)

// Not all capillary and gel water is available to freeze. The curve is
// gradual, shifted on the temperature axis by the model's salt loading.
export function concreteFrozen(t, saturation) {
  if (t >= 0 || saturation <= 0.13) return 0
  const mobile = (saturation - 0.13) / (0.87 * saturation)
  return (mobile * 0.84 * -t) / (2.9 - t)
}

// Generate aggregate and mortar fractions in material coordinates. These
// lobes represent partially resolved coarse inclusions. Their contact band
// is a subgrid influence weight, not a millimetre-thick physical ITZ.
export function concreteStructure(seed, lattice) {
  const size = lattice.idx.length
  const phi = new Float32Array(size),
    resistance = new Float32Array(size)
  const multiplier = new Float32Array(size),
    aggregate = new Float32Array(size),
    itz = new Float32Array(size)
  let state = Math.imul(seed, 0x9e3779b1) ^ 0xf3da71
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const distance = new Float32Array(size).fill(3)
  for (let j = 0; j < 680; j++) {
    const cx = random() * 52 - 1.5,
      cy = random() * 15 - 1.5,
      cz = random() * 26 - 1.5
    const radius = 0.75 + 1.4 * random()
    const rx = radius * (0.87 + 0.45 * random())
    const ry = radius * (0.78 + 0.42 * random())
    const rz = radius * (0.86 + 0.39 * random())
    const angle = 2 * Math.PI * random(),
      sn = Math.sin(angle),
      cs = Math.cos(angle)
    const extent = Math.max(rx, rz) * 1.6
    for (let z = Math.max(0, Math.ceil(cz - extent)); z < 24 && z <= cz + extent; z++)
      for (let y = Math.max(0, Math.ceil(cy - ry * 1.6)); y < 13 && y <= cy + ry * 1.6; y++)
        for (let x = Math.max(0, Math.ceil(cx - extent)); x < 50 && x <= cx + extent; x++) {
          const u = ((x - cx) * cs + (z - cz) * sn) / rx
          const v = (y - cy) / ry,
            w = ((z - cz) * cs - (x - cx) * sn) / rz
          const r = Math.sqrt(u * u + v * v + w * w) + 0.12 * (random() - 0.5)
          const i = x + 50 * y + 650 * z
          if (r < distance[i]) distance[i] = r
        }
  }
  const phase = 2 * Math.PI * random()
  for (let i = 0; i < size; i++) {
    const x = i % 50,
      y = Math.floor(i / 50) % 13,
      z = Math.floor(i / 650)
    const a = smooth(clamp((1.24 - distance[i]) / 0.56))
    const contact = Math.exp(-19 * (distance[i] - 1.045) ** 2)
    const heterogeneity =
      0.38 * Math.sin(0.39 * x + 0.72 * z + phase) +
      0.31 * Math.cos(0.63 * y - 0.45 * x - phase) +
      0.58 * (random() - 0.5)
    aggregate[i] = a
    itz[i] = contact
    phi[i] = 0.165 - 0.119 * a + 0.031 * contact + 0.019 * heterogeneity
    // Higher concentration of strain at weak mortar/aggregate interfaces.
    resistance[i] = 1 - 0.25 * a + 0.28 * contact + 0.13 * heterogeneity
    const dx = Math.min(x, 49 - x),
      dy = Math.min(y, 12 - y),
      dz = Math.min(z, 23 - z)
    const depth = 5 * Math.min(dx, dy, dz)
    const exposure = Math.exp(-dx) + Math.exp(-dy) + Math.exp(-dz)
    const susceptibility = (1 - 0.5 * a + 0.69 * contact) * Math.exp(0.68 * heterogeneity)
    multiplier[i] = (susceptibility * (0.56 + 0.44 * exposure)) / (1 + 0.07 * depth + 0.0048 * depth ** 2)
  }
  return {
    idx: lattice.idx,
    ex: lattice.ex,
    ey: lattice.ey,
    ez: lattice.ez,
    phi,
    resistance,
    multiplier,
    aggregate,
    itz,
  }
}

// Additional irreversible exposure per two-hour step. Temperature and
// saturation mismatch load the mortar even without a freeze-thaw cycle.
// Scaling in salt solution can occur on a wet skin before bulk failure.
export function concreteDamage(freeze, iceGrowth, heatShock, stress, drying, salt, exposed, saturation) {
  const wetSkin = smooth(clamp((saturation - 0.56) / 0.36))
  const scaling = salt * exposed * iceGrowth * wetSkin
  const frost = 0.00155 * freeze + 0.00052 * scaling
  const thermal = 3.8e-7 * heatShock * stress ** 2
  const moisture = drying * (0.000005 * (0.8 + stress) + 0.000068 * salt * (0.25 + 0.75 * exposed))
  return frost + thermal + moisture
}

// Average part of the mechanical demand across adjacent control volumes.
// Opposite transfers cancel, so the kernel introduces no extra deterioration.
// Weight the neighbours by inverse squared spacing. Abrasive wear stays local.
export function transferDamage(local, stencil, load, dose, out) {
  for (let i = 0; i < local.length; i++) {
    const n = stencil[i]
    const d = local[i]
    load[i] +=
      d +
      0.012 * (local[n.x0] + local[n.x1] - 2 * d) +
      0.064 * (local[n.y0] + local[n.y1] - 2 * d) +
      0.033 * (local[n.z0] + local[n.z1] - 2 * d)
    dose[out + i] = load[i]
  }
}
