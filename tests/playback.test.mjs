import { test } from 'node:test'
import assert from 'node:assert/strict'
import { playbackClock, displayWeather } from '../src/playback.js'
import { DAY, HOUR, MAX_YEARS, stamp, rates } from '../src/experiment.js'
import { presets, createModel } from '../src/model.js'
import { meadowMotion, meadowDormancy } from '../src/sway.js'

test('Календарные кварталы в обе стороны, концы месяцев и часы', () => {
  const i = rates.findIndex(([r]) => r === 0.25)
  assert.deepEqual(
    rates.slice(i - 1, i + 2).map(([, s]) => s),
    ['30 дней/с', '3 месяца/с', '1 год/с'],
  )
  for (const sign of [-1, 1]) {
    const c = playbackClock(15, 0.25, sign)
    const stamps = [1, 2, 3, 4].map((t) => stamp(c.at(t).date))
    const months =
      sign > 0 ? ['01 сен', '01 дек', '01 мар', '01 июн'] : ['01 мар', '01 дек', '01 сен', '01 июн']
    assert.deepEqual(
      stamps.map((d) => d.day),
      months,
    )
    assert.ok(stamps.every((d) => d.time === '15:00'))
    assert.equal(c.at(4).date, 15 + sign)
    let date
    for (let i = 0; i < 240; i++) date = c.step(1 / 60).date
    assert.equal(date, 15 + sign)
  }
  const aug = playbackClock(91 * DAY, 0.25, 1)
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((t) => stamp(aug.at(t).date).day),
    ['31 авг', '30 ноя', '28 фев', '31 мая', '31 авг'],
  )
  const late = playbackClock(5 + 11.5 * HOUR, 0.25, 1)
  assert.equal(stamp(late.at(1).date).day, '02 сен')
  assert.equal(stamp(late.at(1).date).time, '02:30')
})

test('Одинаковые сезоны на всех больших скоростях, без потери лет при разной частоте кадров', () => {
  const start = 20000 + 137 * DAY + HOUR / 3
  for (const sign of [-1, 1]) {
    const quarter = playbackClock(start, 0.25, sign)
    for (const [rate] of rates.filter(([r]) => r >= 1)) {
      const c = playbackClock(start, rate, sign)
      let last = start
      for (let ms = 0; ms <= 8800; ms += 37) {
        const t = ms / 1000
        const { date, scene } = c.at(t)
        assert.ok(sign * (date - last) >= 0)
        assert.deepEqual(scene, quarter.at(t).scene)
        assert.ok(Math.abs(date - start - sign * t * rate) < 1.01)
        assert.equal(stamp(date).time, stamp(start).time)
        last = date
      }
      assert.equal(c.at(4).date, start + 4 * sign * rate)
      assert.equal(c.at(8).date, start + 8 * sign * rate)
      assert.equal(c.step(1.7).date, c.at(1.7).date)
      assert.equal(c.step(2.3).date, c.at(4).date)
    }
  }
})

test('Границы шкалы и исходный режим наблюдения за сутками', () => {
  assert.equal(playbackClock(MAX_YEARS - 3, 1000, 1).at(1).date, MAX_YEARS)
  assert.equal(playbackClock(1, 5, -1).at(1).date, 0)
  assert.deepEqual(playbackClock(0, HOUR, 1).at(7), { date: 7 * HOUR, scene: null })
  assert.equal(stamp(playbackClock(0, 7 * DAY, 1).at(1).date).day, '08 июн')
  assert.equal(stamp(playbackClock(0, 30 * DAY, 1).at(2.1).date).time, '15:00')
})

test('Весенний переход при обратном ходе и точное состояние после паузы', () => {
  const model = createModel(presets[0])
  const clock = playbackClock(10, 1, -1)
  const sky = displayWeather()
  const meadow = meadowMotion()
  const frame = { sceneModel: model, weather: model.weather(10), stats: { water: 0.1, ice: 0 } }
  sky.update(frame, null, 0)
  meadow.aim(2, 0, 0)
  let date
  for (let i = 1; i <= 282; i++) {
    const p = clock.at(i / 60)
    date = p.date
    frame.weather = Object.freeze(model.weather(date))
    const w = sky.update(frame, p.scene, 1 / 60)
    meadow.aim(w.wind, w.snowTarget, meadowDormancy(p.scene.meadow, presets[0], w.snowTarget))
    meadow.advance(1 / 60)
  }
  assert.equal(stamp(date).day, '29 мар')
  assert.ok(meadow.cover.value > 0.64)
  frame.stats.water = 0.55
  frame.stats.ice = 0.23
  let w
  for (let i = 0; i < 120; i++) {
    w = sky.update(frame, null, 1 / 60)
    meadow.aim(w.wind, w.snowTarget, meadowDormancy(date, presets[0], w.snowTarget))
    meadow.advance(1 / 60)
  }
  assert.equal(sky.moving, false)
  assert.equal(w.waterShift, 0)
  assert.equal(w.iceShift, 0)
  assert.equal(meadow.cover.value, frame.weather.snowCover)
  for (const key in frame.weather) assert.equal(w[key], frame.weather[key])
})
