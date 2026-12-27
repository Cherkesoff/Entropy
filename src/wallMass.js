// Dry reference density (kg/m³). Pore water belongs to the load case,
// never to the inventory of weathered minerals.
export const ceramicDensity = 1800
export const binderDensity = (mix) => (mix === 'cement' ? 1910 : 1620)
export const coatDensity = (mix) => (mix === 'cement' ? 1840 : 1510)

export function originalMass(e, mortar) {
  return e.sx * e.sy * e.sz * 1e-9 * (e.kind === 'brick' ? ceramicDensity : binderDensity(mortar))
}
export function coatingCellMass(m, face) {
  const c = m.coats[face]
  const area =
    face === 'top' ? m.width * m.depth : m.height * (face === 'left' || face === 'right' ? m.depth : m.width)
  return (area * c.thickness * 1e-9 * coatDensity(m.plaster)) / c.loss.length
}

export function wallInventory(m) {
  let initial = 0,
    released = 0
  for (const e of m.elements) {
    const kg = originalMass(e, m.mortar)
    initial += kg
    released += kg * e.loss
  }
  for (const [face, c] of Object.entries(m.coats ?? {})) {
    const cell = coatingCellMass(m, face)
    initial += cell * c.loss.length
    for (const loss of c.loss) released += cell * loss
  }
  return { initial, released: Math.min(initial, released) }
}
