import { num, quantity, modes, isMasonry, materials } from './experiment.js'
import { masonryEvents } from './masonryModel.js'
import { visibleBreaks } from './fractureEvents.js'
import { gravityOf } from './gravityFrame.js'

const wall = (run) => run.material === 'wall'
const lime = (id) => id === 'lime'
const binder = (id) => (lime(id) ? 'Известковый' : 'Цементный')
const finish = (id) => (id === 'none' ? 'Без покрытия' : lime(id) ? 'Известковая' : 'Цементная')
export const masonryTitle = (run) => (wall(run) ? 'Кладка и швы' : 'Отслоение штукатурки')
export const masonryIcon = (run) => (wall(run) ? 'wall' : 'plaster')
export function specimenName(run, others = []) {
  if (!isMasonry(run.material)) return materials[run.material].short
  const { mortar, plaster } = run.assembly
  if (!wall(run)) return finish(plaster) + ' штукатурка'
  const walls = others.filter(wall)
  const otherCoat = walls.some((r) => r.assembly.plaster !== plaster)
  const otherMix = walls.some((r) => r.assembly.mortar !== mortar)
  const mixName = binder(mortar) + ' раствор'
  const coatName = plaster === 'none' ? 'Без штукатурки' : finish(plaster) + ' штукатурка'
  if (otherCoat && !otherMix) return coatName
  if (otherMix && !otherCoat) return mixName
  if (walls.length === 1) return mixName
  return mixName + (plaster === 'none' ? '' : ' · ' + coatName.toLowerCase())
}
export function assemblyLabel(run) {
  const { mortar, plaster } = run.assembly
  return wall(run) ? binder(mortar) + ' раствор' : finish(plaster) + ' штукатурка'
}
function massRows(s, entry) {
  const b = s.rubble
  if (!b) return ''
  const kg = (x) => (x > 0 && x < 0.005 ? '&lt; 0,01 кг' : num(x, 2) + ' кг')
  return (
    '<h3 class="balance">Осыпь</h3>' +
    entry('Рыхлый объём', num(b.litres, 1) + ' л') +
    entry('Макс. толщина слоя', num(b.peak / 10, 1) + ' см') +
    '<h3 class="balance">Баланс сухой массы</h3>' +
    entry(b.single ? 'Кирпич с покрытием' : 'Исходная стена', kg(b.initial)) +
    entry(b.single ? 'Образец и пластины' : 'Кладка и обломки', kg(b.intact)) +
    entry('В осыпи', kg(b.kg - (b.inFlight ?? 0))) +
    (b.inFlight > 0.000001 ? entry('В падении', kg(b.inFlight)) : '') +
    entry('В грунте', kg(b.buried)) +
    entry('Унесло ветром', kg(b.wind)) +
    entry('Смыло водой', kg(b.water)) +
    entry('Другой вынос с участка', kg(b.escaped)) +
    '<p>Участок ' +
    (b.single ? '49,2 × 31,2 см' : '1,35 × 0,86 м') +
    '. Толщина указана для рыхлого слоя без примеси в грунте. Вынесенные частицы могут оставаться поблизости за пределами участка.</p>'
  )
}
export function assemblyDetails(run, s, entry) {
  const { mortar, plaster } = run.assembly
  const pct = (n) => num(n * 100, 1) + ' %'
  return (
    (wall(run)
      ? entry('Раствор', binder(mortar)) +
        entry('Потеря раствора', pct(s.mortarLoss)) +
        entry('Потеряли опору', s.fallen + ' из ' + s.brickCount) +
        entry('Потеря керамики', pct(s.brickLoss)) +
        entry('Выбиты ударом', s.secondary ?? 0) +
        entry('Расколы при ударах', s.splits ?? 0) +
        entry('Расколы от выветривания', s.spalls ?? 0)
      : entry('Потеря керамики', pct(s.brickLoss))) +
    (plaster !== 'none'
      ? entry('Штукатурка', finish(plaster)) +
        entry('Отслоилось', pct(s.plasterLoss)) +
        entry('Остаток сцепления', pct(s.adhesion))
      : '') +
    entry(wall(run) ? 'Убыль объёма кладки' : 'Потеря всего объёма', pct(s.loss)) +
    massRows(s, entry)
  )
}
export function comparisonVariant(run) {
  const { mortar, plaster } = run.assembly
  const other = (id) => (lime(id) ? 'cement' : 'lime')
  if (wall(run)) return { mortar: other(mortar), plaster }
  return { plaster: other(plaster) }
}
export function assemblyHint(run) {
  if (wall(run))
    return 'Вес кладки передаётся через уцелевшие участки швов. После срыва кирпич может удержаться на соседях, выбить их или расколоться при ударе. Падение и раскол сами по себе не уменьшают объём керамики.'
  return 'Отслоение показывает долю исходной площади. Пластина может утратить сцепление и упасть, сохранив часть своего объёма.'
}
const cache = new WeakMap()
export function moments(run) {
  if (!isMasonry(run.material)) return visibleBreaks(run)
  const table = gravityOf(run)
  if (table) return table.events.filter((e) => e.duration)
  if (!cache.has(run.history))
    cache.set(
      run.history,
      masonryEvents(run).filter((e) => e.duration),
    )
  return cache.get(run.history)
}
export function elementsAt(m, probe, entry) {
  const patch = probe.patch !== undefined
  const data = patch ? m.coats[probe.face ?? 'front'] : m.elements[probe.index]
  if (!data) return null
  const field = data.erosion,
    cell = probe.cell
  const local = !patch && field && cell != null
  const read = (k) => {
    if (patch) return data[k]?.[probe.patch]
    if (local) {
      if (k === 'loss') return 1 - field.solid[cell]
      if (k === 'damage') return field.damage[cell]
      if (k === 'water') return field.water[cell]
      if (k === 'ice') return field.water[cell] * (data.water > 0 ? Math.min(1, data.ice / data.water) : 0)
    }
    return data[k]
  }
  if (read('loss') >= 1) return null
  const title = patch
    ? 'Штукатурка'
    : data.kind === 'brick'
      ? 'Кирпич'
      : data.vertical
        ? 'Вертикальный шов'
        : 'Постельный шов'
  const subtitle = patch
    ? 'Участок ' + (probe.patch + 1)
    : 'Ряд ' + (data.row + 1) + ' · элемент ' + (probe.index + 1) + (local ? ' · ячейка ' + (cell + 1) : '')
  let rows = ['temp', 'water', 'ice', 'stress', 'damage', 'porosity']
    .map((k) => (Number.isFinite(read(k)) ? entry(modes[k], quantity(k, read(k))) : ''))
    .join('')
  if (Number.isFinite(read('adhesion')) && (patch || data.kind === 'mortar'))
    rows += entry('Сцепление', quantity('adhesion', read('adhesion')))
  if (Number.isFinite(read('loss')))
    rows += entry(local ? 'Потеря в ячейке' : 'Потеря объёма', quantity('loss', read('loss')))
  if (local) rows += entry('Потеря в кирпиче', quantity('loss', data.loss))
  if (!patch && data.cover > 0) rows += entry('Покрытие осыпью (оценка)', num(100 * data.cover, 0) + ' %')
  return { title, subtitle, rows }
}
export function dimensions(frame) {
  const m = frame?.masonry
  if (!m) return { x: 250, y: 65, z: 120 }
  const t = m.coat?.thickness ?? 0,
    single = frame.material === 'plastered'
  return {
    x: m.width + (single ? 2 * t : 0),
    y: m.height + (single ? t : 0),
    z: m.depth + (single ? 2 * t : t),
  }
}
