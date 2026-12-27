import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { fractureState, updateDeposits } from '../src/fractureMotion.js'
import { createBed, PITCH, WIDTH, DEPTH } from '../src/depositBed.js'
import { media } from '../src/materialLayer.js'
import { mineralBank } from '../src/mineralRunout.js'

const sum = (a) => a.reduce((s, n) => s + n, 0)
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b)
function at(r, years, bed) {
  const f = r.sample(years)
  f.fractures = fractureState(r, f)
  updateDeposits(r, f, bed)
  return f
}
test('Профиль осыпи не образует вала высотой с образец и сохраняет каждую фракцию', () => {
  const bed = createBed()
  for (const material of ['concrete', 'brick']) {
    const r = new Experiment({ ...presets[0], seed: 307197, material })
    const first = at(r, 500, bed)
    const snapshot = bed.surface.slice()
    const { peak, litres, kg } = first.stats.rubble
    assert.ok(peak > 10 && peak < 45, material + ' peak ' + peak)
    const nonzero = bed.loose.filter((h) => h > 0.5).sort()
    assert.ok(nonzero[Math.floor(0.95 * nonzero.length)] < 28)
    const removed = first.sediment.totals
    const equivalent = (kg / media[material].rho) * 1000
    assert.ok(litres > equivalent)
    assert.ok(
      litres <
        1.95 *
          (removed.chips * media[material].sizes[0] +
            removed.grit * media[material].sizes[1] +
            removed.fines * media[material].sizes[2]),
    )
    for (const t of [50, 100, 1500, 500]) {
      const f = at(r, t, bed)
      for (const field of ['chips', 'grit', 'fines']) {
        close((sum(bed[field]) * PITCH ** 2) / 1950000, f.sediment.totals[field])
        assert.ok(bed[field].every((h) => Number.isFinite(h) && h >= 0))
      }
      close((sum(bed.loose) * PITCH ** 2) / 1e6, f.stats.rubble.litres)
      assert.ok(bed.terrain.every((h, i) => h >= 0 && h <= bed.surface[i]))
      // Check the whole eight-neighbour stencil. A diagonal bank next
      // to a turned solid can be separated along both cardinal axes.
      for (let i = WIDTH; i < WIDTH * (DEPTH - 1); i++) {
        if (!(i % WIDTH) || !((i + 1) % WIDTH)) continue
        const step =
          bed.loose[i] -
          Math.max(
            bed.loose[i - 1],
            bed.loose[i + 1],
            bed.loose[i - WIDTH],
            bed.loose[i + WIDTH],
            bed.loose[i - WIDTH - 1],
            bed.loose[i - WIDTH + 1],
            bed.loose[i + WIDTH - 1],
            bed.loose[i + WIDTH + 1],
          )
        assert.ok(step < Math.SQRT2 * PITCH, material + ' at ' + t + ' step ' + step)
      }
    }
    assert.deepEqual(bed.surface, snapshot)
  }
})
test('Смешанная крупность уменьшает объём в пределах пустот. Чистый щебень сохраняет насыпной объём', () => {
  const w = 35,
    n = w * w,
    field = () => new Float32Array(n)
  const solve = mineralBank(w, w, PITCH)
  function pile(c, g, f) {
    const inputs = [c, g, f],
      grains = [field(), field(), field(), field()]
    const p = media.concrete,
      loose = field(),
      i = (n - 1) / 2
    inputs.forEach((v, j) => {
      grains[j][i] = v
      loose[i] += p.sizes[j] * v
    })
    const original = loose[i]
    solve(
      { fractures: { seed: 11 } },
      p,
      field().fill(1),
      field(),
      field().fill(Infinity),
      field(),
      loose,
      grains,
      (a, b, share) => {
        for (const m of [loose, ...grains]) {
          const v = m[a] * share
          m[b] += v
          m[a] -= v
        }
      },
    )
    inputs.forEach((v, j) => close(v, sum(grains[j]), 1e-4))
    // On bare ground there is no support for a cliff. Check every
    // horizontal, vertical and diagonal edge against the repose slope.
    for (let z = 1; z < w - 1; z++)
      for (let x = 1; x < w - 1; x++) {
        const i = x + z * w
        for (const off of [1, w, w - 1, w + 1]) {
          const run = off === 1 || off === w ? PITCH : Math.SQRT2 * PITCH
          assert.ok(Math.abs(loose[i] - loose[i + off]) < run * p.slope + 0.15)
        }
      }
    return { volume: sum(loose), original }
  }
  const dry = pile(40, 0, 0),
    mixed = pile(22, 12, 6)
  close(dry.volume, dry.original, 1e-4)
  assert.ok(mixed.volume >= 40 && mixed.volume < mixed.original)
})
