// Compare identical courses across specimens without changing the app's
// default specimen or persisting any experiment in the browser.
import { Worker, workerData, parentPort } from 'node:worker_threads'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { buildGravity } from '../src/gravitySolver.js'
import { installGravity } from '../src/gravityFrame.js'
import { positionBlocks } from '../src/masonryMotion.js'
import { bearingHeights } from '../src/erosionShape.js'
import { intrusions } from './intrusions.mjs'

const seeds = [17465, 358701, 115444, 307197, 42, 307199]
const scenarios = [
  ['mid', 'none'],
  ['mid', 'lime'],
  ['mid', 'cement'],
  ['sahara', 'none'],
  ['sahara', 'cement'],
  ['tropics', 'none'],
]
function experiment(seed, [climate, plaster]) {
  return new Experiment({
    ...presets.find((p) => p.id === climate),
    seed,
    material: 'wall',
    mortar: 'lime',
    plaster,
  })
}
function loads(run, id, years) {
  const e = run.sample(years).masonry.elements[id]
  return {
    years,
    load: e.loadN,
    contacts: e.contacts.map((c) => ({ id: c.id, load: c.loadN, area: c.bearing })),
  }
}
async function inspect({ seed, scenario }) {
  const run = experiment(seed, scenario)
  const t = await buildGravity(run.toJSON())
  installGravity(run, t)
  const height = run.sample(0).masonry.height
  let highest = null,
    detached = null,
    above = 0,
    overlap = 0
  const elevated = new Set()
  for (const [index, c] of t.clips.entries()) {
    const f = run.sample(c.years, { ...c, fraction: 1 })
    const m = f.masonry
    overlap += intrusions(f)
    let best = null
    for (const b of positionBlocks(m)) {
      if (!b.brick || b.missing || b.e.loss >= 1) continue
      const [lo, hi] = bearingHeights(b.e, b.cells, b.rot.toArray(), b.offset)
      const top = b.y + hi
      if (hi <= lo || (best && top <= best.top)) continue
      const part = m.bodies.find((p) => p.index === b.i && p.part === b.part)
      const footprint = part?.base?.footprint
      best = {
        index,
        years: c.years + c.duration,
        top,
        id: b.i,
        part: b.part,
        center: b.y,
        detached: !!part,
        tilt:
          (Math.acos(Math.min(1, Math.abs(1 - 2 * (b.rot.x * b.rot.x + b.rot.z * b.rot.z)))) * 180) / Math.PI,
        reference: part?.base?.key,
        footprint,
      }
    }
    if (!best) continue
    if (!highest || best.top > highest.top) highest = best
    if (best.detached && (!detached || best.top > detached.top)) detached = best
    if (best.top > height + 0.1) {
      above++
      elevated.add(best.id)
    }
  }
  const event = above ? highest : (detached ?? highest)
  const release = t.tracking.brickYears[event.id]
  const initial = loads(run, event.id, 0)
  const prior = Number.isFinite(release) ? loads(run, event.id, Math.max(0, release - 1 / 365)) : null
  return {
    seed,
    scenario,
    height,
    clips: t.clips.length,
    above,
    overlap,
    elevated: [...elevated],
    maximum: highest.top,
    event,
    release,
    initial,
    prior,
    config: run.history[0].config,
  }
}
if (parentPort) {
  parentPort.postMessage(await inspect(workerData))
} else {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, jobs: { type: 'string', default: '4' }, report: { type: 'boolean' } },
  })
  const jobs = Number(values.jobs)
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 12) throw Error('Invalid jobs')
  const root = resolve(values.out ?? 'test-results/support-sweep')
  mkdirSync(root, { recursive: true })
  const file = join(root, 'support.json')
  if (!values.report) {
    const queue = seeds.flatMap((seed) => scenarios.map((scenario) => ({ seed, scenario })))
    const list = []
    await Promise.all(
      Array.from({ length: jobs }, async () => {
        while (queue.length) {
          const workerData = queue.shift()
          const row = await new Promise((ok, fail) => {
            const w = new Worker(new URL(import.meta.url), { workerData })
            w.once('message', ok)
            w.once('error', fail)
            w.once('exit', (code) => fail(Error('Worker exit ' + code)))
          })
          list.push(row)
          console.log(list.length, row.seed, row.scenario.join('-'), row.above, row.event.id, row.overlap)
        }
      }),
    )
    const index = (row) =>
      seeds.indexOf(row.seed) * scenarios.length +
      scenarios.findIndex((s) => s.join() === row.scenario.join())
    list.sort((a, b) => index(a) - index(b))
    const m = experiment(seeds[0], scenarios[0]).sample(0).masonry
    const layout = m.elements.slice(0, m.brickCount).map(({ id, x, y, sx, sy }) => ({ id, x, y, sx, sy }))
    writeFileSync(file, JSON.stringify({ seeds, scenarios, list, layout }))
  }
  const { supportReport } = await import('./supportReport.mjs')
  writeFileSync(join(root, 'index.html'), supportReport(JSON.parse(readFileSync(file, 'utf8'))))
}
