import { Worker } from 'node:worker_threads'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { presets, validSeed } from '../src/model.js'
import { materials } from '../src/experiment.js'
const { values: v } = parseArgs({
  options: {
    seed: { type: 'string', default: '17465' },
    jobs: { type: 'string', default: '4' },
    out: { type: 'string' },
    case: { type: 'string' },
    full: { type: 'boolean' },
    report: { type: 'boolean' },
    baseline: { type: 'string' },
  },
})
const seed = Number(v.seed),
  jobs = Number(v.jobs)
if (!validSeed(seed) || !Number.isInteger(jobs) || jobs < 1 || jobs > 12) throw Error('Invalid seed/jobs')
if (v.case && !/^[a-z-]+$/.test(v.case)) throw Error('Invalid case')
const out = resolve(
  v.out ?? 'test-results/audit/' + seed + '/' + (v.case ?? (v.full ? 'full' : 'base')),
)
mkdirSync(out, { recursive: true })
const cases = []
for (const p of presets)
  for (const material in materials) {
    const variants =
      material === 'wall'
        ? ['lime-none', 'cement-none', 'lime-lime', 'lime-cement', 'cement-lime', 'cement-cement']
        : material === 'plastered'
          ? ['lime', 'cement']
          : ['']
    for (const variant of variants) {
      const id = [material, p.id, variant].filter(Boolean).join('-')
      if (v.case ? id !== v.case : !v.full && variant !== variants[0]) continue
      const cfg = { ...p, material, seed }
      if (material === 'wall') [cfg.mortar, cfg.plaster] = variant.split('-')
      if (material === 'plastered') cfg.plaster = variant
      cases.push({ id, cfg, file: join(out, id + '.json') })
    }
  }
if (!cases.length) throw Error('Unknown case')
if (!v.report)
  execFileSync(process.execPath, ['build.mjs'], { cwd: new URL('../', import.meta.url), stdio: 'inherit' })
const build = createHash('sha256')
  .update(readFileSync(new URL('../dist/Энтропия.html', import.meta.url)))
  .digest('hex')
let cursor = 0,
  count = 0
async function queue() {
  while (cursor < cases.length) {
    const { cfg, id, file } = cases[cursor++]
    const data = await new Promise((ok, fail) => {
      const w = new Worker(new URL('./scan.mjs', import.meta.url), { workerData: cfg })
      w.once('message', ok)
      w.once('error', fail)
      w.once('exit', (code) => fail(Error(id + ' exit ' + code)))
    })
    writeFileSync(file, JSON.stringify({ id, build, ...data }))
    console.log(
      ++count + '/' + cases.length,
      id,
      data.frames.length,
      'frames',
      data.repeat.length,
      'rewind mismatches',
    )
  }
}
if (!v.report) await Promise.all(Array.from({ length: jobs }, queue))
const results = cases.map(({ file, cfg }) => {
  const d = JSON.parse(readFileSync(file, 'utf8'))
  if (d.build !== build || JSON.stringify(cfg) !== JSON.stringify(d.config)) throw Error('Stale ' + file)
  return d
})
const { report } = await import('./auditReport.mjs')
const prior = v.baseline ? JSON.parse(readFileSync(join(resolve(v.baseline), 'summary.json'), 'utf8')) : null
report(out, results, prior)
