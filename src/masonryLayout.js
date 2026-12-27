// Coordinates are in mm. Positive Z faces the initial camera, positive Y
// points upward, y=0 is the support plane. Each horizontal bed belongs to
// one upper unit and covers half of its neighbouring head joints.
function generator(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function masonryLayout(c) {
  const rand = generator(c.seed ^ 0x9ca5e14b)
  const wall = c.material === 'wall'
  const width = wall ? 1030 : 250,
    height = wall ? 440 : 65,
    depth = 120
  const elements = [],
    rows = []
  const lime = c.mortar === 'lime'
  function add(row, col, x, y, sx, sy, kind, vertical = false) {
    const m = kind === 'mortar'
    const phi = (m ? (lime ? 0.32 : 0.19) : 0.23) + (rand() - 0.5) * 0.034
    const base = m ? (lime ? 1.48 : 0.94) : wall ? (lime ? 0.91 : 1.07) : 1
    const vulnerability = base * (0.67 + 0.81 * rand())
    const element = {
      id: elements.length,
      row,
      col,
      x,
      y,
      z: 0,
      sx,
      sy,
      sz: depth,
      kind,
      vertical,
      volume: sx * sy * depth,
      phi,
      vulnerability,
      eccentricity: (rand() - 0.5) * sx * 0.038,
      direction: rand() < 0.5 ? -1 : 1,
      contacts: [],
      owners: [],
      coating: [],
      bed: -1,
    }
    elements.push(element)
    return element
  }
  for (let r = 0; r < (wall ? 6 : 1); r++) {
    const spans = !wall ? [250] : r % 2 ? [120, 250, 250, 250, 120] : [250, 250, 250, 250]
    let left = -width / 2
    const row = []
    for (const [j, span] of spans.entries()) {
      row.push(add(r, j, left + span / 2, 32.5 + r * 75, span, 65, 'brick'))
      left += span + 10
    }
    rows.push(row)
  }
  const brickCount = elements.length
  for (const [r, row] of rows.entries()) {
    for (let j = 0; j < row.length - 1; j++) {
      const b = row[j]
      const head = add(r, j, b.x + b.sx / 2 + 5, b.y, 10, 65, 'mortar', true)
      head.owners = [b.id, row[j + 1].id]
    }
    if (!r) continue
    for (const b of row) {
      const left = b.x - b.sx / 2,
        right = b.x + b.sx / 2
      const x0 = Math.max(-width / 2, left - 5),
        x1 = Math.min(width / 2, right + 5)
      const bed = add(r, b.col, (x0 + x1) / 2, b.y - 37.5, x1 - x0, 10, 'mortar')
      b.bed = bed.id
      bed.owners.push(b.id)
      for (const lower of rows[r - 1]) {
        const lo = Math.max(left, lower.x - lower.sx / 2)
        const hi = Math.min(right, lower.x + lower.sx / 2)
        if (hi <= lo) continue
        b.contacts.push({ id: lower.id, lo, hi })
        bed.owners.push(lower.id)
      }
    }
  }
  const faces = [],
    groups = []
  function coat(face, nx, ny, length, breadth, spacing, stress) {
    const grid = { face, nx, ny, thickness: 10, cells: [], area: (length * breadth) / (nx * ny) }
    const clusters = []
    for (let j = 0; j < ny; j += spacing)
      for (let i = 0; i < nx; i += spacing) {
        const u = Math.min(nx - 0.1, i + (0.15 + 0.7 * rand()) * spacing)
        const v = Math.min(ny - 0.1, j + (0.15 + 0.7 * rand()) * spacing)
        const x = width * (u / nx - 0.5),
          y = (height * v) / ny
        const base = elements.find((e) => Math.abs(x - e.x) <= e.sx / 2 && Math.abs(y - e.y) <= e.sy / 2)
        const rim = Math.min(u, nx - u, v, ny - v)
        const edge = 1 + 0.41 * Math.exp(-rim / 2.8)
        const resistance = c.plaster === 'lime' ? 0.55 : 0.74
        const threshold = (resistance * (0.26 + 1.57 * rand())) / (edge * stress)
        const cluster = { id: groups.length, face, u, v, base: base.id, threshold, cells: [], area: 0 }
        clusters.push(cluster)
        groups.push(cluster)
      }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = i + 0.5,
          y = j + 0.5
        let group,
          best = Infinity
        for (const g of clusters) {
          const dist = (g.u - x) ** 2 + (g.v - y) ** 2
          if (dist < best) {
            group = g
            best = dist
          }
        }
        group.cells.push(grid.cells.length)
        group.area = group.cells.length * grid.area
        grid.cells.push({ group, variation: 0.84 + 0.32 * rand() })
      }
    }
    faces.push(grid)
  }
  if (c.plaster !== 'none') {
    if (wall) coat('front', 52, 22, width, height, 4, 1)
    else {
      coat('front', 25, 7, width, height, 3, 1)
      coat('back', 25, 7, width, height, 3, 0.82)
      coat('top', 25, 12, width, depth, 3, 1.27)
      coat('left', 12, 7, depth, height, 3, 1.08)
      coat('right', 12, 7, depth, height, 3, 1.08)
    }
  }
  for (const e of elements) {
    // A render cell is wider than a mortar joint. Integrate their actual
    // overlap so even the narrowest joint is shielded by an intact coat.
    const weights = new Map()
    if (wall && faces.length) {
      const { nx, ny, cells } = faces[0]
      const x0 = e.x - e.sx / 2 + width / 2,
        x1 = x0 + e.sx
      const y0 = e.y - e.sy / 2,
        y1 = y0 + e.sy
      for (let j = 0; j < ny; j++) {
        const dy = Math.min(y1, ((j + 1) * height) / ny) - Math.max(y0, (j * height) / ny)
        if (dy <= 0) continue
        for (let i = 0; i < nx; i++) {
          const dx = Math.min(x1, ((i + 1) * width) / nx) - Math.max(x0, (i * width) / nx)
          if (dx <= 0) continue
          const g = cells[j * nx + i].group
          weights.set(g, (weights.get(g) || 0) + dx * dy)
        }
      }
    } else for (const g of groups) if (g.area) weights.set(g, g.area)
    const area = [...weights.values()].reduce((a, v) => a + v, 0)
    for (const [g, value] of weights) e.coating.push({ id: g.id, weight: value / area })
  }
  return { elements, brickCount, wall, width, height, depth, faces, groups }
}
