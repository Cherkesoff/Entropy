import { num } from './experiment.js'

const labels = {
  water: 'Водная плёнка',
  ice: 'Лёд на поверхности',
  stress: 'Напряжение',
  damage: 'Ржавчина',
  porosity: 'Потеря металла',
}
export function fieldLabel(material, k, fallback) {
  if (material === 'steel') return labels[k] ?? fallback
  if (material === 'birch' && k === 'water') return 'Влажность'
  return fallback
}

export function lossLabel(material, fraction) {
  if (material !== 'steel') return num(fraction * 100, 1) + ' %'
  if (fraction > 0 && fraction < 0.0001) return '<0,01 %'
  if (fraction < 1 && fraction > 0.9999) return '>99,99 %'
  return (
    num(fraction * 100, fraction === 0 || fraction === 1 ? 0 : fraction < 0.01 || fraction > 0.99 ? 2 : 1) +
    ' %'
  )
}
const percent = (n) => lossLabel('steel', n)
const depth = (mm) =>
  mm > 0 && mm < 1 ? (mm < 0.001 ? '<1' : num(mm * 1000)) + ' мкм' : num(mm, mm ? 2 : 0) + ' мм'

// Nominal initial dimensions and density. Exclude oxygen and water in the
// products of corrosion when following the original metal inventory.
const initialMass = 0.25 * 0.12 * 0.065 * 7850
export function corrosionSummary(s, entry) {
  return (
    entry('Покрыто ржавчиной', s.loss === 1 ? '—' : percent(s.rust)) +
    entry('Средняя глубина', depth(s.penetration)) +
    entry('Наибольшая глубина', depth(s.maxPit)) +
    entry('Потеря металла', percent(s.loss)) +
    entry('Осталось стали', num(initialMass * (1 - s.loss), 2) + ' кг')
  )
}

export function steelReadings(f, entry) {
  const s = f.stats,
    b = f.sediment.totals
  const bins = [
    ['Металл', 1 - s.loss],
    ['Ржавчина на поверхности', b.adherent],
    ['Чешуйки оксидов', b.chips],
    ['Частицы ржавчины', b.grit],
    ['Ржавый след', b.fines],
    ['В грунте и за участком', b.removed],
  ]
  return (
    '<h3 class="balance">Коррозия</h3>' +
    corrosionSummary(s, entry) +
    '<h3 class="balance">Баланс исходного металла</h3><div class="steel-balance" aria-hidden="true">' +
    bins.map(([, v]) => '<i style="width:' + 100 * v + '%"></i>').join('') +
    '</div>' +
    bins.map(([n, v]) => entry(n, percent(v))).join('') +
    '<p>Исходная масса ' +
    num(initialMass, 2) +
    ' кг при плотности 7 850 кг/м³. Доли учитывают только исходный металл. Масса кислорода и воды в продуктах коррозии сюда не входит.</p>'
  )
}
