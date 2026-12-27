import { Vector3 } from 'three'
import { positionBlocks } from '../src/masonryMotion.js'
import { cellBoxes } from '../src/erosionShape.js'

// A strong sign of intrusion: the centre of one surviving material cell is
// inside another brick's remaining solid. Measure in material coordinates,
// independent of the bounding boxes used for the collision broad phase.
export function intrusions(f, pairs = null) {
  const blocks = positionBlocks(f.masonry).filter((b) => b.brick && !b.missing)
  for (const p of blocks) {
    p.ref = p.m.clone().multiply(p.m.clone().makeTranslation(-p.offset[0], -p.offset[1], -p.offset[2]))
    p.inverse = p.ref.clone().invert()
    p.box = cellBoxes(p.e)
    if (p.cells) p.owned = new Set(p.cells)
  }
  const pt = new Vector3()
  let count = 0
  for (const a of blocks)
    for (const b of blocks) {
      if (a === b || Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 340) continue
      const toB = b.inverse.clone().multiply(a.ref)
      const {
        sx,
        sy,
        sz,
        erosion: { nx, ny, nz, solid },
      } = b.e
      for (let i = 0; i < a.e.erosion.solid.length; i++) {
        if (a.e.erosion.solid[i] < 0.15 || (a.owned && !a.owned.has(i))) continue
        const { x, y, z } = pt.fromArray(a.box, i * 6).applyMatrix4(toB)
        if (Math.abs(x) >= sx / 2 || Math.abs(y) >= sy / 2 || Math.abs(z) >= sz / 2) continue
        const j =
          Math.floor((x / sx + 0.5) * nx) +
          nx * (Math.floor((y / sy + 0.5) * ny) + ny * Math.floor((z / sz + 0.5) * nz))
        if (solid[j] < 0.15 || (b.owned && !b.owned.has(j))) continue
        const q = 6 * j
        if (
          Math.abs(x - b.box[q]) < b.box[q + 3] - 0.1 &&
          Math.abs(y - b.box[q + 1]) < b.box[q + 4] - 0.1 &&
          Math.abs(z - b.box[q + 2]) < b.box[q + 5] - 0.1
        ) {
          count++
          if (pairs) {
            const key = [a.i + '.' + a.part, b.i + '.' + b.part].sort().join(' ↔ ')
            pairs[key] = (pairs[key] ?? 0) + 1
          }
        }
      }
    }
  return count
}
