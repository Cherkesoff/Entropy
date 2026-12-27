import { videoDialog } from './film.js'
import { createStage } from './stage.js'
import { calculateGravity } from './gravityClient.js'
import { installGravity, gravityOf } from './gravityFrame.js'
import { createMeshClient } from './meshClient.js'
import { icon } from './icons.js'
import { scales, scalesFor } from './brick.js'
import { materialChoices, materialPicker, bindMaterialPicker } from './materialPicker.js'
import { birchExposure } from './birchExposure.js'
import { fieldLabel, lossLabel, corrosionSummary, steelReadings } from './steelUI.js'
import { presets, startingWeather, validSeed } from './model.js'
import { findEvents, materialEvents } from './events.js'
import {
  moments as fractureEvents,
  assemblyDetails,
  comparisonVariant,
  assemblyLabel,
  specimenName,
  assemblyHint,
  elementsAt,
  masonryTitle,
  masonryIcon,
  dimensions,
} from './masonryUI.js'
import { fractureState, warmFracture, updateDeposits } from './fractureMotion.js'
import { createBed } from './depositBed.js'
import { depositRows, decayRows } from './depositUI.js'
import { toggleSound, updateSound } from './ambient.js'
import { playbackClock } from './playback.js'
import {installLanguages,display} from './i18n.js'
import {
  Experiment,
  materials,
  isMaterial,
  isMasonry,
  MAX_YEARS,
  DAY,
  HOUR,
  area,
  clamp,
  num,
  quantity,
  stamp,
  asYears,
  params,
  axes,
  modes,
  rates,
  limits,
  grounds,
  readExperiment,
} from './experiment.js'

const $ = (id) => document.getElementById(id)
const on = (id, fn) => ($(id).onclick = fn)
const show = (id, html) => {
  const a = $(id)
  a.hidden = false
  a.innerHTML = html
  return a
}
const hide = (id) => ($(id).hidden = true)
const setText = (id, text) => {
  if ($(id).textContent !== display(text)) $(id).textContent = text
}
const active = (id, state) => $(id).classList.toggle('on', state)
const fill = (a) => a.style.setProperty('--fill', (100 * (a.value - a.min)) / (a.max - a.min) + '%')
const entry = (name, val) => '<div class="entry"><span>' + name + '</span><b>' + val + '</b></div>'
const letters = 'АБВГ'
const timeLabel = (t) => {
  const d = stamp(t)
  return d.age + ' · ' + d.day + ' ' + d.time
}
const nameOf = (c) => {
  const p = presets.find((i) => i.id === c.id)
  return p.name + (Object.keys(params).some((k) => p[k] !== c[k]) || c.ground !== p.ground ? ' *' : '')
}
const randomSeed = () => 1 + Math.floor(Math.random() * 999999)
const query = new URLSearchParams(location.search)
const newDialog = $('newExperience')
let clearing = null
const firstMaterial = isMaterial(query.get('material')) ? query.get('material') : 'brick'
const broadTime = (id) => isMasonry(id) || id === 'concrete'
const spanIndex = (length) => limits.findIndex(([span]) => span === length)
const presetSpan = spanIndex(Number(query.get('span')))
const presetRate = rates.findIndex(
  ([v]) => v === (query.get('speed') === 'quarter' ? 0.25 : Number(query.get('speed'))),
)
let fixedSpan = presetSpan >= 0
function chosenMix(id, mortar, plaster) {
  return {
    mortar: mortar === 'cement' ? 'cement' : 'lime',
    plaster: ['lime', 'cement'].includes(plaster) ? plaster : id === 'plastered' ? 'lime' : 'none',
  }
}
const requestedSeed = Number(query.get('seed'))
const startAge = Number(query.get('years'))
let stage,
  runs = [
    new Experiment({
      ...presets[0],
      material: firstMaterial,
      ...chosenMix(firstMaterial, query.get('mortar'), query.get('plaster')),
      seed: validSeed(requestedSeed) ? requestedSeed : randomSeed(),
    }),
  ],
  selected = 0,
  frames = [],
  years = 0,
  clock = null,
  sceneTime = null,
  direction = 0,
  rate = presetRate >= 0 ? presetRate : 4,
  scale = fixedSpan ? presetSpan : spanIndex(broadTime(firstMaterial) ? 500 : 50),
  origin = 0,
  dirty = true,
  lastSample = 0,
  lastPaint = null,
  lastAudio = 0,
  revision = 0
let filming = false
const mesher = createMeshClient()
const specimenBeds = new WeakMap()
for (const id of query.getAll('compare').slice(0, 3)) {
  if (validSeed(Number(id))) runs.push(runs[0].withSpecimen(firstMaterial, Number(id)))
  else if (isMaterial(id))
    runs.push(
      runs[0].withSpecimen(
        id,
        runs[0].seed,
        chosenMix(
          id,
          query.get('compareMortar') ?? query.get('mortar'),
          query.get('comparePlaster') ?? query.get('plaster'),
        ),
      ),
    )
}
let dragAnchor = 0
let view = { mode: 'natural', cut: 'none', depth: 0.5 },
  sound = false,
  drawer = '',
  pop = '',
  probe = null,
  notice
const current = () => runs[selected]
const mixed = () => runs.some((r) => r.material !== runs[0].material)
const right = () => origin + limits[scale][0]
let review = null,
  slowBreaks = true
function finishReview() {
  if (review?.duration && review.run === current() && review.fraction > 0) {
    // Keep the frame at the chosen point in the fall when closing the clip.
    move(review.years + review.duration * review.fraction)
  }
  stage?.endFocus()
  review = null
  $('motion').hidden = true
  dirty = true
}
function replayUI() {
  const bar = $('motion-slide')
  bar.value = Math.round(review.fraction * 600)
  fill(bar)
  setText(
    'motion-time',
    (review.duration ? Math.round(review.fraction * review.duration * 31536000000) : bar.value) + ' мс',
  )
  bar.setAttribute('aria-valuetext', $('motion-time').textContent)
  const counts = $('impact-counts')
  counts.hidden = review.kind !== 'brick' || !review.timeline
  if (!counts.hidden) {
    const time = review.fraction * review.duration * 31536000
    const tally = { hit: 0, split: 0, release: 0, spall: 0 }
    for (const [t, type] of review.timeline) if (t <= time + 0.00001) tally[type]++
    const text =
      'Удары <b>' +
      tally.hit +
      '</b></span><span>Выбито <b>' +
      tally.release +
      '</b></span><span>Расколы <b>' +
      (tally.split + tally.spall) +
      '</b>'
    const html = '<span>' + text + '</span>'
    if (counts.innerHTML !== display(html)) counts.innerHTML = html
  }
  const state = review.playing ? 'pause' : review.fraction === 1 ? 'restart' : 'play'
  if ($('motion-play').dataset.state !== state) {
    $('motion-play').dataset.state = state
    $('motion-play').innerHTML = icon(state)
  }
}
function replayMoment(event, auto = false, focus = false) {
  if (!auto) {
    jump(event.years)
    if (view.mode !== 'natural') selectView('natural')
    if (view.cut !== 'none') cut('none')
  } else move(event.years)
  const backward = auto && direction < 0
  review = {
    ...event,
    run: current(),
    auto,
    focus: focus || (!!event.duration && !auto),
    playing: true,
    fraction: backward ? 1 : 0,
    sign: backward ? -1 : 1,
    lead: auto ? 0.18 : 0.48,
  }
  setText('motion-label', event.name)
  $('motion').hidden = false
  replayUI()
  dirty = true
}
function corrosionPanel() {
  play(0)
  finishReview()
  const run = current(),
    s = run.sample(years).stats
  const events = materialEvents(run)
  panel(
    'corrosion',
    'Коррозия стали',
    '<h3>' +
      stamp(years).age +
      ' · ' +
      nameOf(run.at(years).config) +
      '</h3>' +
      corrosionSummary(s, entry) +
      '<p>Ржавчина может покрыть почти всю поверхность, пока сердцевина ещё цела. Глубина показывает, как далеко коррозия проникла от исходных граней.</p>' +
      '<button class="primary" id="rustMap">' +
      icon('corrosion') +
      'Показать карту ржавчины</button>' +
      '<div class="row"><button id="steelStats" class="secondary">' +
      icon('chart') +
      'Баланс металла</button></div>' +
      '<h3 class="balance">Этапы потери металла</h3><div class="stack">' +
      events
        .map(
          (e, i) =>
            '<button id="rust-' + i + '">' + e.name + '<small>' + timeLabel(e.years) + '</small></button>',
        )
        .join('') +
      '</div><p>' +
      (events.length
        ? 'Нажмите на этап, чтобы перейти к расчётной дате. Сроки для веков и тысячелетий условны.'
        : 'За 50 000 лет потери не достигли 0,1 % в этом сценарии.') +
      '</p>',
  )
  on('rustMap', () => {
    close()
    selectView('damage')
  })
  on('steelStats', statsPanel)
  events.forEach((e, i) => on('rust-' + i, () => jump(e.years)))
}
function compareMix() {
  const run = current()
  another(run.seed, true, run.material, comparisonVariant(run))
}
function compareFinish() {
  const run = current(),
    { mortar, plaster } = run.assembly
  another(run.seed, true, 'wall', { mortar, plaster: plaster === 'none' ? 'lime' : 'none' })
}
function masonryPanel(subset) {
  play(0)
  finishReview()
  const run = current(),
    wall = run.material === 'wall'
  const events = Array.isArray(subset)
    ? subset
    : [...materialEvents(run), ...fractureEvents(run)].sort((a, b) => a.years - b.years)
  const comparisons =
    runs.length < 4
      ? '<div class="row"><button id="compareMix" class="secondary add-material">' +
        icon('compare') +
        (wall ? 'Сравнить растворы' : 'Сравнить штукатурку') +
        '</button></div>' +
        (wall
          ? '<div class="row"><button class="secondary" id="compareFinish">' +
            (run.assembly.plaster === 'none'
              ? 'Добавить стену со штукатуркой'
              : 'Добавить стену без штукатурки') +
            '</button></div>'
          : '')
      : ''
  panel(
    'masonry',
    masonryTitle(run),
    '<h3>' +
      stamp(years).age +
      ' · ' +
      nameOf(run.at(years).config) +
      '</h3>' +
      (wall
        ? '<p>1 030 × 120 × 440 мм · 6 рядов · шов 10 мм</p>'
        : '<p>Кирпич 250 × 120 × 65 мм · слой 10 мм</p>') +
      assemblyDetails(run, run.sample(years).stats, entry) +
      comparisons +
      '<div class="row"><button id="mixEdit" class="secondary">' +
      icon('controls') +
      'Изменить состав</button></div>' +
      '<h3 class="balance">События опыта</h3>' +
      '<label class="autoplay">Замедлять падения до 25 лет/с<input type="checkbox" id="slow" ' +
      (slowBreaks ? 'checked' : '') +
      '></label>' +
      '<div class="stack masonry-links">' +
      (events.length
        ? events
            .map(
              (e, i) =>
                '<button id="masonry-event-' +
                i +
                '" class="' +
                (e.duration ? 'fall-event' : 'stage-event') +
                '">' +
                icon(e.duration ? 'play' : 'events') +
                '<span>' +
                e.name +
                (e.kind === 'brick'
                  ? '<span class="event-data">Удары ' +
                    e.hits +
                    ' · выбито ' +
                    e.secondary +
                    ' · расколы ' +
                    (e.broken + (e.spalls ?? 0)) +
                    '</span>'
                  : '') +
                '</span><small>' +
                stamp(e.years).age +
                '<br>' +
                stamp(e.years).day +
                '</small></button>',
            )
            .join('')
        : '<p>За время опыта в этом климате нет событий отделения.</p>') +
      '</div><p>' +
      assemblyHint(run) +
      '</p>',
  )
  if ($('compareMix')) on('compareMix', compareMix)
  if ($('compareFinish')) on('compareFinish', compareFinish)
  on('mixEdit', specimenPanel)
  $('slow').onchange = (e) => (slowBreaks = e.target.checked)
  events.forEach((e, i) => on('masonry-event-' + i, () => (e.duration ? replayMoment(e) : jump(e.years))))
}
function breaksPanel(subset) {
  if (isMasonry(current().material)) return masonryPanel(subset)
  if (current().material === 'steel') return corrosionPanel()
  play(0)
  finishReview()
  const events = Array.isArray(subset) ? subset : fractureEvents(current())
  panel(
    'breaks',
    'Сколы и расколы',
    '<p>Выбери момент, чтобы увидеть его в замедлении. В ночном повторе включается подсветка.</p>' +
      '<label class="autoplay">Замедлять при просмотре до 25 лет/с<input type="checkbox" id="slow" ' +
      (slowBreaks ? 'checked' : '') +
      '></label>' +
      '<div class="stack breaks-list">' +
      (events.length
        ? events
            .map(
              (e) =>
                '<button id="break-' +
                e.fault +
                '">' +
                icon('play') +
                '<span>' +
                e.name +
                '<small>≈ ' +
                num(e.visible * 0.125, 1) +
                ' см³</small></span><small>' +
                stamp(e.years).age +
                '<br>' +
                stamp(e.years).day +
                '</small></button>',
            )
            .join('')
        : '<p>В заданном климате за 50 000 лет ни один разлом не достиг порога отделения.</p>') +
      '</div><p>Образец № ' +
      current().seed +
      '. Расчёт продолжается, пока у оставшихся частей есть связи, способные разорваться. Выкрашивание учитывается отдельно.</p>',
  )
  $('slow').onchange = (e) => {
    slowBreaks = e.target.checked
  }
  for (const event of events)
    on('break-' + event.fault, () => replayMoment(event, false, !Array.isArray(subset)))
}
function replayStep(dt) {
  if (!review.playing || !review.ready) return
  if (review.lead > 0) {
    review.lead -= dt
    return
  }
  // Stretch the short fall more than the settling tail.
  const factor = review.fraction < 0.37 ? 7 : 2.4
  const screenDuration = review.duration ? clamp(review.duration * 31536000 * 4, 2.4, 11) : 0.6 * factor
  const next = review.fraction + (dt * review.sign * (review.auto ? 2 : 1)) / screenDuration
  review.fraction = clamp(next, 0, 1)
  if (next >= 1 || next <= 0) {
    if (review.auto) {
      const end = review.years,
        backwards = review.sign < 0
      finishReview()
      if (backwards) move(Math.max(0, end - 1e-8))
      return
    }
    review.playing = false
  }
  replayUI()
  dirty = true
}
function advanceTo(t) {
  if (slowBreaks && rates[rate][0] <= 25 && view.mode === 'natural' && view.cut === 'none') {
    const list = fractureEvents(current())
    const event =
      direction === 1
        ? list.find((e) => e.years > years && e.years <= t)
        : list.findLast((e) => e.years < years && e.years >= t)
    if (event) {
      replayMoment(event, true)
      return
    }
  }
  move(t)
}
function flash(text) {
  clearTimeout(notice)
  setText('message', text)
  $('message').hidden = false
  notice = setTimeout(() => hide('message'), 2800)
}
function guard(fn) {
  try {
    fn()
  } catch (e) {
    console.error(e)
    flash(e.message)
  }
}
function closePop() {
  hide('popover')
  pop = ''
}
function clearProbe() {
  hide('probe')
  probe = null
}
function closePanel() {
  hide('panel')
  drawer = ''
}
function close() {
  closePop()
  clearProbe()
  closePanel()
}
function panel(name, title, content) {
  close()
  drawer = name
  $('panel').hidden = false
  $('panel').querySelector('h2').textContent = title
  show('content', content)
  $('panel').scrollTop = 0
}
function popup(id, options, choice = -1) {
  if (pop === id) {
    closePop()
    return
  }
  close()
  pop = id
  const a = $(id).getBoundingClientRect()
  const e = show(
    'popover',
    options
      .map(
        ([txt, , sym], i) =>
          '<button class="' + (choice === i ? 'on' : '') + '">' + (sym ? icon(sym) : '') + txt + '</button>',
      )
      .join(''),
  )
  e.querySelectorAll('button').forEach(
    (b, i) =>
      (b.onclick = () => {
        closePop()
        options[i][1]()
      }),
  )
  e.style.left = clamp(a.right - e.offsetWidth, 10, innerWidth - e.offsetWidth - 10) + 'px'
  const sceneHeight = $('interface').clientHeight
  const y = a.top > sceneHeight * 0.6 ? a.top - e.offsetHeight - 9 : a.bottom + 9
  e.style.top = clamp(y, 6, sceneHeight - e.offsetHeight - 6) + 'px'
  const activeOption = e.querySelector('.on')
  e.scrollTop = activeOption ? activeOption.offsetTop - (e.clientHeight - activeOption.offsetHeight) / 2 : 0
}
function selectView(mode) {
  view.mode = mode
  dirty = true
  clearProbe()
  for (const k in modes) active('v-' + k, k === mode)
  legend()
}
function legend() {
  const mode = view.mode
  const range = scalesFor(current().material)[mode]
  $('legend').classList.remove('multi-legend')
  if (range) {
    const q = (n) =>
      mode === 'temp' ? n + ' °C' : mode === 'stress' ? n + ' МПа' : Math.round(n * 100) + ' %'
    const materialUnits =
      ['water', 'ice', 'porosity'].includes(mode) ||
      (mode === 'damage' && runs.some((r) => r.material === 'steel'))
    const dual = mixed() && materialUnits
    const line = (id) => {
      const r = scalesFor(id)[mode]
      const label = fieldLabel(id, mode, modes[mode])
      const title = dual ? materials[id].short : label
      const basis = ['water', 'ice'].includes(mode)
        ? id === 'steel'
          ? 'плёнки'
          : id === 'birch'
            ? 'сухой массы'
            : 'объёма пор'
        : dual
          ? label.toLowerCase()
          : ''
      return (
        '<div class="legend-line"><b>' +
        title +
        '</b><span>' +
        q(r.min) +
        '</span><i class="colorbar" style="background:linear-gradient(to right,' +
        r.colors.join(',') +
        ')"></i><span>' +
        q(r.max) +
        '</span>' +
        (basis ? '<small>' + basis + '</small>' : '') +
        '</div>'
      )
    }
    $('legend').classList.toggle('multi-legend', dual)
    show(
      'legend',
      dual ? [...new Set(runs.map((r) => r.material))].map(line).join('') : line(current().material),
    )
  } else if (mode === 'xray')
    show(
      'legend',
      '<b>Рентген</b> ' +
        (current().material === 'steel'
          ? 'Синим показана сталь, красным — коррозия'
          : 'Синим показаны поры, красным — повреждения'),
    )
  else if (mode === 'dilation') show('legend', '<b>Расширение ×500</b><span id="delta"></span>')
  else hide('legend')
}
function cut(axis) {
  view.cut = axis
  dirty = true
  clearProbe()
  active('slice', axis !== 'none')
  $('section').hidden = axis === 'none'
  if (axis === 'none') return
  for (const a of ['x', 'y', 'z']) active('axis-' + a, a === axis)
  setText('mm', num(dimensions(frames[selected])[axis] * view.depth, 1) + ' мм')
  fill($('depth'))
}
function controls() {
  $('newMaterials').innerHTML = materialChoices('new')
  on('newScene', newExperience)
  on('savePrevious', exportRun)
  on('cancelNew', cancelNew)
  newDialog.oncancel = (e) => {
    e.preventDefault()
    cancelNew()
  }
  for (const id of Object.keys(materials)) on('new-' + id, () => startNew(id))
  on('sample', specimenPanel)
  on('breaks', breaksPanel)
  on('motion-list', breaksPanel)
  on('motion-close', finishReview)
  on('motion-play', () => {
    if (!review) return
    if (review.auto) {
      play(0)
      return
    }
    if (review.fraction >= 1) {
      review.fraction = 0
      review.playing = true
    } else review.playing = !review.playing
    replayUI()
  })
  $('motion-slide').oninput = (e) => {
    if (!review) return
    play(0)
    review.auto = false
    review.playing = false
    review.sign = 1
    review.lead = 0
    review.fraction = +e.target.value / 600
    replayUI()
    dirty = true
  }
  document.querySelectorAll('[data-icon]').forEach((n) => (n.innerHTML = icon(n.dataset.icon)))
  $('modes').innerHTML = Object.entries(modes)
    .map(
      ([k, label]) =>
        '<button id="v-' +
        k +
        '" aria-label="' +
        label +
        '" data-tip="' +
        label +
        '">' +
        icon(k) +
        '</button>',
    )
    .join('')
  for (const k in modes)
    on('v-' + k, () => {
      close()
      selectView(k)
    })
  $('cut-axis').innerHTML = ['x', 'y', 'z']
    .map((k) => '<button id="axis-' + k + '">' + axes[k] + '</button>')
    .join('')
  for (const a of ['x', 'y', 'z']) on('axis-' + a, () => cut(a))
  on('uncut', () => cut('none'))
  on('slice', () => {
    close()
    cut(view.cut === 'none' ? 'z' : 'none')
  })
  $('depth').oninput = (e) => {
    view.depth = +e.target.value / 100
    cut(view.cut)
  }
  on('reset', () => {
    stage.reset()
    close()
  })
  on('close', closePanel)
  on('fullscreen', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      flash('Полный экран недоступен в этом браузере')
    }
  })
  on('sound', soundSwitch)
  on('menu', openMenu)
  on('climate', () => {
    if (drawer === 'climate') closePanel()
    else climate()
  })
  on('compare', () => {
    if (drawer === 'compare') closePanel()
    else compare()
  })
  on('stats', () => {
    if (drawer === 'stats') closePanel()
    else statsPanel()
  })
  on('when', timePanel)
  on('events', timePanel)
  on('backStart', () => seek(0))
  on('toEnd', () => seek(right()))
  on('forward', () => seek(step(1)))
  on('reverse', () => play(direction === -1 ? 0 : -1))
  on('play', () => play(direction ? 0 : 1))
  on('rate', () =>
    popup(
      'rate',
      rates.map(([, label], i) => [
        label,
        () => {
          rate = i
          startClock()
          timeSettings()
        },
      ]),
      rate,
    ),
  )
  on('span', () =>
    popup(
      'span',
      limits.map(([, label], i) => [
        label,
        () => {
          scale = i
          fixedSpan = true
          recenter()
          timeSettings()
          play(0)
        },
      ]),
      scale,
    ),
  )
  const bar = $('scrub')
  bar.oninput = () => {
    const length = limits[scale][0]
    let t = origin + (length * bar.value) / 100000
    const snap = length >= 500 ? 1 : length >= 30 * DAY ? DAY : 0
    if (bar.value > 0 && bar.value < 100000 && snap)
      t = clamp(dragAnchor + snap * Math.round((t - dragAnchor) / snap), origin, right())
    seek(t)
  }
  bar.onpointerdown = () => {
    dragAnchor = years
    play(0)
  }
  bar.onkeydown = (e) => {
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      e.stopPropagation()
      seek(e.key === 'Home' ? origin : e.key === 'End' ? right() : step(e.key === 'ArrowRight' ? 1 : -1))
    }
  }
  bar.onpointermove = (e) => {
    const a = bar.getBoundingClientRect(),
      pos = clamp((e.clientX - a.left - 8) / (a.width - 16), 0, 1)
    const tip = $('float')
    tip.hidden = false
    tip.textContent = timeLabel(e.buttons ? years : origin + pos * limits[scale][0])
    tip.style.left = clamp(pos * a.width, 84, a.width - 84) + 'px'
  }
  bar.onpointerleave = bar.onpointerup = bar.onpointercancel = () => hide('float')
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#popover,#rate,#span,#menu')) closePop()
    if (!e.target.closest('#probe')) clearProbe()
    if (e.target === $('world') && drawer !== 'stats') closePanel()
  })
  document.addEventListener('keydown', (e) => {
    if (newDialog.open || loading || $('film')) return
    if (e.key === 'Escape') {
      close()
      return
    }
    if (e.target.matches('select,input[type=number]')) return
    if (e.code === 'Space' && !(e.target.tagName === 'BUTTON' && e.target.matches(':focus-visible'))) {
      e.preventDefault()
      play(direction ? 0 : 1)
    }
    if (e.target.tagName === 'INPUT') return
    if (e.code === 'ArrowRight') seek(step(1))
    if (e.code === 'ArrowLeft') seek(step(-1))
    if (e.code === 'Home') seek(0)
    if (e.code === 'End') seek(right())
  })
  for (const b of document.querySelectorAll('button[title]')) b.setAttribute('aria-label', b.title)
  window.addEventListener('resize', () => {
    if (filming) return
    stage.resize()
    if (clearing) stage.showClearing(clearing, presets[0])
    clearProbe()
    closePop()
    tiles()
    ticks()
  })
  document.addEventListener('visibilitychange', () => {
    lastPaint = null
    if (filming) return
    if (document.hidden) {
      play(0)
      if (sound && frames[selected]) updateSound(false, frames[selected].weather)
    } else scheduleTrajectories()
  })
  $('file').onchange = importRun
  selectView('natural')
  timeSettings()
}
function soundSwitch() {
  guard(() => {
    if (!sound) toggleSound()
    sound = !sound
    $('sound').innerHTML = icon(sound ? 'speaker' : 'muted')
    $('sound').title = sound ? 'Выключить звуки' : 'Включить звуки природы'
    $('sound').setAttribute('aria-label', $('sound').title)
    if (!sound && frames[selected]) updateSound(false, frames[selected].weather)
  })
}
function ticks(start = origin, length = limits[scale][0]) {
  const m = innerWidth < 700 ? 4 : 10
  const divisions =
    length === 1
      ? m === 4
        ? 4
        : 12
      : length === DAY
        ? m === 4
          ? 4
          : 8
        : length === DAY * 30
          ? m === 4
            ? 3
            : 10
          : m
  let labels = '',
    marks = ''
  for (let i = 0; i <= divisions * 5; i++) {
    const t = start + (length * i) / (divisions * 5)
    marks += '<i class="' + (i % 5 === 0 ? 'major' : '') + '"></i>'
    if (i % 5) continue
    const date = stamp(t)
    const label =
      length === DAY ? date.time : length <= 1 ? date.day : num(t, Math.abs(Math.round(t) - t) > 1e-6 ? 1 : 0)
    labels += '<span style="left:' + (100 * i) / (divisions * 5) + '%">' + label + '</span>'
  }
  $('ticks').innerHTML = marks
  $('labels').innerHTML = labels
  const marksFor = current()
    .history.slice(1)
    .map((s) => ({ years: s.start, name: 'Смена климата' }))
  const milestones = length <= 1 ? findEvents(current(), start) : materialEvents(current())
  const visible = marksFor.concat(milestones).filter((e) => e.years >= start && e.years <= start + length)
  // Nearby gold marks share a picker on small screens. All events remain
  // accessible even when years of weather fit into the same few pixels.
  const minInterval = (length * 12) / Math.min(1024, Math.max(240, innerWidth - 68))
  let group
  for (const event of fractureEvents(current())) {
    if (event.years < start || event.years > start + length) continue
    if (!group || event.years - group.years > minInterval) {
      group = { ...event, events: [] }
      visible.push(group)
    }
    group.events.push(event)
    if (group.events.length > 1)
      group.name = (event.duration ? 'Падения · ' : 'Сколы и расколы · ') + group.events.length
  }
  $('history').innerHTML = visible
    .map(
      (e) =>
        '<button class="moment' +
        (e.fault !== undefined || e.duration ? ' rupture' : '') +
        (e.events?.length > 1 ? ' grouped' : '') +
        '" style="left:' +
        (100 * (e.years - start)) / length +
        '%" aria-label="' +
        e.name +
        '" title="' +
        e.name +
        ' · ' +
        timeLabel(e.years) +
        '"></button>',
    )
    .join('')
  $('history')
    .querySelectorAll('button')
    .forEach(
      (a, i) =>
        (a.onclick = () => {
          if (visible[i].events?.length > 1) return breaksPanel(visible[i].events)
          if (visible[i].fault !== undefined || visible[i].duration) return replayMoment(visible[i])
          seek(visible[i].years)
          flash(visible[i].name)
        }),
    )
}
function recenter() {
  const len = limits[scale][0]
  origin = clamp(Math.floor(years / len + 1e-10) * len, 0, MAX_YEARS - len)
  ticks()
}
function step(sign) {
  const speed = rates[rate][0],
    range = limits[scale][0]
  if (speed === 0.25 && range >= 1) return playbackClock(years, speed, sign).at(1).date
  return years + sign * Math.min(speed, range / 20)
}
function timeSettings() {
  $('span').querySelector('span').textContent = limits[scale][1]
  $('rate').querySelector('span').textContent = rates[rate][1]
  $('rate').title =
    rates[rate][0] > 0.25
      ? 'Сезонный цикл за 4 секунды. Между кадрами пропускаются целые годы.'
      : rates[rate][0] === 0.25
        ? 'Год за 4 секунды'
        : 'Скорость времени'
  $('rate').setAttribute('aria-label', 'Скорость времени, ' + rates[rate][1])
  ticks()
  refreshTime()
}
function refreshTime(start = origin, length = limits[scale][0]) {
  const d = stamp(years)
  setText('age', d.age)
  const s = d.day + ' <b>' + d.time + '</b>'
  if ($('calendar').innerHTML !== display(s)) $('calendar').innerHTML = s
  const bar = $('scrub')
  bar.value = ((years - start) / length) * 100000
  bar.setAttribute('aria-valuetext', timeLabel(years))
  fill(bar)
}
function startClock() {
  sceneTime = null
  clock = direction ? playbackClock(years, rates[rate][0], direction) : null
  lastSample = 0
}
function play(dir) {
  // Never apply geometry requested before a pause, seek or reversal.
  if (mesher.busy) {
    revision++
    dirty = true
  }
  if (review && dir) finishReview()
  else if (review?.auto) {
    review.auto = false
    review.playing = false
    review.sign = 1
    replayUI()
  }
  if (dir > 0 && years >= MAX_YEARS) seek(0)
  if (dir < 0 && years <= 0) {
    flash('Вы в начале опыта')
    return
  }
  direction = dir
  startClock()
  active('reverse', dir < 0)
  $('play').classList.toggle('playing', !!dir)
  $('play').innerHTML = icon(dir ? 'pause' : 'play')
  $('play').title = dir ? 'Пауза' : 'Запустить'
  $('play').setAttribute('aria-label', $('play').title)
}
function move(t) {
  years = clamp(t, 0, MAX_YEARS)
  if (years > right() + 1e-10 || years < origin - 1e-10) recenter()
  dirty = true
  refreshTime()
}
function seek(t) {
  finishReview()
  play(0)
  move(t)
}
function jump(t) {
  close()
  if (t > right() || t < origin) {
    const i = limits.findIndex(([span]) => span >= t)
    scale = i === -1 ? limits.length - 1 : i
    origin = 0
    timeSettings()
  }
  seek(t)
}
function timePanel() {
  play(0)
  const d = stamp(years),
    days = (years - d.years) * 365
  const events = [
    ...findEvents(current(), years),
    ...fractureEvents(current()),
    ...current()
      .history.slice(1)
      .map((s) => ({ name: 'Смена климата', years: s.start })),
  ].sort((a, b) => a.years - b.years)
  panel(
    'time',
    'Время опыта',
    '<label>Полных лет<input id="ty" type="number" step="1" min="0" max="50000" style="width:60%" value="' +
      d.years +
      '"></label><div class="row"><label>Дней<input id="td" type="number" min="0" max="364" style="width:60%" value="' +
      Math.max(0, Math.floor(days)) +
      '"></label><label>Часов<input id="th" type="number" min="0" max="23" value="' +
      Math.max(0, Math.floor((days % 1) * 24)) +
      '" style="width:60%"></label></div><p>От начала опыта 1 июня в 15:00. В году 365 дней.</p><button id="go" class="primary">Перейти</button><br><br><h3>События опыта</h3><div class="stack">' +
      events
        .map(
          (e, i) =>
            '<button id="ev' + i + '">' + e.name + '<small>' + timeLabel(e.years) + '</small></button>',
        )
        .join('') +
      '</div><p>Ближайшая погода и пороги потери объёма за весь опыт. Даты расчётные.</p>',
  )
  on('go', () =>
    jump(
      clamp(Math.trunc(+$('ty').value), 0, 50000) +
        clamp(+$('td').value, 0, 364) * DAY +
        clamp(+$('th').value, 0, 23) * HOUR,
    ),
  )
  events.forEach((e, i) =>
    on('ev' + i, () => (e.fault !== undefined || e.duration ? replayMoment(e) : jump(e.years))),
  )
}

function climate(initial = current().at(years).config, adding = false, branch = false) {
  play(0)
  const c = { ...initial }
  const presetsUI = presets
    .map(
      (p) => '<option value="' + p.id + '" ' + (c.id === p.id ? 'selected' : '') + '>' + p.name + '</option>',
    )
    .join('')
  const groundUI = Object.entries(grounds)
    .map(([id, name]) => '<button id="gr-' + id + '">' + name + '</button>')
    .join('')
  const rows = Object.entries(params)
    .map(
      ([k, [label, unit, min, max, step]]) =>
        '<label for="p-' +
        k +
        '">' +
        label +
        '<output id="o-' +
        k +
        '"></output></label><input id="p-' +
        k +
        '" type="range" min="' +
        min +
        '" max="' +
        max +
        '" step="' +
        step +
        '" value="' +
        c[k] +
        '">',
    )
    .join('')
  panel(
    'climate',
    adding ? 'Новый опыт' : runs.length > 1 ? 'Климат · ' + letters[selected] : 'Климат',
    '<select id="preset" aria-label="Регион">' +
      presetsUI +
      '</select><div class="options">' +
      groundUI +
      '</div><div id="params">' +
      rows +
      '</div>' +
      (!branch
        ? '<button class="primary" id="apply">' +
          (adding ? 'Сравнить с начала' : 'Рассчитать с начала') +
          '</button>'
        : '') +
      (years > 0 && (!adding || runs.length < 4)
        ? '<div class="row"><button id="fromHere" class="' +
          (branch ? 'primary' : 'secondary') +
          '">' +
          (adding ? 'Создать ветку отсюда' : 'Изменить с этого момента') +
          '</button></div><p>Ветка сохранит повреждения на момент ' +
          timeLabel(years) +
          '. Влага и температура переключатся сразу.</p>'
        : '') +
      '<p>Звёздочка обозначает изменённый климат.' +
      (adding ? '' : ' Пересчёт с начала заменяет все периоды этого опыта.') +
      '</p>',
  )
  function redraw() {
    for (const k in params) {
      const a = $('p-' + k)
      a.value = c[k]
      fill(a)
      setText('o-' + k, num(c[k], c[k] % 1 ? 1 : 0) + ' ' + params[k][1])
    }
    for (const k in grounds) active('gr-' + k, c.ground === k)
  }
  for (const k in params)
    $('p-' + k).oninput = (e) => {
      c[k] = +e.target.value
      if (k === 'min' && c.min >= c.max) c.max = c.min + 1
      if (k === 'max' && c.min >= c.max) c.min = c.max - 1
      redraw()
    }
  for (const k in grounds)
    on('gr-' + k, () => {
      c.ground = k
      redraw()
    })
  $('preset').onchange = (e) => {
    Object.assign(
      c,
      presets.find((p) => p.id === e.target.value),
    )
    redraw()
  }
  function apply(fromHere) {
    guard(() => {
      const run = current().clone()
      run.change(fromHere ? years : 0, c)
      if (adding) {
        runs.push(run)
        selected = runs.length - 1
      } else runs[selected] = run
      close()
      rebuild()
      if (fromHere) flash('Климат изменён с ' + timeLabel(years))
    })
  }
  if ($('apply')) on('apply', () => apply(false))
  if ($('fromHere')) on('fromHere', () => apply(true))
  redraw()
}
function specimenPanel() {
  play(0)
  finishReview()
  panel(
    'specimen',
    'Материал и образец',
    materialPicker() +
      '<label for="seed">Номер образца</label><div class="row"><input id="seed" inputmode="numeric" type="number" min="1" max="2147483647" value="' +
      current().seed +
      '"><button id="roll" class="secondary">Случайный</button></div>' +
      '<div class="row"><button id="replaceSample" class="primary">Показать образец</button></div>' +
      (runs.length < 4
        ? '<div class="row"><button class="secondary" id="compareSeed">Добавить к сравнению</button></div>'
        : '') +
      '<p>При смене материала или номера сохраняются погода, дата и история климата. Сам образец пересчитывается с начала.</p>',
  )
  const value = bindMaterialPicker(current().material, current().assembly)
  on('roll', () => {
    $('seed').value = randomSeed()
  })
  const choose = (adding) => {
    const seed = Number($('seed').value)
    if (!validSeed(seed)) {
      flash('Номер должен быть целым от 1 до 2 147 483 647')
      return
    }
    const chosen = value()
    another(seed, adding, chosen.material, chosen)
  }
  on('replaceSample', () => choose(false))
  if ($('compareSeed')) on('compareSeed', () => choose(true))
}
function another(seed, adding, material = current().material, options) {
  const run = current().withSpecimen(material, seed, options)
  if (adding) {
    runs.push(run)
    selected = runs.length - 1
  } else runs[selected] = run
  close()
  if (!fixedSpan && broadTime(material) && limits[scale][0] < 500) {
    scale = spanIndex(500)
    recenter()
    timeSettings()
  }
  rebuild()
}
function compare() {
  play(0)
  const alternatives = Object.keys(materials).filter((id) => id !== current().material)
  const buttonId = (i) => (i === 0 ? 'addMaterial' : 'add-' + alternatives[i])
  panel(
    'compare',
    'Сравнение',
    '<div class="stack">' +
      runs
        .map(
          (r, i) =>
            '<button class="' +
            (selected === i ? 'chosen' : '') +
            '" id="pick' +
            i +
            '">' +
            letters[i] +
            ' · ' +
            specimenName(r) +
            ' · ' +
            nameOf(r.at(years).config) +
            ' № ' +
            r.seed +
            '<small>' +
            (r.history.length > 1 ? 'Ветка · ' : '') +
            'Потеря ' +
            lossLabel(r.material, r.sample(years).stats.loss) +
            '</small></button>',
        )
        .join('') +
      '</div><p>Выберите опыт, чтобы изменить его климат. Камера, дата, карты и сечение общие.</p>' +
      (runs.length < 4
        ? '<button class="primary" id="add">' +
          icon('compare') +
          'Добавить климат</button>' +
          (isMasonry(current().material)
            ? '<div class="row"><button class="secondary add-material" id="compareMix">' +
              icon('compare') +
              (current().material === 'wall' ? 'Сравнить растворы' : 'Сравнить штукатурку') +
              '</button></div>'
            : '') +
          alternatives
            .map(
              (id, i) =>
                '<div class="row"><button class="secondary add-material" id="' +
                buttonId(i) +
                '">' +
                icon('compare') +
                'Сравнить ' +
                materials[id].with +
                '</button></div>',
            )
            .join('') +
          '<div class="row"><button class="secondary" id="different">' +
          icon('natural') +
          'Другой образец в том же климате</button></div>'
        : '') +
      (runs.length < 4 && years > 0
        ? '<div class="row"><button class="secondary" id="branch">' +
          icon('branch') +
          'Ветка с текущей даты</button></div>'
        : '') +
      (runs.length > 1
        ? '<div class="row"><button class="secondary" id="solo">Оставить ' +
          letters[selected] +
          '</button><button class="secondary" id="remove">Убрать ' +
          letters[selected] +
          '</button></div>'
        : '') +
      '<p>«Добавить климат» сохраняет материал и структуру. В сравнении материалов оба образца получают одну и ту же погоду. Процент показывает потерю исходного объёма твёрдых частей.</p>',
  )
  runs.forEach((r, i) =>
    on('pick' + i, () => {
      selected = i
      dirty = true
      tiles()
      ticks()
      climate()
    }),
  )
  if ($('add'))
    on('add', () =>
      climate(presets.find((p) => !runs.some((r) => r.at(years).config.id === p.id)) || presets[0], true),
    )
  if ($('branch')) on('branch', () => climate(current().at(years).config, true, true))
  if ($('different')) on('different', () => another(randomSeed(), true))
  if ($('compareMix')) on('compareMix', compareMix)
  if ($('addMaterial'))
    alternatives.forEach((id, i) => on(buttonId(i), () => another(current().seed, true, id)))
  if ($('solo'))
    on('solo', () => {
      runs = [current()]
      selected = 0
      rebuild()
      close()
    })
  if ($('remove'))
    on('remove', () => {
      runs.splice(selected, 1)
      selected = 0
      rebuild()
      close()
    })
}
function tiles() {
  $('interface').classList.toggle('comparing', runs.length > 1)
  const material = materials[current().material]
  const steel = current().material === 'steel'
  const masonry = isMasonry(current().material)
  const damageIcon = masonry ? masonryIcon(current()) : steel ? 'corrosion' : 'damage'
  const breakLabel = masonry ? masonryTitle(current()) : steel ? 'Коррозия стали' : 'Сколы и расколы'
  $('breaks').innerHTML = icon(damageIcon) + breakLabel
  $('breaks').title = breakLabel
  $('breaks').setAttribute('aria-label', breakLabel)
  $('v-damage').innerHTML = icon(damageIcon)
  for (const key of Object.keys(scales)) {
    const b = $('v-' + key)
    b.dataset.tip = fieldLabel(current().material, key, modes[key])
    b.setAttribute('aria-label', b.dataset.tip)
  }
  setText('materialName', material.name)
  document.title = 'Энтропия · ' + (mixed() ? 'Сравнение материалов' : material.name)
  legend()
  $('splits').innerHTML = ''
  active('compare', runs.length > 1)
  if (runs.length === 1) {
    $('compare').querySelector('span').textContent = 'Сравнить'
    return
  }
  $('compare').querySelector('span').textContent = 'Опыты · ' + runs.length
  stage.areas.forEach((a, i) => {
    const div = document.createElement('div')
    div.className = 'tile' + (i === selected ? ' active' : '')
    div.style.cssText =
      'left:' +
      a.x +
      'px;top:' +
      a.y +
      'px;width:' +
      a.w +
      'px;height:' +
      a.h +
      'px;padding-top:' +
      Math.max(3, a.top - 31) +
      'px'
    div.innerHTML = '<button id="tile' + i + '"><b></b><small></small></button>'
    $('splits').append(div)
    on('tile' + i, () => {
      selected = i
      tiles()
      ticks()
      dirty = true
      climate()
    })
  })
  dirty = true
}
// Prepare trajectories in chronological order when the browser has time.
// The same deterministic solver handles direct seeks and skipped idle work.
let job = 0
function scheduleTrajectories() {
  const ticket = ++job
  if (!window.requestIdleCallback) return
  const pending = runs.filter((r) => !isMasonry(r.material))
  function prepare(deadline) {
    if (ticket !== job || document.hidden) return
    const time = performance.now()
    while (pending.length && deadline.timeRemaining() > 4 && performance.now() - time < 3) {
      const run = pending.shift()
      if (warmFracture(run, MAX_YEARS)) pending.push(run)
    }
    if (pending.length) window.requestIdleCallback(prepare)
  }
  window.requestIdleCallback(prepare)
}
const solved = new Map()
let loading = false,
  lastReady = null
async function prepareAssemblies(candidates = runs) {
  const required = candidates.filter((r) => isMasonry(r.material) && !gravityOf(r))
  if (!required.length) return
  const boot = $('boot')
  loading = true
  boot.hidden = false
  boot.classList.add('physics')
  try {
    for (let i = 0; i < required.length; i++) {
      const run = required[i],
        history = run.toJSON()
      const key = JSON.stringify(history)
      const showProgress = (x) => {
        const n = Math.floor((100 * (i + x)) / required.length)
        boot.lastChild.textContent = boot.lang === 'en'
          ? 'Simulating falls and collisions · ' + n + '%'
          : 'Расчёт падений и столкновений · ' + n + ' %'
        boot.style.setProperty('--ready', n + '%')
      }
      showProgress(0)
      const table = solved.get(key) ?? (await calculateGravity(history, showProgress))
      solved.set(key, table)
      while (solved.size > 4) solved.delete(solved.keys().next().value)
      installGravity(run, table)
    }
  } finally {
    loading = false
    boot.classList.remove('physics')
    lastPaint = null
  }
}
function rebuild() {
  if (runs.some((r) => isMasonry(r.material) && !gravityOf(r))) {
    prepareAssemblies()
      .then(() => {
        rebuild()
        paint()
        stage.render(0)
        hide('boot')
      })
      .catch((error) => {
        console.error(error)
        if (lastReady) {
          runs = lastReady.runs.slice()
          selected = lastReady.selected
          rebuild()
          hide('boot')
          flash('Не удалось рассчитать столкновения. Предыдущий опыт сохранён.')
        } else
          $('boot').lastChild.textContent = 'Браузер не смог запустить расчёт столкновений. ' + error.message
      })
    return
  }
  lastReady = { runs: runs.slice(), selected }
  finishReview()
  stage.setCount(runs.length)
  tiles()
  ticks()
  clearProbe()
  scheduleTrajectories()
  dirty = true
}
function statsPanel() {
  panel(
    'stats',
    'Показатели',
    '<div id="readings"></div><button class="secondary" id="stat-events">' +
      icon('events') +
      'События опыта</button>',
  )
  on('stat-events', timePanel)
  dirty = true
}
function readings(f) {
  const s = f.stats,
    balance = f.sediment?.totals,
    cfg = current().at(f.years).config,
    wood = f.material === 'birch',
    steel = f.material === 'steel',
    w = f.weather
  const cycles = s.cycles + current().at(f.years).pastCycles
  const variation = (n) => (n == null || s.loss === 1 ? '—' : (n > 0 ? '+' : '') + num(n, 2) + ' мм')
  const rows = Object.keys(scales)
    .filter((k) => !steel || !['porosity', 'damage'].includes(k))
    .map((k) =>
      entry(
        wood && k === 'water' ? 'Влажность древесины' : fieldLabel(f.material, k, modes[k]),
        s.loss === 1 && k !== 'damage' ? '—' : quantity(k, s[k]),
      ),
    )
    .join('')
  $('readings').innerHTML =
    '<h3>' +
    materials[f.material].short +
    ' · ' +
    nameOf(cfg) +
    ' · ' +
    stamp(f.years).age +
    '</h3>' +
    entry('Воздух', quantity('temp', w.temp)) +
    entry('Ветер', num(w.wind, 1) + ' м/с') +
    entry('Влажность воздуха', num(w.humidity) + ' %') +
    rows +
    entry('Тепловое удлинение', lengthLabel(s)) +
    entry('Замерзаний', num(cycles)) +
    (wood
      ? '<h3 class="balance">Древесина</h3>' +
        decayRows(s, entry) +
        '<h3 class="balance">Изменение размеров от влаги</h3>' +
        entry('Длина вдоль волокон', variation(s.deltaLong)) +
        entry('Ширина', variation(s.deltaWidth)) +
        entry('Высота', variation(s.deltaHeight)) +
        '<p>Изменения относительно влажности 12 %. Воду и лёд показываем в процентах от сухой массы древесины.</p>'
      : '') +
    (f.masonry
      ? '<h3 class="balance">' +
        masonryTitle(current()) +
        '</h3>' +
        assemblyDetails(current(), s, entry) +
        '<p>' +
        assemblyHint(current()) +
        '</p>'
      : steel
        ? steelReadings(f, entry)
        : '<h3 class="balance">Куда делся материал</h3>' +
          entry('В твёрдых фрагментах', quantity('loss', 1 - s.loss)) +
          entry(
            wood ? 'Щепки' : f.material === 'concrete' ? 'Щебень и крошка' : 'Крошка',
            quantity('loss', balance.chips),
          ) +
          entry(
            wood ? 'Волокна' : f.material === 'concrete' ? 'Песок' : 'Крупинки',
            quantity('loss', balance.grit),
          ) +
          entry(
            wood ? 'Труха' : f.material === 'concrete' ? 'Цементная пыль' : 'Кирпичная пыль',
            quantity('loss', balance.fines),
          ) +
          entry(
            wood ? 'Распад, перегной и вынос' : 'Вынесено или ушло в грунт',
            quantity('loss', balance.removed),
          ) +
          '<p>Расчётные доли исходного объёма образца. Учтены дальнейшее дробление и рассеивание.</p>') +
    (f.masonry ? '' : depositRows(f, entry)) +
    (steel
      ? '<p>Вода и лёд показывают заполнение поверхностной плёнки. Лёд входит в общее количество воды. В толщу металла влага не проникает.</p>'
      : '<p>Температура и влага усредняются по уцелевшей части. Повреждение учитывает весь исходный объём. Лёд входит в общее количество воды.</p>') +
    '<p>' +
    area(f.years) +
    ' · ' +
    timeLabel(f.years) +
    '</p>'
}
function tap(i, info) {
  selected = i
  clearProbe()
  tiles()
  ticks()
  dirty = true
  if (
    info &&
    frames[i] &&
    (frames[i].masonry || frames[i].fields.loss[info.index] < (frames[i].material === 'steel' ? 1 : 0.5))
  ) {
    probe = { ...info, i }
    updateProbe(frames[i])
  }
}
function updateProbe(f) {
  const { index, x, y, p } = probe
  const item = f.masonry ? elementsAt(f.masonry, probe, entry) : null
  if (f.masonry ? !item : f.fields.loss[index] >= (f.material === 'steel' ? 1 : 0.5)) return clearProbe()
  const rows =
    item?.rows ??
    Object.keys(scales)
      .map((k) =>
        entry(
          f.material === 'birch' && k === 'water'
            ? 'Влага к сухой массе'
            : fieldLabel(f.material, k, modes[k]),
          quantity(k, f.fields[k][index]),
        ),
      )
      .join('')
  const el = show(
    'probe',
    '<div class="row"><b>' +
      (item?.title ?? 'Точка в образце') +
      '</b><button class="icon" id="dismiss" aria-label="Закрыть">' +
      icon('close') +
      '</button></div><small>' +
      (item?.subtitle ?? [p.x + 125, p.y, p.z + 60].map((v) => num(v, 1)).join(' · ') + ' мм') +
      '</small>' +
      rows +
      (f.material === 'birch' ? decayRows(f.fields, entry, index) : ''),
  )
  on('dismiss', clearProbe)
  el.style.left =
    clamp(
      x + el.offsetWidth + 20 > innerWidth ? x - el.offsetWidth - 12 : x + 12,
      8,
      innerWidth - el.offsetWidth - 8,
    ) + 'px'
  el.style.top = clamp(y - el.offsetHeight / 2, 8, $('interface').clientHeight - el.offsetHeight - 8) + 'px'
}
// The picker is a reversible preview. Do not lose the old history while the
// user chooses a material, saves the current experiment or cancels.
function newExperience() {
  if (newDialog.open || loading) return
  play(0)
  close()
  hide('float')
  hide('message')
  revision++
  job++
  clearing = startingWeather()
  stage.showClearing(clearing, presets[0])
  $('interface').classList.add('choosing')
  newDialog.showModal()
  newDialog.scrollTop = 0
}
function closeNew() {
  clearing = null
  $('interface').classList.remove('choosing')
  newDialog.close()
  $('newScene').focus({ preventScroll: true })
  lastPaint = null
  dirty = true
}
function cancelNew() {
  closeNew()
  scheduleTrajectories()
}
async function startNew(material) {
  if (!newDialog.open) return
  let seed = randomSeed()
  while (runs.some((r) => r.seed === seed)) seed = 1 + (seed % 999999)
  const run = new Experiment({ ...presets[0], material, seed })
  closeNew()
  if (isMasonry(material)) {
    try {
      await prepareAssemblies([run])
    } catch (error) {
      console.error(error)
      hide('boot')
      scheduleTrajectories()
      flash('Не удалось создать опыт. Прежняя сцена сохранена.')
      return
    }
  }
  finishReview()
  revision++
  job++
  stage.clearScene()
  frames = []
  runs = [run]
  selected = years = origin = dragAnchor = 0
  rate = 4
  scale = spanIndex(broadTime(material) ? 500 : 50)
  fixedSpan = false
  prevSky = ''
  play(0)
  $('depth').value = '50'
  view.depth = 0.5
  cut('none')
  selectView('natural')
  rebuild()
  timeSettings()
  paint()
  stage.render(0)
  hide('boot')
  // Reload must not bring back a comparison, a late date or an event
  // from the link which originally opened the simulator.
  const url = new URL(location.href)
  for (const key of [
    'compare',
    'compareMortar',
    'comparePlaster',
    'years',
    'speed',
    'span',
    'event',
    'cut',
    'depth',
    'mortar',
    'plaster',
  ]) {
    url.searchParams.delete(key)
  }
  url.searchParams.set('material', material)
  url.searchParams.set('seed', String(seed))
  try {
    history.replaceState(history.state, '', url)
  } catch {
    // Sandboxed file previews may prohibit changing the address.
  }
}
function exportVideo() {
  if (loading || $('film')) return
  close()
  play(0)
  if (review) {
    review.playing = false
    replayUI()
  }
  const from = origin
  const to = Math.min(MAX_YEARS, right())
  const events = fractureEvents(current())
  videoDialog({
    from, to, events,
    track: openTrack,
    controls({ event }, options, index) {
      const length = options.to - options.from
      if (!index) {
        ticks(options.from, length)
        $('span').querySelector('span').textContent = display(length < 1 ? num(length * 365, 1) + (document.documentElement.lang === 'en' ? ' days' : ' дн.') : asYears(length))
        $('play').innerHTML = icon('pause')
      }
      $('rate').querySelector('span').textContent = event
        ? (document.documentElement.lang === 'en' ? 'Replay' : 'Повтор')
        : (document.documentElement.lang === 'en' ? 'Time-lapse' : 'Таймлапс')
      refreshTime(options.from, length)
      $('motion').hidden = !event
      if (event) {
        setText('motion-label', event.name)
        replayUI()
      }
    },
    resume() {
      dirty = true
      lastPaint = null
    },
  })
}
function openMenu() {
  popup('menu', [
    ['Новое', newExperience, 'new'],
    ['Экспорт видео', exportVideo, 'video'],
    ['События и время', timePanel, 'events'],
    ['Показатели', statsPanel, 'chart'],
    ['Настроить климат', () => climate(), 'controls'],
    ['Сравнение и ветки', compare, 'branch'],
    [sound ? 'Выключить звуки' : 'Включить звуки', soundSwitch, sound ? 'speaker' : 'muted'],
    ['Сохранить опыт', exportRun, 'save'],
    ['Открыть опыт', () => $('file').click(), 'open'],
    ['Как это работает', about, 'info'],
    ['Материал и образец', specimenPanel, 'natural'],
    isMasonry(current().material)
      ? [masonryTitle(current()), masonryPanel, masonryIcon(current())]
      : current().material === 'steel'
        ? ['Коррозия стали', corrosionPanel, 'corrosion']
        : ['Сколы и расколы', breaksPanel, 'damage'],
  ])
}
function about() {
  panel(
    'info',
    'Энтропия · 0.9',
    '<h3>Осмотр</h3><p>Потяните за сцену для вращения. Колесо и щипок меняют масштаб. Двумя пальцами или правой кнопкой сдвигайте точку обзора. Коснитесь образца для измерения в точке.</p>' +
      '<h3>Материалы</h3><p>Нажмите на название материала для замены или выберите «Сравнить» для опытов с общей погодой. У берёзового бруска без коры волокна идут вдоль X. Торцы быстрее обмениваются влагой, а изменение размеров сильнее поперёк волокон. Потемнение и посерение зависят от накопленной погоды.</p>' +
      '<h3>Бетон</h3><p>Брусок без арматуры. Выберите разрез, чтобы увидеть щебень в цементном камне. Постепенно изнашиваются поверхность и контакты между зёрнами. После отделения видны более крупные включения.</p>' +
      '<h3>Стена и штукатурка</h3><p>Участок кладки длиной 1 030 мм состоит из шести рядов. Толщина шва 10 мм. Выберите раствор и покрытие фасада независимо. Откройте «Кладка и швы» для сравнения двух растворов в одном климате. В режиме «Штукатурка» виден отдельный кирпич. Коснитесь кирпича, шва или штукатурки, чтобы изучить этот участок.</p>' +
      '<p>Золотые ромбы запускают повтор. Ползунок показывает время в миллисекундах. Счётчики относятся к текущему событию. В «Кладке и швах» отображается итог к выбранной дате.</p>' +
      '<h3>Тяжесть и столкновения</h3><p>До отрыва вес передаётся через уцелевшие участки швов. После отрыва Rapier рассчитывает движение и вращение с шагом 1/120 секунды при ускорении 9,81 м/с². Удар может сорвать соседнюю связь или расколоть ослабленный кирпич. Отколовшаяся пластина штукатурки может остаться лежать на кирпиче.</p>' +
      '<h3>Как разрушается стена</h3><p>Полный кирпич разделён на 14 × 5 × 8 участков. Каждый теряет материал в зависимости от глубины, влажности, мороза и местной прочности. Когда сосед исчезает или обломок переворачивается, меняется доступ воды к граням. На карте повреждений и в разрезе можно нажать на конкретный участок.</p>' +
      '<p>Центр масс, контакт с землёй и опора на нижний ряд зависят от того, где сохранилась керамика. При выветривании или ударе ослабленное сечение может разрушиться. Образовавшиеся части продолжают разрушаться. Контакты представлены выпуклыми оболочками, грунт — сеткой высот. Свойства связей и сроки ориентировочные.</p>' +
      '<h3>Сталь</h3><p>На стальном бруске без покрытия вода и лёд образуют поверхностную плёнку. На влажных участках возникают очаги коррозии. Количество солей и контакт с грунтом влияют на скорость потери металла. Глубина меняется по каждой из шести граней. Разрез показывает сохранившуюся сердцевину.</p>' +
      '<p>На карте ржавчины видна степень окисления поверхности. Карта потери металла показывает утраченную долю объёма каждой ячейки. В «Коррозии стали» можно перейти к этапам разрушения и увидеть, сколько металла осталось в бруске, перешло в оксиды или покинуло сцену.</p>' +
      '<p>Для берёзы влажность и лёд показаны относительно сухой массы, для кирпича — относительно объёма пор. Один и тот же цвет на этих картах обозначает разные величины.</p>' +
      '<h3>Время</h3><p>Нажмите на возраст, чтобы найти дождь, мороз и сколы. Пробел управляет воспроизведением, стрелки перемещают на шаг. От недели в секунду сохраняется час наблюдения. При 3 месяцах в секунду год занимает 4 секунды. На более быстрых скоростях между кадрами пропускаются целые годы, а видимый цикл остаётся четырёхсекундным. Износ учитывает всё прошедшее время. Освещение и погода сглаживаются. На паузе они возвращаются к значениям выбранного момента.</p>' +
      '<h3>Сколы и расколы</h3><p>Золотые метки запускают повтор. Если несколько событий расположены близко, выберите нужное в списке. Расчёт ищет слабые сечения в каждом оставшемся куске. Части с устойчивой опорой могут остаться рядом после разрыва. Потерявшие опору фрагменты падают. Контакты и трение приближённые. Разрез следует за исходными слоями каждого куска.</p>' +
      '<h3>Откуда берутся числа</h3><p>Для берёзы, бетона и кирпича модель считает перенос тепла и влаги в 60 объёмах каждые 2 часа. Для стали рассчитывается состояние плёнки на гранях. Износ отдельного бруска представлен на сетке из 15 600 ячеек. В кладке каждому кирпичу и шву соответствует своя история погоды и влаги, а разрушение керамики рассчитывается по пространственной сетке. Рентген показывает расчётные поля.</p>' +
      '<h3>Осыпь</h3><p>От кирпича остаются крошка и пыль, от дерева — щепки, волокна и труха. Дождь, ветер и тип грунта влияют на долю материала, которая остаётся рядом. В показателях можно посмотреть баланс. Форма насыпи и скорость выноса приблизительные. На разрезе и картах осыпь скрыта.</p>' +
      '<p>В каждом климате 365 дней синтетической погоды повторяются. Перемотка воспроизводит расчёт. На больших сроках модель экстраполирует накопленное воздействие. Она не пересчитывает перенос после каждого скола. Рельеф и растительность остаются сезонным фоном.</p>' +
      '<h3>Тепловое расширение</h3><p>Рамка показывает исходные размеры при +20 °C. Тепловое удлинение увеличено в 500 раз, число на экране дано в настоящих миллиметрах. Для древесины в этом режиме показано только тепловое удлинение вдоль волокон. Изменения от влажности видны в обычном режиме и в показателях.</p>' +
      '<p>Коэффициенты разрушения ориентировочные. По этой версии нельзя определять срок службы реальных конструкций.</p>' +
      '<details><summary>Лицензии</summary><pre id="lic"></pre></details>',
  )
  $('lic').textContent = $('licenses').content.textContent
}
function exportRun() {
  const file = new Blob([JSON.stringify({ version: 1, years, runs }, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = display('Энтропия — ' + stamp(years).age) + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
async function importRun(e) {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  play(0)
  if (file.size > 300000) return flash('Файл опыта слишком большой')
  try {
    const loaded = readExperiment(await file.text())
    runs = loaded.runs
    selected = 0
    close()
    jump(loaded.years)
    rebuild()
    flash('Опыт загружен')
  } catch (err) {
    console.error(err)
    flash('Не удалось прочитать файл опыта')
  }
}
let prevSky = ''
function lengthLabel(s) {
  return s.deltaLength === null ? '—' : (s.deltaLength > 0 ? '+' : '') + num(s.deltaLength, 3) + ' мм'
}
function paint() {
  const pendingReplay = review && !review.ready
  const background =
    !filming && mesher.available && runs.some((r) => !isMasonry(r.material)) && (pendingReplay || (direction && !review))
  if (background && mesher.busy) return
  // Allocate missing motion tracks incrementally on a fast pass. Rendering
  // keeps using the last complete specimen while the next one is prepared.
  if (background && !pendingReplay) {
    const deadline = performance.now() + 3
    for (const run of runs) {
      if (isMasonry(run.material)) continue
      while (warmFracture(run, years)) if (performance.now() >= deadline) return
    }
  }
  const key = ++revision
  dirty = false
  const expectedView = { ...view }
  const next = runs.map((r, i) => {
    const old = frames[i]
    const animation = review?.duration && review.run === r ? review : null
    const f =
      !animation && !old?.animating && old?.history === r.history && old.years === years
        ? old
        : r.sample(years, animation)
    f.animating = !!animation
    f.history = r.history
    const segment = r.at(f.years)
    f.sceneModel = segment.model
    f.ground = segment.config.ground
    if (f.masonry) return f
    if (r.material === 'birch') f.birchExposure ??= birchExposure(r, f.years)
    f.fractures = fractureState(r, f, review?.duration ? null : review)
    let beds = specimenBeds.get(r.history)
    if (!beds) specimenBeds.set(r.history, (beds = [createBed(), createBed()]))
    updateDeposits(r, f, beds[0] === old?.depositBed ? beds[1] : beds[0], old)
    if (review?.focus && review.run === r) {
      stage.focusBreak(review, f.fractures.poses[review.child])
      review.focus = false
    }
    return f
  })
  if (background) {
    const expected = review
    const { mode, cut, depth } = expectedView
    mesher.prepare(next, view, (geometry) => {
      if (
        key !== revision ||
        review !== expected ||
        (!review && !direction) ||
        mode !== view.mode ||
        cut !== view.cut ||
        depth !== view.depth ||
        next.length !== runs.length ||
        next.some((f, i) => f.history !== runs[i].history)
      )
        return false
      present(next, geometry)
      return true
    })
  } else present(next, null)
}
function present(next, geometry) {
  if (review) review.ready = true
  frames = next
  const shown = next[0].years
  frames.forEach((f, i) => {
    const r = runs[i],
      c = r.at(shown).config
    stage.setFrame(i, f, c, { ...view, replay: !!review }, geometry?.[i])
    // The first wall frame establishes its default orbit in setFrame.
    // Focus only afterwards, including when opening a direct replay link.
    if (f.masonry && review?.focus && review.run === r) {
      stage.focusMasonry(review, f.masonry)
      review.focus = false
    }
    if (runs.length > 1) {
      const b = $('tile' + i)
      b.firstChild.textContent =
        letters[i] +
        ' · ' +
        (isMasonry(r.material)
          ? (mixed() && r.material === 'wall' ? 'Стена · ' : '') +
            specimenName(r, runs) +
            (runs.some((a) => a.at(shown).config.id !== c.id) ? ' · ' + nameOf(c) : '')
          : (mixed() ? materials[r.material].short + ' · ' : '') + nameOf(c)) +
        (runs.some((a) => a.seed !== r.seed) ? ' №' + r.seed : '')
      b.lastChild.textContent = num(f.weather.temp) + ' °C  ·  Потеря ' + lossLabel(r.material, f.stats.loss)
    }
  })
  const f = frames[selected],
    w = f.weather,
    c = current().at(shown).config
  $('breaks').hidden = !!review || view.cut !== 'none' || view.mode !== 'natural'
  if (view.cut !== 'none') setText('mm', num(dimensions(f)[view.cut] * view.depth, 1) + ' мм')
  if (view.mode === 'dilation') setText('delta', lengthLabel(f.stats) + ' от +20 °C')
  const sym =
    w.rain > 0.01
      ? 'rain'
      : w.snow > 0.01
        ? 'snow'
        : w.light < 0.24
          ? 'moon'
          : w.sun > 0.56
            ? 'sun'
            : w.sun > 0.12
              ? 'cloudsun'
              : 'cloud'
  if (sym !== prevSky) {
    $('sky').innerHTML = icon(sym)
    prevSky = sym
  }
  setText('degrees', (Math.round(w.temp) > 0 ? '+' : '') + num(w.temp) + ' °C')
  setText('region', nameOf(c))
  setText(
    'specimen',
    f.material === 'wall'
      ? '1,03 × 0,44 м · ' + (current().assembly.mortar === 'lime' ? 'известь' : 'цемент')
      : (f.masonry ? assemblyLabel(current()) + ' · № ' : 'Образец № ') + current().seed,
  )
  const note =
    f.stats.loss === 1
      ? f.masonry
        ? f.stats.rubble
          ? (f.material === 'wall' ? 'Кладка распалась' : 'Кирпич разрушен') +
            ' · на участке ' +
            num(f.stats.rubble.kg + f.stats.rubble.buried, 1) +
            ' кг'
          : 'Материал разрушен'
        : f.sediment.totals.soil > 0.001 && f.sediment.totals.removed > 0.999
          ? f.material === 'birch'
            ? 'В грунте остался перегной'
            : f.material === 'steel'
              ? 'В грунте остались оксиды'
              : 'Крошка смешалась с грунтом'
          : f.sediment.totals.removed > 0.999
            ? 'Видимый остаток рассеялся'
            : f.material === 'steel'
              ? 'Металл исчерпан'
              : 'Твёрдые фрагменты разрушились'
      : shown >= 1000
        ? 'Долгосрочная экстраполяция'
        : ''
  $('status').hidden = !note
  setText('status', note)
  $('climate').title = nameOf(c) + ' · ' + grounds[c.ground] + ' · Настроить климат'
  if (drawer === 'stats') readings(f)
  if (probe) updateProbe(f)
}
function openTrack(width, height) {
  const film = stage.beginFilm(width, height)
  const saved = { years, review, view, sceneTime }
  filming = true
  revision++
  let previous
  return {
    draw({ age, event, fraction, pose, season, dt }) {
      years = age
      review = event ? { ...event, fraction, run: current(), ready: true } : null
      if (event || previous !== age || dirty) paint()
      previous = event ? undefined : age
      const canvas = film.shoot(dt, season, pose)
      return { canvas, areas: stage.areas }
    },
    restore() {
      ;({ years, review, view, sceneTime } = saved)
      filming = false
      film.restore()
      lastPaint = null
      dirty = true
      tiles()
      timeSettings()
      $('play').innerHTML = icon('play')
      $('motion').hidden = !review
      if (review) {
        setText('motion-label', review.name)
        replayUI()
      }
    },
  }
}
function animate(now) {
  if (filming || document.hidden || loading || newDialog.open) {
    requestAnimationFrame(animate)
    return
  }
  const delta = lastPaint === null ? 0 : Math.min(0.18, Math.max(0, now - lastPaint) / 1000)
  lastPaint = now
  if (review) replayStep(Math.min(0.055, delta))
  else if (direction) {
    const progress = clock.step(delta)
    sceneTime = progress.scene
    // At high time compression many calendar dates pass during one frame.
    // Sample the latest state instead of queuing intermediate years. Wind,
    // camera and each 600 ms physical replay still run on every display frame.
    const period = rates[rate][0] >= 100 ? 85 : sceneTime ? 0 : 45
    if (now - lastSample >= period && !mesher.busy) {
      const next = progress.date
      if (next !== years) {
        advanceTo(next)
        lastSample = now
      }
    }
    if (!review && ((direction < 0 && progress.date <= 0) || (direction > 0 && progress.date >= MAX_YEARS))) {
      seek(progress.date)
    }
  }
  if (dirty) paint()
  // Wall time drives vegetation and particles independently of sample time,
  // the audio control, and the number of completed mesh jobs.
  const season = review ? null : sceneTime
  if (stage.dirty || stage.moving || season) stage.render(Math.min(0.05, delta), season)
  if (sound && now - lastAudio >= 35 && frames[selected]) {
    lastAudio = now
    updateSound(true, stage.weatherAt(selected) ?? frames[selected].weather)
  }
  requestAnimationFrame(animate)
}
async function start() {
  try {
    stage = createStage($('world'), tap, clearProbe)
    await prepareAssemblies()
    controls()
    if (Number.isFinite(startAge) && startAge > 0) jump(Math.min(startAge, MAX_YEARS))
    rebuild()
    const section = query.get('cut')
    if (['x', 'y', 'z'].includes(section)) {
      const depth = Number(query.get('depth'))
      if (depth > 0 && depth <= 100) {
        $('depth').value = String(depth)
        view.depth = $('depth').valueAsNumber / 100
      }
      cut(section)
    }
    const demo = query.get('event')
    if (demo && isMasonry(current().material)) {
      const options = fractureEvents(current()).filter((e) =>
        demo === 'impact'
          ? e.kind === 'brick' && e.hits && (e.broken || e.secondary)
          : demo === 'erosion'
            ? e.kind === 'brick' && e.spalls
            : demo === 'collapse'
              ? e.kind === 'brick'
              : demo === 'peel' && e.kind === 'plaster',
      )
      const pick = options.sort((a, b) =>
        demo === 'peel'
          ? Number(b.face === 'front') - Number(a.face === 'front')
          : demo === 'impact'
            ? Number(!!(b.broken && b.secondary)) - Number(!!(a.broken && a.secondary)) || b.travel - a.travel
            : b.travel - a.travel,
      )[0]
      if (pick) replayMoment(pick)
    }
    paint()
    stage.render(0)
    hide('boot')
    // After the English splash, in-session progress follows the UI language.
    $('boot').removeAttribute('lang')
    $('boot').firstChild.textContent = 'Энтропия'
    requestAnimationFrame(animate)
  } catch (e) {
    console.error(e)
    $('boot').removeAttribute('lang')
    $('boot').firstChild.textContent = 'Энтропия'
    $('boot').lastChild.textContent =
      'Не удалось открыть сцену. Для кладки также нужна поддержка WebAssembly. ' + e.message
  }
}
installLanguages()
start()
