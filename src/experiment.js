import { createModel, presets, DEFAULT_SEED, validSeed } from './model.js'
import { createMasonryModel } from './masonryModel.js'
import { gravitySample } from './gravityFrame.js'
import { dampWood } from './birchLitter.js'

export const MAX_YEARS = 50000
export const DAY = 1 / 365
export const HOUR = DAY / 24
export const materials = {
  brick: { name: 'Керамический кирпич', short: 'Кирпич', with: 'с кирпичом' },
  birch: { name: 'Берёзовый брусок', short: 'Берёза', with: 'с берёзой' },
  steel: { name: 'Стальной брусок', short: 'Сталь', with: 'со сталью' },
  concrete: { name: 'Бетонный брусок', short: 'Бетон', with: 'с бетоном' },
  wall: { name: 'Кирпичная стена', short: 'Стена', with: 'со стеной' },
  plastered: { name: 'Кирпич со штукатуркой', short: 'Штукатурка', with: 'с оштукатуренным кирпичом' },
}
export const isMasonry = (id) => id === 'wall' || id === 'plastered'
export function assemblyOptions(material, options = {}) {
  if (!isMasonry(material)) return {}
  const mortar = material === 'wall' ? (options.mortar ?? 'lime') : 'lime'
  const plaster = options.plaster ?? (material === 'wall' ? 'none' : 'lime')
  if (
    !['lime', 'cement'].includes(mortar) ||
    (!['lime', 'cement'].includes(plaster) && !(material === 'wall' && plaster === 'none'))
  )
    throw new RangeError('Неизвестный состав раствора или штукатурки.')
  return { mortar, plaster }
}
export const isMaterial = (id) => typeof id === 'string' && Object.hasOwn(materials, id)
export const modes = {
  natural: 'Поверхность',
  temp: 'Температура',
  water: 'Влага',
  ice: 'Лёд',
  stress: 'Напряжение',
  damage: 'Повреждения',
  porosity: 'Пористость',
  xray: 'Рентген',
  dilation: 'Тепловое расширение ×500',
}
export const axes = { none: 'Целиком', x: 'X', y: 'Y', z: 'Z' }
export const grounds = { grass: 'Луг', soil: 'Земля', stone: 'Камень', sand: 'Песок' }
export const params = {
  min: ['Зимний минимум', '°C', -65, 45, 1],
  max: ['Летний максимум', '°C', -35, 65, 1],
  rain: ['Осадки', 'мм/год', 0, 4000, 10],
  humidity: ['Влажность воздуха', '%', 0, 100, 1],
  wind: ['Скорость ветра', 'м/с', 0, 30, 0.5],
  sun: ['Солнечность', '%', 0, 100, 1],
  salt: ['Засоление', '%', 0, 100, 1],
}
export const limits = [
  [DAY, 'Сутки'],
  [30 * DAY, '30 дней'],
  [1, '1 год'],
  [10, '10 лет'],
  [50, '50 лет'],
  [100, '100 лет'],
  [500, '500 лет'],
  [1000, '1 000 лет'],
  [5000, '5 000 лет'],
  [50000, '50 000 лет'],
]
export const rates = [
  [HOUR / 60, '1 мин/с'],
  [HOUR, '1 ч/с'],
  [DAY / 4, '6 ч/с'],
  [DAY, '1 день/с'],
  [7 * DAY, '7 дней/с'],
  [30 * DAY, '30 дней/с'],
  [0.25, '3 месяца/с'],
  [1, '1 год/с'],
  [5, '5 лет/с'],
  [25, '25 лет/с'],
  [100, '100 лет/с'],
  [1000, '1 000 лет/с'],
]
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
export const num = (n, f = 0) =>
  n.toLocaleString('ru-RU', { minimumFractionDigits: f, maximumFractionDigits: f })
export const asYears = (n) =>
  num(n) +
  ' ' +
  (n % 100 >= 11 && n % 100 <= 14
    ? 'лет'
    : n % 10 === 1
      ? 'год'
      : n % 10 >= 2 && n % 10 <= 4
        ? 'года'
        : 'лет')
export function stamp(t) {
  const mins = Math.round(t * 365 * 1440),
    years = Math.floor(mins / 525600)
  const d = new Date(Date.UTC(2001, 5, 1, 15, mins % 525600))
  const month = 'янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ')[d.getUTCMonth()]
  const pad = (n) => String(n).padStart(2, '0')
  return {
    years,
    age: asYears(years),
    day: pad(d.getUTCDate()) + ' ' + month,
    time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()),
  }
}
export const quantity = (key, val) =>
  key === 'temp' ? num(val, 1) + ' °C' : key === 'stress' ? num(val, 2) + ' МПа' : num(val * 100, 1) + ' %'
export const area = (t) =>
  t >= 1000 ? 'Долгосрочный сценарий' : t >= 1 ? 'Повтор климатического года' : 'Опорный год'

// Each transport cycle includes several MB of time series. Only retain recently
// viewed climates in RAM, even if a file contains many branches.
const recentModels = new Map()
function climateModel(config) {
  const key = JSON.stringify(config)
  const model =
    recentModels.get(key) ?? (isMasonry(config.material) ? createMasonryModel(config) : createModel(config))
  recentModels.delete(key)
  recentModels.set(key, model)
  if (recentModels.size > 6) recentModels.delete(recentModels.keys().next().value)
  return model
}
// A history is a list of climate transitions, never a stream of rendered frames.
// Doses are inherited on the exact boundary. Replaying only needs the active segment.
export class Experiment {
  constructor(config = presets[0]) {
    if (config.material !== undefined && !isMaterial(config.material))
      throw new RangeError('Неизвестный материал.')
    const seed = config.seed === undefined ? DEFAULT_SEED : config.seed
    if (!validSeed(seed)) throw new RangeError('Номер образца должен быть целым числом от 1 до 2147483647.')
    this.history = []
    this.change(0, { ...config, seed })
  }
  get seed() {
    return this.history[0].config.seed
  }
  get material() {
    return this.history[0].config.material
  }
  get assembly() {
    return assemblyOptions(this.material, this.history[0].config)
  }
  change(start, cfg) {
    // Replacing a climate, including the first one, never replaces the material.
    const config = {
      ...cfg,
      seed: this.history.length ? this.seed : cfg.seed,
      material: this.history.length ? this.material : (cfg.material ?? 'brick'),
    }
    delete config.mortar
    delete config.plaster
    Object.assign(config, this.history.length ? this.assembly : assemblyOptions(config.material, cfg))
    const keep = this.history.filter((s) => s.start < start)
    if (keep.length > 31) throw new Error('В одном опыте можно сохранить до 32 периодов.')
    const last = keep.at(-1)
    const dose = last?.model.dose(start, last.dose, last.start)
    const pastCycles = last ? last.pastCycles + last.model.cycles(start, last.start) : 0
    keep.push({
      start,
      config,
      get model() {
        return climateModel(config)
      },
      dose,
      pastCycles,
    })
    this.history = keep
  }
  at(t) {
    let i = this.history.length - 1
    while (i > 0 && this.history[i].start > t) i--
    return this.history[i]
  }
  sample(t, review = null) {
    const s = this.at(t)
    const frame = isMasonry(this.material)
      ? gravitySample(this, t, review)
      : s.model.sample(t, s.dose, s.start, review)
    frame.material = this.material
    if (this.material === 'birch') dampWood(this, frame)
    return frame
  }
  // Re-run the same weather history on a new specimen. The old material's
  // accumulated damage cannot be reused on another material.
  withSpecimen(material, seed = this.seed, options = material === this.material ? this.assembly : {}) {
    const run = new Experiment({
      ...this.history[0].config,
      material,
      seed,
      ...assemblyOptions(material, options),
    })
    for (const s of this.history.slice(1)) run.change(s.start, s.config)
    return run
  }
  clone() {
    const b = Object.create(Experiment.prototype)
    b.history = this.history.slice()
    return b
  }
  toJSON() {
    return this.history.map(({ start, config }) => ({ start, config }))
  }
}
export function readExperiment(raw) {
  const data = JSON.parse(raw)
  const fail = () => {
    throw new Error('Файл опыта повреждён или создан в другой версии.')
  }
  if (
    data.version !== 1 ||
    !Array.isArray(data.runs) ||
    !data.runs.length ||
    data.runs.length > 4 ||
    !Number.isFinite(data.years) ||
    data.years < 0 ||
    data.years > MAX_YEARS
  )
    fail()
  const runs = data.runs.map((history) => {
    if (!Array.isArray(history) || !history.length || history.length > 32 || history[0].start !== 0) fail()
    let run
    for (const s of history) {
      if (!Number.isFinite(s.start) || s.start > MAX_YEARS || (run && s.start <= run.history.at(-1).start))
        fail()
      const cfg = s.config,
        preset = presets.find((p) => p.id === cfg?.id)
      if (!preset || !Object.hasOwn(grounds, cfg.ground)) fail()
      const seed = cfg.seed === undefined ? (run?.seed ?? DEFAULT_SEED) : cfg.seed
      if (!validSeed(seed) || (run && run.seed !== seed)) fail()
      const material = cfg.material === undefined ? (run?.material ?? 'brick') : cfg.material
      if (!isMaterial(material) || (run && run.material !== material)) fail()
      const config = { ...preset, ground: cfg.ground, seed, material }
      if (isMasonry(material)) {
        const layout = assemblyOptions(material, cfg)
        if (run && (layout.mortar !== run.assembly.mortar || layout.plaster !== run.assembly.plaster)) fail()
        Object.assign(config, layout)
      }
      for (const [key, [, , a, b]] of Object.entries(params)) {
        if (!Number.isFinite(cfg[key]) || cfg[key] < a || cfg[key] > b) fail()
        config[key] = cfg[key]
      }
      if (config.min >= config.max) fail()
      if (run) run.change(s.start, config)
      else run = new Experiment(config)
    }
    return run
  })
  return { runs, years: data.years }
}
