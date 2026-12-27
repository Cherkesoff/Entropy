import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { presets } from '../src/model.js'
import { visibleBreaks } from '../src/fractureEvents.js'
import { fractureState, updateDeposits } from '../src/fractureMotion.js'
import { Vector3 } from 'three'

function location(frame, id, pose) {
  const p = new Vector3()
  let n = 0
  for (let i = 0; i < 15600; i++)
    if (frame.ids[i] === id) {
      n++
      p.x += (i % 50) * 5 - 122.5
      p.y += (((i / 50) | 0) % 13) * 5 + 2.5
      p.z += ((i / 650) | 0) * 5 - 57.5
    }
  return p.divideScalar(n).applyQuaternion(pose.q).add(pose.p)
}
test('Осыпь не выталкивает опирающийся фрагмент №17465 в конце повтора', () => {
  const run = new Experiment({ ...presets[0], seed: 17465 })
  const event = visibleBreaks(run).find((e) => e.years >= 367 && e.years < 368 && e.visible > 1000)
  assert.ok(event)
  const sample = run.sample(event.years)
  function height(fraction) {
    sample.fractures = fractureState(run, sample, { ...event, fraction })
    updateDeposits(run, sample)
    return location(sample.fractures, event.child, sample.fractures.poses[event.child]).y
  }
  const initial = height(0)
  for (const u of [0.25, 0.8, 0.93, 0.99, 1, 0.99, 0]) assert.ok(height(u) <= initial + 0.1)
})

test('Щепка на побережье оседает без подъёма при повороте и без скачка в последнем кадре', () => {
  const run = new Experiment({ ...presets.find((p) => p.id === 'coast'), material: 'birch', seed: 17465 })
  const event = visibleBreaks(run).find((e) => e.fault === 171)
  const sample = run.sample(event.years)
  const point = new Vector3()
  function height(fraction) {
    const g = (sample.fractures = fractureState(run, sample, { ...event, fraction }))
    updateDeposits(run, sample)
    const pose = g.poses[event.child]
    let y = 0,
      count = 0
    for (let i = 0; i < g.ids.length; i++) {
      if (g.ids[i] !== event.child || sample.fields.loss[i] >= 0.5) continue
      point
        .set((i % 50) * 5 - 122.5, (((i / 50) | 0) % 13) * 5 + 2.5, ((i / 650) | 0) * 5 - 57.5)
        .applyQuaternion(pose.q)
        .add(pose.p)
      assert.ok(point.y >= 2.45 - 0.001)
      y += point.y
      count++
    }
    return y / count
  }
  const start = height(0)
  const end = height(1)
  assert.ok(start - end > 5)
  for (const u of [0.84, 0.86, 0.9, 0.93, 0.95, 0.99, 0.9999]) assert.ok(height(u) <= start + 0.01)
  assert.ok(Math.abs(height(0.9999) - end) < 0.05)
  assert.equal(height(1), end)
})

test('На последнем кадре раскола в Арктике ещё не начинается соседний раскол той же даты', () => {
  const run = new Experiment({ ...presets.find((p) => p.id === 'arctic'), seed: 17465 })
  const events = visibleBreaks(run)
  const e = events.find((a, i) => events[i + 1]?.years === a.years && events[i + 1].parent === a.child)
  assert.ok(e)
  const sample = run.sample(e.years)
  const at = (fraction) => fractureState(run, sample, { ...e, fraction })
  assert.equal(at(0.99).mask, at(1).mask)
  assert.ok(fractureState(run, sample).mask > at(1).mask)
})

test('Падение вычисляется отдельно, перемотка повторяет положение и поворот', () => {
  const run = new Experiment()
  const event = visibleBreaks(run)[0]
  const sample = run.sample(event.years)
  const at = (fraction) => fractureState(run, sample, { ...event, fraction })
  const start = at(0),
    part = at(0.2),
    end = at(1)
  const p = event.child
  assert.deepEqual(start.poses[p], start.poses[event.parent])
  assert.ok(location(start, p, start.poses[p]).distanceTo(location(end, p, end.poses[p])) > 5)
  assert.ok(location(start, p, start.poses[p]).y > location(end, p, end.poses[p]).y)
  assert.notDeepEqual(start.poses[p].q, end.poses[p].q)
  assert.notDeepEqual(part.poses[p], end.poses[p])
  assert.deepEqual(part.poses, at(0.2).poses)
  assert.deepEqual(fractureState(run, sample).poses, end.poses)
})
test('Разделившиеся части воспроизводятся после замены климата и возврата в прошлое', () => {
  const run = new Experiment({ ...presets[0], seed: 307199 })
  const before = fractureState(run, run.sample(22))
  const branch = run.clone()
  branch.change(25, presets[1])
  fractureState(branch, branch.sample(700))
  assert.deepEqual(before.poses, fractureState(branch, branch.sample(22)).poses)
  assert.deepEqual(before.poses, fractureState(run.clone(), run.sample(22)).poses)
})
test('Конечные позы сохраняют нормированные повороты и контакт с грунтом', () => {
  for (const seed of [307197, 307199, 356154]) {
    const run = new Experiment({ ...presets[0], seed })
    for (const years of [50, 120, 350, 50000]) {
      const f = run.sample(years)
      f.fractures = fractureState(run, f)
      updateDeposits(run, f)
      const { poses, ids, lifts } = f.fractures
      const pt = new Vector3()
      const bottoms = poses.map(() => Infinity)
      const gaps = poses.map(() => Infinity)
      poses.forEach(({ q, p }) => {
        assert.ok(Math.abs(q.length() - 1) < 1e-5)
        assert.ok(p.toArray().every(Number.isFinite))
      })
      for (let i = 0; i < 15600; i++)
        if (f.fields.loss[i] < 0.5) {
          const j = ids[i],
            s = poses[j]
          pt.set((i % 50) * 5 - 122.5, (((i / 50) | 0) % 13) * 5 + 2.5, ((i / 650) | 0) * 5 - 57.5)
            .applyQuaternion(s.q)
            .add(s.p)
          bottoms[j] = Math.min(bottoms[j], pt.y)
          gaps[j] = Math.min(gaps[j], pt.y - 2.45 - f.depositBed.support(pt.x, pt.z))
        }
      for (const [j, h] of bottoms.entries())
        if (Number.isFinite(h)) {
          assert.ok(Math.abs(h - 2.45 - lifts[j]) < 0.01)
          // Cover can bury a settled piece but never leave it above its support.
          assert.ok(gaps[j] < 0.01)
          assert.ok(lifts[j] >= 0)
        }
    }
  }
})

test('Две половины на общей плоской опоре сохраняют позу при раскрытии трещины', () => {
  const run = new Experiment({ ...presets[0], seed: 307199 })
  const event = visibleBreaks(run)[0]
  assert.ok(event.rel > 0.3)
  const frame = run.sample(event.years)
  const before = fractureState(run, run.sample(event.years - 1e-8)).poses[event.parent]
  for (let tick = 0; tick <= 144; tick++) {
    const { poses } = fractureState(run, frame, { ...event, fraction: tick / 144 })
    assert.deepEqual(poses[event.parent], before)
    assert.deepEqual(poses[event.child], before)
  }
  assert.deepEqual(fractureState(run, frame).poses, [before, before])
})

test('Откол угла не сдвигает опирающуюся часть и уже лежащих соседей', () => {
  let checked = 0,
    split = 0
  for (const seed of [307197, 307199, 356154, 1, 42]) {
    const run = new Experiment({ ...presets[0], seed })
    for (const event of visibleBreaks(run).slice(0, 10)) {
      if (event.rel >= 0.12) continue
      const frame = run.sample(event.years)
      let base = 0
      for (let i = 0; i < event.ids.length; i++) {
        if (event.ids[i] === event.parent && frame.fields.loss[i] < 0.5 && Math.floor(i / 50) % 13 === 0)
          base++
      }
      if (base < 100) continue
      const at = (fraction) => fractureState(run, frame, { ...event, fraction }).poses
      const initial = at(0)
      assert.deepEqual(initial[event.child], initial[event.parent])
      for (const t of [0.025, 0.1, 0.25, 0.5, 0.9, 1]) {
        const poses = at(t)
        for (let i = 0; i < initial.length; i++) if (i !== event.child) assert.deepEqual(poses[i], initial[i])
      }
      assert.deepEqual(at(1), fractureState(run, frame).poses)
      checked++
      if (event.parent > 0) split++
    }
  }
  assert.ok(checked > 10 && split > 0)
})
