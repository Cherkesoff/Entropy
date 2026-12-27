import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.js'
import { buildGravity } from '../src/gravitySolver.js'
import { gravitySample } from '../src/gravityFrame.js'
import { createMasonryModel, MASONRY_FALL_DURATION } from '../src/masonryModel.js'
import { JOINT_RELEASE } from '../src/jointLoss.js'
import { presets } from '../src/model.js'

const base = { ...presets[0], seed: 307197, material: 'wall', mortar: 'lime', plaster: 'none' }
const wall = createMasonryModel(base)
const close = (x, y, error = 1e-8) => assert.ok(Math.abs(x - y) <= error, x + ' ≠ ' + y)
const tracking = () => ({
  brickYears: new Float64Array(27).fill(Infinity),
  plateYears: new Float64Array(0),
})

function verifyVolume(frame) {
  const elements = frame.masonry.elements
  let total = 0,
    eroded = 0,
    jointVolume = 0,
    jointLost = 0
  for (const e of elements) {
    const volume = e.sx * e.sy * e.sz
    total += volume
    eroded += volume * e.loss
    if (e.kind !== 'mortar') continue
    jointVolume += volume
    jointLost += volume * e.loss
    assert.ok(e.loss >= e.localLoss - 1e-12 && e.loss <= 1)
    close(1 - e.loss, (1 - e.localLoss) * e.retainedSpan)
    if (e.vertical) continue
    const contacts = elements[e.owners[0]].contacts
    let x = e.x - e.sx / 2,
      span = 0
    for (const s of contacts) {
      assert.ok(s.mortarLo >= x - 1e-8)
      assert.ok(s.mortarHi >= s.mortarLo)
      span += s.mortarHi - s.mortarLo
      x = s.mortarHi
    }
    assert.ok(x <= e.x + e.sx / 2 + 1e-8)
    close(span, e.retainedSpan * e.sx)
  }
  close(frame.stats.mortarLoss, jointLost / jointVolume)
  close(frame.stats.loss, eroded / total)
}

test('Выпавшая нижняя опора уносит свой пролёт, несущая площадь соседнего не уменьшается повторно', () => {
  const tr = tracking(),
    t = 10
  tr.brickYears[0] = t
  const at = (age, track) => wall.sample(age, null, 0, null, track)
  const before = at(t, tracking()).masonry.elements
  const half = at(t + JOINT_RELEASE / 2, tr).masonry.elements
  const after = at(t + JOINT_RELEASE, tr).masonry.elements
  const bed = before[5].bed
  assert.ok(JOINT_RELEASE < MASONRY_FALL_DURATION)
  close(before[bed].retainedSpan, 1)
  close(half[bed].retainedSpan, 0.75, 1e-5)
  close(after[bed].retainedSpan, 0.5)
  close(after[bed].loss, (1 + after[bed].localLoss) * 0.5)
  close(after[bed].mortarCentreX, after[bed].x + after[bed].sx / 4)
  assert.equal(after[5].contacts[0].bearing, 0)
  assert.equal(after[5].contacts[0].retainedSpan, 0)
  const intact = at(t + JOINT_RELEASE, tracking()).masonry.elements[5].contacts[1]
  const kept = after[5].contacts[1]
  for (const k of ['bearing', 'bondEnergy', 'bondN', 'capacityN', 'mortarLo', 'mortarHi'])
    close(kept[k], intact[k])
  assert.equal(after[after[4].bed].loss, 1)
  tr.brickYears[1] = 15
  const gone = at(16, tr)
  assert.equal(gone.masonry.elements[bed].loss, 1)
  assert.equal(gone.masonry.elements[bed].mass, 0)
  assert.equal(gone.masonry.elements[5].bearing, 0)
  verifyVolume(gone)
})

test('Уход верхнего кирпича сохраняет кривую локального разрушения и быстро освобождает шов', () => {
  const tr = tracking(),
    t = 25
  const e = wall.sample(t).masonry.elements[5]
  tr.brickYears[e.id] = t
  const frames = [0, 0.02, 0.05, 0.09, 0.11, 0.45, 1].map((fraction) =>
    wall.sample(t, null, 0, { years: t, fraction, duration: MASONRY_FALL_DURATION }, tr),
  )
  const initial = frames[0].masonry.elements[e.bed]
  let prior = 0
  for (const f of frames) {
    const joint = f.masonry.elements[e.bed]
    const smooth = joint.fall ** 2 * (3 - 2 * joint.fall)
    close(joint.localLoss, initial.localLoss + (1 - initial.localLoss) * smooth)
    assert.ok(joint.loss >= prior)
    prior = joint.loss
    verifyVolume(f)
  }
  assert.ok(frames[1].masonry.elements[e.bed].loss < 1)
  assert.equal(frames.at(-2).masonry.elements[e.bed].loss, 1)
  assert.equal(frames.at(-2).masonry.elements[e.bed].bearing, 0)
})

test('Вертикальный шов теряет контакт по мере расхождения торцов и не восстанавливается', () => {
  const tr = tracking()
  let previous = 0,
    partial = false
  for (let t = 0; t <= 250; t += 2) {
    const f = wall.sample(t, null, 0, null, tr)
    const v = f.masonry.elements[27]
    assert.ok(v.loss >= previous)
    if (v.retainedSpan > 0 && v.retainedSpan < 1) partial = true
    if (v.gap >= 2) {
      assert.equal(v.loss, 1)
      assert.equal(v.bondEnergy, 0)
      assert.equal(v.bearing, 0)
    }
    previous = v.loss
    verifyVolume(f)
  }
  assert.ok(partial)
  assert.equal(previous, 1)
})

test('Вехи, обратная перемотка и климатическая ветвь учитывают ушедший раствор', () => {
  const tr = tracking()
  tr.brickYears[0] = 5
  tr.brickYears[1] = 25
  const before = wall.sample(50, null, 0, null, tr)
  for (const event of wall.milestones(null, 0, tr).filter((e) => !e.duration)) {
    const key = event.name.includes('раствора') ? 'mortarLoss' : 'loss'
    const threshold = Number(event.name.match(/\d+/)[0]) / 100
    const value = (t) => wall.sample(t, null, 0, null, tr).stats[key]
    assert.ok(value(event.years) >= threshold - 1e-9)
    assert.ok(value(event.years - 1e-7) < threshold + 1e-9)
  }
  assert.deepEqual(wall.sample(50, null, 0, null, tr), before)
  const newClimate = createMasonryModel({ ...base, ...presets[1] })
  const atCut = newClimate.sample(50, wall.dose(50), 50, null, tr)
  close(atCut.stats.mortarLoss, before.stats.mortarLoss)
  close(atCut.stats.loss, before.stats.loss)
  verifyVolume(atCut)
})

test('Реальные падения на двух составах и разных образцах убирают только утраченные пролёты', async () => {
  for (const [seed, mortar, minimum] of [
    [307197, 'lime', 1],
    [42, 'lime', 2],
    [307197, 'cement', 1],
  ]) {
    const run = new Experiment({ ...base, seed, mortar })
    const table = await buildGravity(run.toJSON())
    const released = table.tracking.brickYears
    const layout = run.sample(0).masonry.elements
    let checked = 0
    // Sample the measured interval between two independent releases. The
    // IDs and dates change with asymmetric erosion and the collision order.
    for (const unit of layout) {
      if (unit.kind !== 'brick' || unit.contacts.length !== 2) continue
      const [a, b] = unit.contacts.map((s) => released[s.id]).sort((a, b) => a - b)
      const age = a + 1.01 * JOINT_RELEASE
      if (!(age < b && age < released[unit.id])) continue
      const f = gravitySample(run, age, null, table)
      const joint = f.masonry.elements[unit.bed],
        upper = f.masonry.elements[unit.id]
      const gone = upper.contacts.find((s) => released[s.id] < age)
      const live = upper.contacts.find((s) => released[s.id] > age)
      if (joint.localLoss >= 0.998 || upper.loss >= 0.985 || f.masonry.elements[live.id].loss >= 0.985)
        continue
      verifyVolume(f)
      assert.equal(gone.mortarHi, gone.mortarLo)
      assert.equal(gone.bearing, 0)
      assert.equal(gone.retainedSpan, 0)
      assert.equal(gone.bondEnergy, 0)
      assert.ok(live.mortarHi > live.mortarLo && live.bearing > 0 && joint.retainedSpan > 0)
      // The centre of a 10 mm head joint partitions the original bed.
      // Outer runs have only one 5 mm extension. Inner runs are equal.
      const mid = (upper.contacts[0].hi + upper.contacts[1].lo) / 2
      const left = joint.x - joint.sx / 2,
        right = joint.x + joint.sx / 2
      if (live === upper.contacts[0]) {
        assert.ok(live.mortarLo >= left - 1e-8 && live.mortarHi <= mid + 1e-8)
      } else {
        assert.ok(live.mortarLo >= mid - 1e-8 && live.mortarHi <= right + 1e-8)
      }
      if (joint.sx === 260) assert.ok(joint.retainedSpan <= 0.5 + 1e-12)
      close(live.bearing, joint.bearing)
      close(live.loadN, upper.loadN)
      checked++
    }
    assert.ok(checked >= minimum, seed + ' ' + mortar + ': ' + checked)
    const erosion = gravitySample(run, 500, null, table)
    const gaps = erosion.masonry.elements.filter((e) => e.vertical && e.gap > 2)
    assert.ok(gaps.length)
    for (const v of gaps) {
      assert.equal(v.loss, 1)
      assert.equal(v.bearing, 0)
    }
  }
})
