import { parentPort, workerData } from 'node:worker_threads'
import { Experiment, MAX_YEARS, isMasonry } from '../src/experiment.js'
import { fractureState, updateDeposits } from '../src/fractureMotion.js'
import { visibleBreaks } from '../src/fractureEvents.js'
import { birchExposure } from '../src/birchExposure.js'
import { buildGravity } from '../src/gravitySolver.js'
import { installGravity } from '../src/gravityFrame.js'
import { positionBlocks } from '../src/masonryMotion.js'
import { bearingHeights, shapeOf } from '../src/erosionShape.js'
import { createBed, PITCH, WIDTH } from '../src/depositBed.js'
import { intrusions } from './intrusions.mjs'
import { probeBed } from './bedSweep.mjs'
import { supportName } from '../src/supportFootprint.js'
import { talusTop } from '../src/talusSurface.js'
import { Vector3 } from 'three'

const calendar = [
  0,
  1 / 365,
  0.25,
  0.5,
  0.75,
  1,
  2,
  3,
  5,
  7,
  10,
  15,
  20,
  25,
  30,
  40,
  50,
  60,
  75,
  90,
  100,
  120,
  150,
  175,
  177,
  200,
  215,
  250,
  300,
  350,
  367,
  369,
  400,
  450,
  500,
  600,
  700,
  800,
  900,
  1000,
  1200,
  1500,
  1750,
  2000,
  2500,
  3000,
  3500,
  4000,
  4500,
  5000,
  5500,
  6000,
  7000,
  8000,
  9000,
  10000,
  12500,
  15000,
  17500,
  20000,
  25000,
  30000,
  35000,
  40000,
  45000,
  MAX_YEARS,
]
function schedule(run, table) {
  const times = calendar.map((years) => ({ years }))
  const events = table ? table.clips : visibleBreaks(run)
  for (const [index, e] of events.entries()) {
    if (e.years > MAX_YEARS) continue
    const name = e.name ?? table.events.find((a) => a.years === e.years)?.name ?? 'Движение'
    const moments = table ? [0, 0.25, 0.5, 0.75, 0.99, 1] : [0, 0.25, 0.5, 0.9, 0.99, 1]
    if (table)
      for (const hit of e.events)
        if (['release', 'peel', 'split'].includes(hit.type) && e.seconds > 0) moments.push(hit.t / e.seconds)
    for (const fraction of [...new Set(moments)].sort((a, b) => a - b)) {
      if (!(fraction >= 0 && fraction <= 1)) continue
      times.push({
        years: e.years,
        index,
        name,
        fraction,
        ...(table ? { duration: e.duration } : { fault: e.fault, child: e.child, parent: e.parent }),
      })
    }
  }
  return times.sort((a, b) => a.years - b.years)
}

function heights(frame, key, initial) {
  const pairs = {}
  let crown
  let top = 0,
    bottom = Infinity,
    moment = 0,
    mass = 0,
    childY = 0,
    n = 0,
    bodies = 0,
    overlap = 0
  function part(y, lo, hi, m) {
    bottom = Math.min(bottom, lo)
    top = Math.max(top, hi)
    moment += y * m
    mass += m
  }
  if (frame.masonry) {
    const m = frame.masonry
    if (m.width > 400) overlap = intrusions(frame, pairs)
    for (const b of positionBlocks(m)) {
      if (!b.brick || b.missing || b.e.loss >= 1) continue
      const [lo, hi] = b.e.erosion
        ? bearingHeights(b.e, b.cells, b.rot.toArray(), b.offset)
        : [-b.size[1] / 2, b.size[1] / 2]
      if (hi <= lo) continue
      const volume = b.e.erosion ? shapeOf(b.e, b.cells).volume : b.size[0] * b.size[1] * b.size[2]
      if (m.width > 400) {
        const id = b.i + '.' + b.part
        if (key.fraction === 0) initial.set(id, b.y)
        if (b.y + hi > top) {
          const current = m.bodies.find((p) => p.index === b.i && p.part === b.part)
          const support = current?.base
          const footprint =
            current && key.fraction !== undefined && key.fraction < 1 ? null : support?.footprint
          const tilt =
            (Math.acos(Math.min(1, Math.abs(1 - 2 * (b.rot.x * b.rot.x + b.rot.z * b.rot.z)))) * 180) /
            Math.PI
          crown = {
            topId: id,
            topCenter: b.y,
            tilt,
            topBearing: !current
              ? 'связи'
              : footprint
                ? footprint.reactions
                    .map((r) => supportName(r.key) + ' · ' + (100 * r.share).toFixed(1) + '%')
                    .join(' / ')
                : key.fraction < 1
                  ? 'повтор'
                  : support
                    ? 'контакт ' + supportName(support.key)
                    : '—',
          }
          if (footprint) {
            crown.measuredAt = footprint.years
            crown.supportMargin = footprint.margin
            crown.reactionN = footprint.total
            crown.heightReference = supportName(support.key)
          }
          if (initial?.has(id)) crown.centerShift = b.y - initial.get(id)
        }
      }
      part(b.y, b.y + lo, b.y + hi, volume)
      bodies++
    }
  } else if (frame.material === 'steel') {
    // Six independent corrosion fronts truncate each occupied cell.
    const [, , base, roof] = frame.fields.depths
    for (let i = 0; i < 15600; i++) {
      const retained = 1 - frame.fields.loss[i]
      if (retained <= 0) continue
      const column = (i % 50) + 50 * ((i / 650) | 0),
        y = 5 * (((i / 50) | 0) % 13)
      const lo = Math.max(y, base[column]) + frame.fractures.poses[0].p.y
      const hi = Math.min(y + 5, 65 - roof[column]) + frame.fractures.poses[0].p.y
      part((lo + hi) / 2, lo, hi, retained)
      bodies = 1
    }
  } else {
    const { ids, poses } = frame.fractures
    const seen = new Set(),
      v = new Vector3()
    for (let i = 0; i < 15600; i++) {
      if (frame.fields.loss[i] >= 0.5) continue
      const id = ids[i],
        a = poses[id]
      seen.add(id)
      v.set((i % 50) * 5 - 122.5, (((i / 50) | 0) % 13) * 5 + 2.5, ((i / 650) | 0) * 5 - 57.5)
        .applyQuaternion(a.q)
        .add(a.p)
      part(v.y, v.y - 2.45, v.y + 2.45, 1)
      if (id === key.child) {
        childY += v.y
        n++
      }
    }
    bodies = seen.size
  }
  return {
    top,
    bottom: bodies ? bottom : 0,
    center: mass ? moment / mass : 0,
    bodies,
    overlap,
    ...crown,
    ...(overlap ? { pairs } : {}),
    ...(n ? { childY: childY / n } : {}),
  }
}

function columnStep(f) {
  const g = f.masonry?.ground
  const layer = g?.sediment?.depth ?? f.depositBed.loose
  const nx = g?.nx ?? WIDTH
  let step = 0,
    at = 0
  for (let i = nx + 1; i < layer.length - nx - 1; i++) {
    if (layer[i] <= step || !(i % nx) || !((i + 1) % nx)) continue
    const side = Math.max(
      layer[i - 1],
      layer[i + 1],
      layer[i - nx],
      layer[i + nx],
      layer[i - nx - 1],
      layer[i - nx + 1],
      layer[i + nx - 1],
      layer[i + nx + 1],
    )
    if (layer[i] - side > step) {
      step = layer[i] - side
      at = i
    }
  }
  const pitch = g ? g.width / (nx - 1) : PITCH
  if (g && step > pitch * Math.SQRT2) {
    // The depth may change abruptly above a hollow in the underlying
    // soil. Record the actual exposed relief at the same sample too.
    const h = talusTop(g)
    const neighbour = Math.max(...[-1, 1, -nx, nx, -nx - 1, -nx + 1, nx - 1, nx + 1].map((d) => h[at + d]))
    return { step, pitch, surfaceStep: Math.max(0, h[at] - neighbour) }
  }
  return { step, pitch }
}

// Compare the first 100 ms independently of how long the episode lasts.
// Count each pre-existing piece once. Exclude new daughter fragments.
export function onset(clip) {
  const early = [],
    restarted = []
  for (const r of clip.records) {
    if (r.initial.type !== 'brick' || r.start > 0.1 || r.initial.partedAt >= clip.years) continue
    const k = r.keys
    let d = 0
    for (let j = 8; j < k.length && k[j] <= 0.100001; j += 8)
      d = Math.max(d, Math.hypot(k[j + 1] - k[1], k[j + 2] - k[2], k[j + 3] - k[3]))
    if (d <= 1) continue
    const id = r.initial.index + '.' + r.initial.part
    early.push(id)
    if (r.start === 0 && r.initial.base && !r.wake) restarted.push(id)
  }
  return { early, restarted }
}

export async function scan(config) {
  const run = new Experiment(config)
  let table
  if (isMasonry(run.material)) {
    table = await buildGravity(run.toJSON())
    installGravity(run, table)
  }
  const bed = createBed()
  const starts = new Map()
  function sample(key) {
    const review = key.index == null ? null : key
    const f = run.sample(key.years, table ? review : null)
    f.ground = config.ground
    if (!table) {
      if (run.material === 'birch') f.birchExposure ??= birchExposure(run, key.years)
      f.fractures = fractureState(run, f, review)
      updateDeposits(run, f, bed)
    }
    const { rubble, loss, water: moisture, ice, damage, stress, temp, cycles, impacts, splits } = f.stats
    if (key.fraction === 0) starts.set(key.index, new Map())
    const row = {
      ...key,
      ...rubble,
      ...heights(f, key, starts.get(key.index)),
      ...columnStep(f),
      loss,
      moisture,
      ice,
      damage,
      stress,
      temp,
      cycles,
      impacts,
      splits,
    }
    for (const k in row)
      if (typeof row[k] === 'number' && !Number.isFinite(row[k]))
        throw Error('Nonfinite ' + k + ' ' + JSON.stringify(key))
    return row
  }
  const keys = schedule(run, table)
  const frames = keys.map(sample)
  if (config.material === 'wall') {
    for (const x of frames) {
      if (x.fraction !== 0) continue
      const clip = table.clips[x.index]
      x.tail = clip.tail
      x.tailId = clip.tailId
      x.motionSeconds = clip.motionSeconds ?? clip.seconds
      Object.assign(x, onset(clip))
      if (
        clip.events.some((e) => e.type === 'release') ||
        clip.records.some((r) => r.initial.type === 'brick')
      )
        Object.assign(x, probeBed(run, clip))
    }
  }
  const repeat = []
  for (let i = keys.length - 1; i >= 0; i -= Math.max(1, Math.floor(keys.length / 9))) {
    const again = sample(keys[i])
    if (
      Object.keys(again).some((k) => typeof again[k] === 'number' && Math.abs(again[k] - frames[i][k]) > 1e-6)
    )
      repeat.push(i)
  }
  return { config, frames, repeat }
}
if (parentPort) parentPort.postMessage(await scan(workerData))
