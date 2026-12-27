import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { diagnose, rules } from './diagnostics.mjs'
import { materials } from '../src/experiment.js'
const fmt = (x, n = 1) =>
  x == null ? '—' : Number(x.toFixed(n)).toLocaleString('ru-RU', { maximumFractionDigits: n })
const year = (x) => fmt(x, 2)
function label(c) {
  const mix = { lime: 'известь', cement: 'цемент', none: 'без покрытия' }
  const suffix =
    c.material === 'wall'
      ? ' · ' + mix[c.mortar] + ' / ' + mix[c.plaster]
      : c.material === 'plastered'
        ? ' · ' + mix[c.plaster]
        : ''
  return materials[c.material].short + suffix
}
function plot(f, key) {
  const peak = Math.max(1, ...f.map((x) => x[key]))
  const points = f
    .map((x) =>
      [3 + (198 * Math.log1p(x.years)) / Math.log(50001), 37 - (34 * x[key]) / peak]
        .map((v) => v.toFixed(2))
        .join(','),
    )
    .join(' ')
  return (
    '<svg viewBox="0 0 204 40" width="160" height="36"><polyline points="' +
    points +
    '" fill="none" stroke="#f7be5b" stroke-width="2"/></svg>'
  )
}
function page(title, body) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
 <style>
 *{box-sizing:border-box}body{margin:0 auto;max-width:1780px;padding:3vw;background:#101613;color:#f5f4ed;font:15px/1.5 system-ui;font-variant-numeric:tabular-nums}h1{font-size:clamp(23px,3vw,38px);line-height:1.15;margin:12px 0}p,summary{color:#c3d1c9;max-width:102ch}a,button{color:#ffd27b;text-decoration:none}a:hover{text-decoration:underline}details{margin:16px 0;background:#1a2420;padding:14px;border-radius:10px}summary,button{cursor:pointer}select,input,button{background:#1b2520;border:1px solid #49564d;border-radius:7px;padding:9px;color:inherit;font:inherit;max-width:100%}button{color:#ffd27b}code{overflow-wrap:anywhere;color:#8cdabe}nav{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:15px 0}.scroll{overflow:auto;max-height:74vh;border:1px solid #334239;border-radius:12px}table{border-collapse:separate;border-spacing:0;font-size:14px;min-width:100%}td,th{padding:9px 12px;border-bottom:1px solid #2c3831;text-align:right;white-space:nowrap}th{position:sticky;top:0;background:#27342d;z-index:2;color:#dfe9e3}td:first-child,th:first-child{text-align:left;position:sticky;left:0;background:#17211b}th:first-child{z-index:3;background:#27342d}tr:hover td,tr:target td{background:#2c4033}.warn{color:#ffc579}.err{color:#ff9790}.ok{color:#8edab9}small{color:#9cb7a6}svg{display:block}.txt{text-align:left;white-space:normal;min-width:170px}b{color:#f9cb73}@media(max-width:600px){td,th{padding:7px;font-size:12px}td:first-child{white-space:normal;min-width:100px;max-width:135px}}
 </style><main><small>ЭНТРОПИЯ　/　ПРОВЕРКА МОДЕЛИ</small><h1>${title}</h1>${body}</main></html>`
}
const table = (heads, rows) =>
  '<div class="scroll"><table><thead><tr>' +
  heads
    .split('|')
    .map((k) => '<th>' + k + '</th>')
    .join('') +
  '</tr></thead><tbody>' +
  rows +
  '</tbody></table></div>'
const cells = (a) => a.map((x) => '<td>' + x + '</td>').join('')
const badge = (d) =>
  d.errors
    ? '<span class="err">Ошибки · ' + d.errors + '</span>'
    : d.flags.length
      ? '<span class="warn">Отметки · ' + d.flags.length + '</span>'
      : '<span class="ok">Чисто</span>'
const help = `<details><summary>Как читать измерения и отметки</summary>
 <p>Замеры сделаны по расчётной геометрии в миллиметрах, без снега, растительности и декоративного рельефа. Верх учитывает тело образца или керамику стены. Штукатурка и раствор входят в массу и осыпь. Для одиночного образца используется сетка 5 мм, для стали учитывается глубина коррозии. Центр керамики стены взвешен по остаточному объёму каждой части. Подъём общего центра более чем на 1 мм за эпизод отмечен отдельно. В парах пересечений указаны номер кирпича и номер части через точку.</p>
 <p>Высота осыпи — максимальная толщина рыхлого слоя. Кривая показывает её изменение от 0 до 50 000 лет. Шкала времени логарифмическая, масштаб высоты свой для каждой строки. Пик и сроки оценены по измеренным датам и концам эпизодов. Спад ниже порога означает, что во всех последующих таких замерах слой остался ниже. Прочерк означает, что переход не наблюдался.</p>
 <p>Баланс в кг учитывает остаток, осыпь, грунт, вынос водой и ветром, разложение, коррозионную плёнку и прочий выход за границу. Для стали считаем исходное железо. Ошибкой считается расхождение больше 1 мг или одной миллионной начальной массы, в зависимости от того, что больше. Также проверяются отрицательные значения, возврат потерянного материала, повторяемость и диапазоны долей.</p>
 <p>Отметки для просмотра включают подъём центра отделившейся части более чем на 0,5 мм, превышение исходной высоты после остановки более чем на 0,1 мм, скачок верха или слоя от 5 мм, низ ниже −3 мм, попадание центров ячеек внутрь другого кирпича стены, слой выше образца или от 1 мм на последней дате. Поворот, уплотнение и продолжающаяся эрозия могут объяснить часть отметок. Это численные проверки модели. Для прогноза долговечности нужна калибровка по наблюдениям.</p></details>`
export function report(out, results, prior = null) {
  const totals = results.map(diagnose)
  const changes = prior ? comparison(prior, totals) : ''
  writeFileSync(join(out, 'summary.json'), JSON.stringify(totals))
  writeFileSync(join(out, 'index.html'), summary(totals, results[0].build, results, changes, prior))
  for (const [i, d] of totals.entries()) writeFileSync(join(out, d.id + '.html'), detail(d, results[i]))
  console.log(
    out,
    totals.reduce((n, x) => n + x.frames, 0),
    'frames',
  )
  if (totals.some((d) => d.errors)) process.exitCode = 1
}
export function comparison(prior, current) {
  const samples = current.map((d) => {
    const old = prior.find((a) => a.id === d.id)
    if (!old || JSON.stringify(old.config) !== JSON.stringify(d.config))
      throw Error('Different experiment: ' + d.id)
    return old
  })
  const byKey = (list, k) => list.filter((d) => d.flags.some((x) => x.code === k))
  const count = (list, k) => list.reduce((sum, d) => sum + d.flags.filter((f) => f.code === k).length, 0)
  const worst = (list, k) =>
    list.reduce(
      (best, d) =>
        d.flags.reduce(
          (b, x) =>
            x.code === k && (!b || Math.abs(x.value ?? 0) > Math.abs(b.x.value ?? 0)) ? { x, d } : b,
          best,
        ),
      null,
    )
  const rows = Object.keys(rules)
    .map((k) => {
      const a = byKey(samples, k),
        b = byKey(current, k)
      if (!a.length && !b.length) return ''
      const old = worst(a, k),
        now = worst(b, k)
      const fresh = b.filter((d) => !a.some((x) => x.id === d.id))
      const comparable = samples.every(
        (x) =>
          (x.measurement ?? 1) >=
          (k === 'unsettled'
            ? 5
            : ['peakJump', 'localJump'].includes(k)
              ? 4
              : ['abrupt', 'restart'].includes(k)
                ? 3
                : k === 'lift'
                  ? 2
                  : 1),
      )
      const value = (x) => (x?.x.value == null ? '—' : fmt(Math.abs(x.x.value), 3))
      const link = now ? '<a href="' + now.d.id + '.html#f' + now.x.i + '">' + rules[k] + '</a>' : rules[k]
      return (
        '<tr>' +
        cells([
          link,
          comparable ? a.length : '—',
          b.length,
          comparable ? count(a, k) : '—',
          count(b, k),
          comparable ? value(old) : '—',
          value(now),
          comparable
            ? fresh
                .map(
                  (d) =>
                    '<a href="' +
                    d.id +
                    '.html#f' +
                    d.flags.find((f) => f.code === k).i +
                    '">' +
                    d.id +
                    '</a>',
                )
                .join('<br>') || '—'
            : 'Новая проверка',
        ]) +
        '</tr>'
      )
    })
    .join('')
  return (
    '<details><summary>Сравнение с предыдущей сборкой · ' +
    samples.length +
    ' сценариев</summary><p>Кадров в прошлой выборке ' +
    fmt(samples.reduce((s, d) => s + d.frames, 0)) +
    ', в новой ' +
    fmt(current.reduce((s, d) => s + d.frames, 0)) +
    '. Порядок и число обвалов могут меняться. Максимум приводится по модулю в миллиметрах, для пересечений в ячейках, для баланса в кг. Ссылки ведут к кадрам текущего прогона.</p>' +
    table('Проверка|Было сценариев|Стало|Было отметок|Стало|Макс. до|Макс. после|Новые случаи', rows) +
    '</details>'
  )
}
function bedSummary(list, prior, results) {
  if (!list.some((d) => d.sampled)) return ''
  const old = list.map((d) => prior?.find((a) => a.id === d.id))
  const count = (l, k) => l.reduce((n, x) => n + x.flags.filter((f) => f.code === k).length, 0)
  const max = (l, k) => fmt(Math.max(...l.map((d) => d[k])), 2)
  const values = (l) => [
    fmt(l.reduce((n, d) => n + d.sampled, 0)),
    fmt(l.reduce((n, d) => n + d.probes, 0)),
    max(l, 'skinStep'),
    count(l, 'localJump'),
    max(l, 'peakStep'),
    count(l, 'peakJump'),
    l.reduce((n, d) => n + d.flashEvents, 0),
  ]
  const rows =
    (old.every((d) => d?.measurement >= 4) ? '<tr>' + cells(['Прошлая', ...values(old)]) + '</tr>' : '') +
    '<tr>' +
    cells(['Текущая', ...values(list)]) +
    '</tr>'
  const episodes = results.flatMap((d) =>
    d.frames.map((f, i) => ({ ...f, id: d.id, i, c: d.config })).filter((f) => f.steps),
  )
  const worst = episodes
    .sort((a, b) => b.skinStep - a.skinStep)
    .slice(0, 8)
    .map(
      (x) =>
        '<tr>' +
        cells([
          '<a href="' + x.id + '.html#f' + x.i + '">' + label(x.c) + '</a>',
          x.c.name,
          fmt(x.years, 3),
          fmt(x.skinTime * 1000),
          fmt(x.skinStep, 3),
          fmt(x.peakStep, 3),
        ]) +
        '</tr>',
    )
    .join('')
  return (
    '<h3>Осыпь · шаг 1/60 секунды</h3>' +
    table(
      'Сборка|Эпизоды|Шаги|В точке, мм|Эпизоды > 5 мм|По пику, мм|Эпизоды > 5 мм|За весь эпизод > 5 мм',
      rows,
    ) +
    '<p>В каждой точке сетки сравниваем высоту поверхности с предыдущим шагом. Отдельно следим за максимальной толщиной слоя. Последняя колонка учитывает полное изменение толщины с начала обвала.</p>' +
    '<details><summary>Где поверхность менялась быстрее всего</summary>' +
    table('Состав|Регион|Год|Момент, мс|В точке, мм|По пику, мм', worst) +
    '</details>'
  )
}
function motionSummary(list, prior, results) {
  if (!list.some((d) => d.sampled)) return ''
  function row(name, set) {
    const count = (k) => set.reduce((s, d) => s + d.flags.filter((x) => x.code === k).length, 0)
    return (
      '<tr>' +
      cells([
        name,
        fmt(set.reduce((s, d) => s + d.sampled, 0)),
        count('unsettled'),
        fmt(Math.max(...set.map((d) => d.maxTail)), 2),
        count('collision'),
        count('overlap'),
        count('lift'),
      ]) +
      '</tr>'
    )
  }
  const old = list.map((d) => prior?.find((a) => a.id === d.id))
  const rows = (old.every((d) => d?.measurement >= 5) ? row('Прошлая', old) : '') + row('Текущая', list)
  const highest = results
    .map((d) => {
      let best
      for (const [i, x] of d.frames.entries()) {
        if (x.fraction !== 1 || x.top <= d.frames[0].top + 0.1 || !x.topId) continue
        if (!best || x.top > best.x.top) best = { x, i, d }
      }
      return best
    })
    .filter(Boolean)
    .sort((a, b) => b.x.top - a.x.top)
    .map(
      ({ x, i, d }) =>
        '<tr>' +
        cells([
          '<a href="' + d.id + '.html#f' + i + '">' + d.config.name + ' · ' + label(d.config) + '</a>',
          fmt(x.years, 2),
          x.topId,
          fmt(x.top, 2),
          fmt(x.centerShift, 2),
          fmt(x.tilt, 2),
          x.topBearing,
          fmt(x.reactionN, 2),
          fmt(x.supportMargin, 2),
          fmt(x.measuredAt, 3),
        ]) +
        '</tr>',
    )
    .join('')
  return (
    '<h3>Как останавливается кладка</h3>' +
    table(
      'Сборка|Эпизоды|Край прошёл > 3 мм|Максимум, мм|Пересечения в движении|В покое|Подъём центра стены',
      rows,
    ) +
    '<p>Измеряем смещение самой подвижной точки обломка за последние 67 мс механического расчёта. Отдельно проверяем высоту верхней грани и центра кирпича. При повороте они могут двигаться в разные стороны.</p>' +
    (highest
      ? '<details><summary>Какие кирпичи выступили над исходной кладкой</summary>' +
        '<p>Для каждого опыта показан самый высокий конечный кадр обвала. Сдвиг центра относится к тому же фрагменту с начала эпизода. Минус означает движение вниз. Наклон измерен от горизонтали. Доли и сумма вертикальных составляющих нормальных реакций относятся к последнему замеру. Положительное расстояние до края означает, что центр был внутри контура контактов. Прочерк означает отсутствие измерения.</p>' +
        table(
          'Регион · состав|Год|Кирпич|Верх, мм|Сдвиг центра, мм|Наклон, °|Опоры|Сумма, Н|До края, мм|Год замера',
          highest,
        ) +
        '</details>'
      : '')
  )
}
function summary(list, build, results, changes, prior) {
  // Select a single representative of each failure mode so that one
  // long-lived outlier does not bury an unrelated short event.
  const issues = Object.keys(rules)
    .map((k) => {
      const cases = list.filter((d) => d.flags.some((x) => x.code === k))
      if (!cases.length) return ''
      let best
      for (const d of cases)
        for (const x of d.flags) {
          if (x.code !== k) continue
          if (!best || Math.abs(x.value ?? 0) > Math.abs(best.x.value ?? 0)) best = { d, x }
        }
      const { d, x } = best
      const unit = ['overlap', 'collision'].includes(k)
        ? ' яч.'
        : ['balance', 'negative', 'recovery', 'reverse'].includes(k)
          ? ' кг'
          : k === 'density'
            ? ' кг/м³'
            : ' мм'
      const y = results[list.indexOf(d)].frames[x.i]
      return (
        '<tr>' +
        cells([
          '<a href="' + d.id + '.html#f' + x.i + '">' + rules[k] + '</a>',
          cases.length,
          label(d.config),
          d.config.name,
          x.value == null ? '—' : fmt(x.value, 3) + unit,
          fmt(y.years, 4),
          y.fraction == null ? '—' : fmt(100 * y.fraction) + ' %',
        ]) +
        '</tr>'
      )
    })
    .join('')
  const sum = (k) => list.reduce((n, x) => n + x[k], 0)
  const options = (k) =>
    [...new Set(list.map((x) => x.config[k]))]
      .map((x) => '<option value="' + x + '">' + (materials[x]?.short ?? x) + '</option>')
      .join('')
  const rows = list
    .map((d, i) => {
      const c = d.config
      return (
        `<tr data-m="${c.material}" data-c="${c.name}" data-rule="${[...new Set(d.flags.map((x) => x.code))].join(' ')}" data-s="${d.errors ? 2 : d.flags.length ? 1 : 0}">` +
        cells([
          '<a href="' + d.id + '.html">' + label(c) + '</a>',
          c.name,
          badge(d),
          plot(results[i].frames, 'peak'),
          fmt(d.peak),
          year(d.peakYear),
          year(d.halfUp),
          year(d.halfDown),
          year(d.below1),
          fmt(d.end.peak, 2),
          fmt(d.peakKg, 3),
          fmt(d.end.kg, 3),
          fmt(d.initial, 3),
          fmt(d.end.intact, 3),
          fmt(d.h),
          fmt(d.top),
          d.frames,
        ]) +
        '</tr>'
      )
    })
    .join('')
  return page(
    'Старение материалов · № ' + list[0].config.seed,
    `
 <p>Сценарии <b>${list.length}</b>　 Кадры <b>${fmt(sum('frames'))}</b>　 Эпизоды <b>${fmt(sum('events'))}</b>　 Ошибки расчёта <b>${sum('errors')}</b>　 Сценарии с отметками <b>${list.filter((d) => d.flags.length).length}</b></p>
 ${motionSummary(list, prior, results)}
 ${bedSummary(list, prior, results)}
 ${help}
 ${changes}
 ${issues ? '<details><summary>Самые заметные отклонения · перейти к кадрам</summary>' + table('Причина|Сценарии|Материал|Регион|Отклонение|Год|Повтор', issues) + '</details>' : ''}
 <nav><select aria-label="Материал" id="m"><option value="">Все материалы</option>${options('material')}</select>
 <select aria-label="Климат" id="c"><option value="">Все регионы</option>${options('name')}</select>
 <select aria-label="Проверки" id="s"><option value="">Все проверки</option><option value="1">С отметками</option><option value="2">Ошибки</option></select>
 <select aria-label="Причина" id="rule"><option value="">Все причины</option>${Object.keys(rules)
   .map((k) => {
     const n = list.filter((d) => d.flags.some((f) => f.code === k)).length
     return n ? '<option value="' + k + '">' + rules[k] + ' (' + n + ')</option>' : ''
   })
   .join('')}</select><span id="count"></span></nav>
 ${table('Материал|Регион|Проверки|Высота осыпи|Пик, мм|Год пика|Рост до ½|Спад ниже ½|Ниже 1 мм|Конец, мм|Макс. кг осыпи|Осталось кг осыпи|Исходно, кг|Тело в конце, кг|Верх в начале|Макс. в покое|Кадры', rows)}
 <p><small>SHA-256 сборки　${build}</small></p><script>
 const filters=[...document.querySelectorAll('select')]
 function filter(){let n=0;for(const row of document.querySelectorAll('tr[data-m]')){
 row.hidden=filters.some(x=>x.value&&(x.id==='s'?+row.dataset.s<+x.value:x.id==='rule'?!row.dataset.rule.split(' ').includes(x.value):row.dataset[x.id]!==x.value));if(!row.hidden)n++
 }document.querySelector('#count').textContent='Показано '+n}
 filters.forEach(x=>x.onchange=filter);filter()
 </script>`,
  )
}
function detail(d, { frames, config }) {
  const options = [...new Set(d.flags.map((x) => x.code))]
    .map((k) => '<option value="' + k + '">' + rules[k] + '</option>')
    .join('')
  const marks = frames.map(() => [])
  for (const x of d.flags) marks[x.i].push(x)
  const rows = frames
    .map((x, i) => {
      const mark = marks[i]
        .map(
          (a) =>
            '<span class="' +
            (a.error ? 'err' : 'warn') +
            '">' +
            rules[a.code] +
            (a.code === 'unsettled' ? ' · ' + x.tailId : '') +
            (a.value == null ? '' : ' (' + fmt(a.value, 4) + ')') +
            (a.code === 'spike' && x.surfaceStep != null
              ? '<br>Выступ поверхности ' + fmt(x.surfaceStep, 2) + ' мм'
              : '') +
            '</span>' +
            (x.pairs && ['collision', 'overlap'].includes(a.code)
              ? '<br><small>' +
                Object.entries(x.pairs)
                  .map(([pair, n]) => pair + ' · ' + n)
                  .join('<br>') +
                '</small>'
              : ''),
        )
        .join('<br>')
      const title = x.index == null ? 'Дата' : x.name + ' · ' + fmt(100 * x.fraction) + ' %'
      return (
        `<tr id="f${i}" data-code="${marks[i].map((a) => a.code).join(' ')}" data-date="${x.index == null}"><td><a href="#f${i}">#${i}</a>　${fmt(x.years, 6)}</td><td class="txt">${title}</td><td class="txt">${mark || '—'}</td>` +
        cells([
          '<button data-i="' + i + '">Сохранить</button>',
          ...(config.material === 'wall'
            ? [
                x.topId ?? '—',
                fmt(x.centerShift, 2),
                fmt(x.tilt, 2),
                x.topBearing ?? '—',
                fmt(x.reactionN, 2),
                fmt(x.supportMargin, 2),
                fmt(x.measuredAt, 3),
                x.tailId ? x.tailId + ' · ' + fmt(x.tail, 2) : '—',
              ]
            : []),
          fmt(x.peak, 2),
          fmt(x.kg - (x.inFlight ?? 0), 4),
          fmt(x.inFlight, 4),
          x.skinStep == null ? '—' : fmt(x.skinStep, 3) + ' · ' + fmt(1000 * x.skinTime) + ' мс',
          fmt(x.peakStep, 3),
          fmt(x.stepPeak, 3),
          x.early == null ? '—' : x.early.join(', ') || '0',
          fmt(x.litres, 4),
          fmt(x.top, 2),
          fmt(x.bottom, 2),
          fmt(x.center, 2),
          fmt(x.childY, 2),
          x.bodies,
          ...['intact', 'buried', 'wind', 'water', 'escaped', 'decayed', 'film'].map((k) =>
            fmt(x[k] ?? 0, 4),
          ),
          fmt(x.loss * 100),
          fmt(x.temp),
          fmt(x.moisture * 100),
          fmt(x.ice * 100),
          fmt(x.stress, 3),
          fmt(x.damage * 100),
          x.impacts ?? '—',
          x.splits ?? '—',
        ]) +
        '</tr>'
      )
    })
    .join('')
  return page(
    label(config) + ' · ' + config.name,
    `<a href="index.html">← Все сценарии</a>
 <p>№ ${config.seed}　 ${d.frames} кадров　 ${d.events} эпизодов　 ${badge(d)}　 <a href="${d.id}.json">Исходные измерения JSON</a></p>
 <p>Масса в начале <b>${fmt(d.initial, 3)} кг</b>. Наибольшая толщина слоя <b>${fmt(d.peak, 2)} мм</b> на отметке ${year(d.peakYear)} лет. Пик массы осыпи <b>${fmt(d.peakKg, 3)} кг</b> на отметке ${year(d.peakKgYear)} лет. Наибольшее расхождение баланса ${d.maxError.toExponential(2)} кг.</p>
 ${help}<details><summary>Как воспроизвести</summary><p>«Сохранить» создаёт JSON опыта для открытия в «Энтропии» на указанной дате. Для промежуточного кадра выберите событие на шкале и переместите ползунок повтора на указанный процент. Точная доля эпизода и его индекс есть в исходных измерениях. Для повторного расчёта всех кадров сценария из папки проекта выполните</p><code>npm run audit -- --seed ${config.seed} --case ${d.id}</code></details>
 <nav><select aria-label="Кадры" id="show"><option value="">Все кадры</option><option value="dates">Только даты</option><option value="marks">Все отметки</option>${options}</select><span id="n"></span></nav>
 ${table('Кадр · год|Событие|Отметка|Опыт|' + (config.material === 'wall' ? 'Верхний кирпич|Сдвиг центра, мм|Наклон, °|Опоры|Сумма, Н|До края, мм|Год замера|Конец · деталь и мм|' : '') + 'Слой, мм|Осыпь, кг|В падении, кг|В точке, мм · время|Шаг пика, мм|Первые 100 мс, мм|Движение за 100 мс|Объём, л|Верх, мм|Низ, мм|Центр, мм|Центр части, мм|Тел|Остаток, кг|Грунт, кг|Ветер, кг|Вода, кг|За край, кг|Распад, кг|Плёнка, кг|Потери, %|°C|Влага, %|Лёд, %|МПа|Урон, %|Удары|Расколы', rows)}
 <script>
 const config=${JSON.stringify(config)},ages=${JSON.stringify(frames.map((x) => Math.min(50000, x.years + (x.duration ?? 0) * (x.fraction ?? 0))))}
 document.addEventListener('click',e=>{
 if(!e.target.matches('button[data-i]'))return
 const i=e.target.dataset.i,a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,years:ages[i],runs:[[{start:0,config}]]})],{type:'application/json'}))
 a.download='${d.id}-${config.seed}-'+i+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 })
 const s=document.querySelector('#show')
 s.onchange=()=>{let n=0;for(const row of document.querySelectorAll('tbody tr')){
 row.hidden=s.value==='dates'?row.dataset.date!=='true':s.value==='marks'?!row.dataset.code:s.value?!row.dataset.code.split(' ').includes(s.value):false
 if(!row.hidden)n++
 }document.querySelector('#n').textContent='Показано '+n};s.onchange()
 if(location.hash)document.getElementById(location.hash.slice(1))?.scrollIntoView({block:'center'})
 </script>`,
  )
}
