// Search the model timeline directly. No dependence on playback rate or rendered frames.
import { HOUR, MAX_YEARS, isMasonry } from './experiment.js'
import { masonryEvents } from './masonryModel.js'
import { gravityOf } from './gravityFrame.js'

const milestones = new WeakMap()
const stepsPerYear = 1 / (2 * HOUR)

// loss >= 0.5 corresponds to damage >= 0.8, i.e. (1-exp(-3A))/(1+2exp(-3A)) >= 0.8.
const fractureDose = Math.log(13) / 3
function lostFraction(run, t) {
  const section = run.at(t)
  if (run.material === 'steel') return section.model.lossFraction(t, section.dose, section.start)
  const doses = section.model.dose(t, section.dose, section.start)
  let n = 0
  for (let i = 0; i < doses.length; i++) if (doses[i] >= fractureDose) n++
  return n / doses.length
}

export function materialEvents(run) {
  const table = gravityOf(run)
  if (table) return table.events.filter((e) => !e.duration)
  // Experiment.change replaces the array on edits, invalidating the cached milestones.
  if (milestones.has(run.history)) return milestones.get(run.history)
  if (isMasonry(run.material)) {
    const list = masonryEvents(run).filter((e) => !e.duration)
    milestones.set(run.history, list)
    return list
  }
  const result = []
  const end = lostFraction(run, MAX_YEARS)
  let lower = 0
  const stages =
    run.material === 'steel'
      ? [0.001, 0.01, 0.1, 0.5, 0.9, 1].map((f) => [
          f,
          f === 1 ? 'Металл исчерпан' : 'Потеря ' + (100 * f).toLocaleString('ru-RU') + ' % металла',
        ])
      : [
          [0, run.material === 'birch' ? 'Начало потери древесины' : 'Начало выкрашивания'],
          [0.1, 'Потеря 10 % объёма'],
          [0.5, 'Потеря 50 % объёма'],
          [1, 'Полное разрушение'],
        ]
  for (const [fraction, name] of stages) {
    const reached = (loss) => (fraction === 0 ? loss > 0 : loss >= fraction)
    if (!reached(end)) break
    let lo = lower,
      hi = MAX_YEARS
    while (hi - lo > HOUR) {
      const mid = (hi + lo) / 2
      if (reached(lostFraction(run, mid))) hi = mid
      else lo = mid
    }
    result.push({ years: hi, name })
    lower = hi
  }
  milestones.set(run.history, result)
  return result
}

function climateEvents(run, years) {
  const until = Math.min(years + 1, MAX_YEARS)
  const options = [
    { name: 'Дождь', strength: (w) => w.rain, min: 0.32 },
    { name: 'Снегопад', strength: (w) => w.snow, min: 0.28 },
    { name: 'Мороз', strength: (w) => Math.max(0, -w.temp), min: 2 },
  ]
  // Prefer the first distinct daylight event with visible precipitation. If the
  // whole year is dark or the climate very dry, use the first weaker event.
  const current = run.at(years).model.weather(years)
  for (const item of options) item.active = item.strength(current) > 0.001
  let unresolved = options.length
  for (
    let i = Math.floor(years * stepsPerYear + 1e-6) + 1;
    i <= until * stepsPerYear + 1e-6 && unresolved;
    i++
  ) {
    const t = i / stepsPerYear
    const weather = run.at(t).model.weather(t)
    for (const item of options) {
      if (item.match) continue
      const value = item.strength(weather)
      if (value <= 0.001) {
        item.active = false
        continue
      }
      if (!item.first) item.first = t
      if (item.active) continue
      if (!item.next) item.next = t
      if (weather.light < 0.5) continue
      if (!item.day) item.day = t
      if (value >= item.min) {
        item.match = t
        unresolved--
      }
    }
  }
  return options
    .map((opt) => ({ years: opt.match ?? opt.day ?? opt.next ?? opt.first, name: opt.name }))
    .filter((event) => event.years !== undefined)
}

export function findEvents(run, years) {
  return [...climateEvents(run, years), ...materialEvents(run)].sort((a, b) => a.years - b.years)
}
