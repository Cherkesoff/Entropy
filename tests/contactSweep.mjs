// Dense replay of the five contact failures from the wall audit. Select
// by involved unit and nearest age because contacts change the chronology.
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { buildGravity } from '../src/gravitySolver.js'
import { installGravity } from '../src/gravityFrame.js'
import { HZ } from '../src/rigidEpisode.js'
import { intrusions } from './intrusions.mjs'

const cases = [
  ['mountain', 'lime', 'none', 3, 7, 55.408],
  ['coast', 'cement', 'none', 10, 14, 159.377],
  ['coast', 'lime', 'lime', 14, 9, 178.645],
  ['coast', 'lime', 'cement', 19, 23, 195.521],
  ['sahara', 'lime', 'lime', 22, 22, 6477.59],
]
let total = 0
for (const [climate, mortar, plaster, a, b, age] of cases) {
  const run = new Experiment({
    ...presets.find((p) => p.id === climate),
    material: 'wall',
    seed: 17465,
    mortar,
    plaster,
  })
  const table = await buildGravity(run.toJSON())
  installGravity(run, table)
  const reference = run.sample(age)
  const atDate = {}
  if (intrusions(reference, atDate)) process.exitCode = 1
  let clip = table.clips
    .filter((c) =>
      c.records.some(({ initial }) => initial.type === 'brick' && [a, b].includes(initial.index)),
    )
    .sort((x, y) => Math.abs(x.years - age) - Math.abs(y.years - age))[0]
  const shifted = !clip || Math.abs(clip.years - age) > Math.max(1, age * 0.02)
  // Optionally follow changed timelines. Exercise both the nearest episode
  // at the original date and the nearest one involving a target brick.
  const intact = reference.masonry.bodies.some((p) => p.index === a && p.part === 0)
  const follow = shifted && (a !== b || !intact) && process.argv.includes('--follow') && clip
  if (shifted && !follow) {
    // The target may still be a single intact body at the old date.
    // In that case also sweep its actual first separation, even if later.
    if (a !== b || !intact) throw Error('Не найден близкий эпизод ' + climate + ' ' + age)
    clip = table.clips.find(
      (c) => c.years >= age && c.events.some((e) => e.index === a && ['split', 'spall'].includes(e.type)),
    )
    if (!clip) throw Error('Не найден последующий раскол кирпича ' + a)
  }
  const nearest = follow && table.clips.slice().sort((x, y) => Math.abs(x.years - age) - Math.abs(y.years - age))[0]
  for (const episode of new Set(nearest ? [nearest, clip] : [clip])) {
    const steps = Math.ceil(HZ * episode.seconds - 1e-7)
    const hits = []
    for (let i = 0; i <= steps; i++) {
      const frame = run.sample(episode.years, { ...episode, fraction: i === steps ? 1 : i / (HZ * episode.seconds) })
      const pairs = {}
      if (intrusions(frame, pairs)) hits.push({ tick: i, pairs })
    }
    total += steps + 2
    console.log(
      JSON.stringify({ climate, mortar, plaster, age, atDate, shifted, years: episode.years, steps, hits }),
    )
    if (hits.length) process.exitCode = 1
  }
}
console.log('Проверено кадров', total)
