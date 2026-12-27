import { num, quantity } from './experiment.js'

function weight(kg) {
  return kg === 0
    ? '0 г'
    : kg < 0.00005
      ? '&lt; 0,1 г'
      : kg < 1
        ? num(1000 * kg, 1) + ' г'
        : num(kg, 3) + ' кг'
}

export function decayRows(data, entry, cell = null) {
  const read = (k) => (cell == null ? data[k] : data[k]?.[cell])
  if (!Number.isFinite(read('colonization'))) return ''
  const gone = read('loss') === 1
  return (
    entry('Поражение гнилью', gone ? '—' : quantity('loss', read('colonization'))) +
    entry('Прочность связей', gone ? '—' : quantity('loss', read('strength')))
  )
}

export function depositRows(f, entry) {
  const b = f.stats.rubble
  if (!b) return ''
  const wood = f.material === 'birch',
    steel = f.material === 'steel'
  const mass = (name, value) => entry(name, weight(value))
  return (
    '<h3 class="balance">' +
    (steel ? 'Баланс массы металла' : 'Баланс сухой массы') +
    '</h3>' +
    mass('В начале опыта', b.initial) +
    mass(steel ? 'Стальной остаток' : 'Образец и обломки', b.intact) +
    (steel ? mass('В защитном слое оксидов', b.film) : '') +
    mass(steel ? 'В хлопьях и налёте' : wood ? 'Щепа, волокна и труха' : 'В рыхлой осыпи', b.kg) +
    mass(wood ? 'В перегное' : 'В грунте', b.buried) +
    (wood ? mass('Минерализовалось', b.decayed) : '') +
    mass('Унесло ветром', b.wind) +
    mass('Смыло водой', b.water) +
    '<h3 class="balance">' +
    (steel ? 'Отложения на земле' : 'Рыхлый слой') +
    '</h3>' +
    entry('Объём', b.litres >= 1 ? num(b.litres, 2) + ' л' : num(1000 * b.litres, 1) + ' см³') +
    entry('Макс. толщина', num(b.peak, 1) + ' мм') +
    '<p>Высота рыхлого слоя указана без примеси в грунте. ' +
    (wood
      ? 'Поражение и прочность оценены по тёплым влажным периодам. В строке «Минерализовалось» учтена исходная сухая древесина. Масса выделившегося CO₂ отдельно не рассчитывается.'
      : steel
        ? 'В балансе учитывается только исходный металл. Объём зависит от состава и рыхлости оксидов.'
        : 'Объём осыпи зависит от размера зёрен, пустот между ними и уплотнения осадками.') +
    '</p>'
  )
}
