import { restTravel } from '../src/edgeTravel.js'
export const rules = {
  unsettled: 'Остановка в движении',
  balance: 'Нарушен баланс массы',
  negative: 'Отрицательная масса или объём',
  recovery: 'Возврат утраченного материала',
  reverse: 'Снизился суммарный вынос',
  range: 'Показатель вне 0…1',
  empty: 'Осыпь без массы или объёма',
  repeat: 'Перемотка изменила результат',
  rise: 'Подъём центра отколовшейся части',
  lift: 'Подъём общего центра керамики',
  high: 'Верх выше исходного после остановки',
  jump: 'Скачок высоты при разрушении',
  sink: 'Ниже земли',
  overlap: 'Пересечение кирпичей в покое',
  collision: 'Пересечение в движении',
  spire: 'Осыпь выше исходного тела',
  spike: 'Локальный перепад толщины осыпи',
  persistent: 'Осыпь ≥ 1 мм к концу',
  flash: 'Изменение осыпи за эпизод более 5 мм',
  abrupt: 'Скачок осыпи в первые 100 мс',
  peakJump: 'Скачок максимальной толщины за шаг',
  localJump: 'Скачок поверхности в точке за шаг',
  restart: 'Движение без причины в начале эпизода',
  density: 'Проверить плотность осыпи',
  frozen: 'Высота почти не меняется за 10 тысяч лет',
}
const failures = new Set(['balance', 'negative', 'recovery', 'reverse', 'range', 'empty', 'repeat'])
const massKeys = ['intact', 'kg', 'buried', 'decayed', 'wind', 'water', 'escaped', 'film']
export function diagnose({ frames: f, repeat, config, id }) {
  const initial = f[0].initial,
    h = f[0].top
  const eps = Math.max(1e-6, initial * 1e-6)
  let peak = 0,
    maxMass = 0,
    growth = 0,
    previous = 0,
    highest = 0,
    maxError = 0
  const flags = []
  let start
  for (const [i, x] of f.entries()) {
    const flag = (code, value) => flags.push({ i, code, value, error: failures.has(code) })
    const diff = Math.abs(initial - massKeys.reduce((n, k) => n + (x[k] ?? 0), 0))
    maxError = Math.max(maxError, diff)
    if (diff > eps) flag('balance', diff)
    if (massKeys.some((k) => x[k] < -eps) || x.peak < 0 || x.litres < 0) flag('negative')
    if (['moisture', 'ice', 'damage', 'loss'].some((k) => x[k] < -1e-6 || x[k] > 1 + 1e-6)) flag('range')
    const deposited = x.kg - (x.inFlight ?? 0)
    if ((deposited > eps && (!x.litres || !x.peak)) || (deposited <= 0 && x.litres > 1e-5)) flag('empty')
    if (repeat.includes(i)) flag('repeat')
    const settled = x.fraction == null || x.fraction === 1
    if (settled && x.top > h + 0.1) flag('high', x.top - h)
    if (x.bottom < -3) flag('sink', x.bottom)
    if (x.overlap > 0) flag(settled ? 'overlap' : 'collision', x.overlap)
    if (x.peak > h + 0.1) flag('spire', x.peak)
    if (x.step > Math.SQRT2 * x.pitch) flag('spike', x.step)
    if (x.stepPeak > 5) flag('abrupt', x.stepPeak)
    if (x.peakStep > 5) flag('peakJump', x.peakStep)
    if (x.skinStep > 5) flag('localJump', x.skinStep)
    if (x.tail > restTravel) flag('unsettled', x.tail)
    if (x.restarted?.length) flag('restart', x.restarted.length)
    if (deposited < -eps || x.inFlight < -eps) flag('negative')
    const rho = (deposited * 1000) / x.litres
    if (deposited > 0.001 && config.material !== 'steel' && (rho < 100 || rho > 2500)) flag('density', rho)
    if (x.fraction === 0) start = x
    if (x.fraction > 0 && start?.index === x.index) {
      if (config.material === 'wall' && x.center > start.center + 1) flag('lift', x.center - start.center)
      if (x.childY > start.childY + 0.5) flag('rise', x.childY - start.childY)
      if (x.top > start.top + 5) flag('jump', x.top - start.top)
      if (Math.abs(x.peak - start.peak) > 5) flag('flash', x.peak - start.peak)
    }
    if (settled) {
      const a = f[previous]
      if (x.intact > a.intact + eps) flag('recovery', x.intact - a.intact)
      for (const k of ['water', 'wind', 'escaped', 'decayed'])
        if (x[k] < a[k] - eps) flag('reverse', a[k] - x[k])
      if (x.top > f[highest].top) highest = i
      if (x.peak > f[peak].peak) peak = i
      if (x.kg > f[maxMass].kg) maxMass = i
      if (x.years > a.years + 0.25) growth = Math.max(growth, (x.peak - a.peak) / (x.years - a.years))
      previous = i
    }
  }
  const end = f.at(-1),
    past = f.find((x) => x.years === 40000)
  if (end.peak >= 1) {
    flags.push({ i: f.length - 1, code: 'persistent', value: end.peak, error: false })
    if (past && Math.abs(past.peak - end.peak) < 0.1)
      flags.push({ i: f.length - 1, code: 'frozen', value: end.peak, error: false })
  }
  const settled = f.filter((x) => x.fraction == null || x.fraction === 1)
  function below(level) {
    const last = settled.findLastIndex((x) => x.peak >= level)
    return last < 0 ? null : (settled[last + 1]?.years ?? null)
  }
  const half = f[peak].peak / 2
  return {
    measurement: 5,
    maxTail: Math.max(...f.map((x) => x.tail ?? 0)),
    sampled: f.filter((x) => x.steps > 0).length,
    probes: f.reduce((sum, x) => sum + (x.steps ?? 0), 0),
    peakStep: Math.max(...f.map((x) => x.peakStep ?? 0)),
    skinStep: Math.max(...f.map((x) => x.skinStep ?? 0)),
    flashEvents: new Set(flags.filter((x) => x.code === 'flash').map((x) => f[x.i].index)).size,
    id,
    config,
    frames: f.length,
    events: f.filter((x) => x.fraction === 0).length,
    initial,
    h,
    peak: f[peak].peak,
    peakYear: f[peak].years,
    peakKg: f[maxMass].kg,
    peakKgYear: f[maxMass].years,
    growth,
    top: f[highest].top,
    topYear: f[highest].years,
    maxError,
    halfUp: half ? settled.find((x) => x.peak >= half).years : null,
    halfDown: half ? below(half) : null,
    below1: below(1),
    end,
    flags,
    errors: flags.filter((x) => x.error).length,
  }
}
