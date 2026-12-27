import { filmPlan, resolution } from './filmPlan.js'
import { encoder, videoSupport } from './videoEncoder.js'
import { stamp, MAX_YEARS } from './experiment.js'
import { display } from './i18n.js'

const el = (id) => document.getElementById(id)
const tr = (en, ru) => (document.documentElement.lang === 'en' ? en : ru)
const button = (id, text) => '<button type="button" id="' + id + '">' + text + '</button>'
const select = (id, label, options, value) =>
  '<label>' +
  label +
  '<select id="' +
  id +
  '">' +
  options
    .map(([k, v]) => '<option value="' + k + '"' + (value === k ? ' selected' : '') + '>' + v + '</option>')
    .join('') +
  '</select></label>'
const input = (id, title, v) =>
  '<label>' +
  title +
  '<input id="' +
  id +
  '" type="number" step="any" min="0" max="' +
  MAX_YEARS +
  '" required value="' +
  v +
  '"></label>'

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

// Render the live, local interface at the target aspect ratio, with its inline
// fonts and vector icons. No page capture permission and no external requests.
async function interfaceImage(ctx, width, height, areas) {
  await Promise.resolve()
  const w = height > width ? 480 : 1366
  const h = Math.round((height * w) / width)
  const root = document.createElement('div')
  const style = document.createElement('style')
  style.textContent =
    document.querySelector('style').textContent.replaceAll(':root', '.capture') +
    '.capture{font:600 14px/1.45 Manrope,Arial,sans-serif;color:#fcfaf2} #message,#popover,#panel,#probe{display:none!important} #interface,#shade{position:absolute;} *{animation:none!important;transition:none!important}'
  root.className = 'capture'
  const controls = el('interface').cloneNode(true)
  controls
    .querySelectorAll('input[type="range"]')
    .forEach((node) => node.setAttribute('value', el(node.id)?.value || 0))
  controls.querySelectorAll('.tile').forEach((tile, i) => {
    const a = areas[i]
    if (!a) return
    Object.assign(tile.style, {
      left: (a.x / width) * 100 + '%',
      top: (a.y / height) * 100 + '%',
      width: (a.w / width) * 100 + '%',
      height: (a.h / height) * 100 + '%',
      paddingTop: a.y ? '6px' : '90px',
    })
  })
  root.append(style, el('shade').cloneNode(true), controls)
  const markup = new XMLSerializer().serializeToString(root)
  const img = new Image()
  img.src =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        w +
        '" height="' +
        h +
        '"><foreignObject width="100%" height="100%">' +
        markup +
        '</foreignObject></svg>',
    )
  await img.decode()
  ctx.drawImage(img, 0, 0, width, height)
}

function badge(ctx, text, x, y, size, align = 'left') {
  ctx.font = '800 ' + size + 'px Manrope, sans-serif'
  const width = ctx.measureText(text).width + size * 1.4
  if (align === 'right') x -= width
  ctx.fillStyle = '#101b15e8'
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(x, y, width, size * 2, size * 0.52)
  else ctx.rect(x, y, width, size * 2)
  ctx.fill()
  ctx.fillStyle = '#ffd079'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + size * 0.7, y + size * 0.97)
}

export async function renderFilm(options, trackFactory, events, controls, signal, progress) {
  const { width, height, fps, overlay, format, mode, from, to } = options
  const { frame, count } = filmPlan(options, events)
  const canvas = makeCanvas(width, height)
  const ctx = canvas.getContext('2d', { alpha: false })
  const size = Math.round(Math.min(width, height) / 23)
  const first = mode === 'cinema' ? makeCanvas(width, height) : null
  let track, writer, wake
  try {
    try {
      wake = await navigator.wakeLock?.request('screen')
    } catch {}
    writer = await encoder(canvas, format, fps)
    track = trackFactory(width, height)
    let last = 0
    for (let i = 0; i < count; i++) {
      if (signal.aborted) return
      const step = frame(i)
      const { canvas: world, areas } = track.draw(step)
      ctx.drawImage(world, 0, 0)
      if (i === 0 && first) first.getContext('2d').drawImage(canvas, 0, 0)
      if (step.compare) {
        const x = step.compare * width * 0.5
        ctx.drawImage(first, 0, 0, x, height, 0, 0, x, height)
        ctx.fillStyle = '#ffcf74'
        ctx.fillRect(x, 0, Math.max(2, width / 540), height)
        if (overlay !== 'none') {
          if (step.compare > 0.78) badge(ctx, display(stamp(from).age), size * 0.55, size, size * 0.8)
          badge(ctx, display(stamp(to).age), width - size * 0.55, size, size * 0.8, 'right')
        }
      } else if (overlay === 'full') {
        controls(step, options, i)
        await interfaceImage(ctx, width, height, areas)
      } else if (overlay === 'date') {
        const date = stamp(step.age)
        badge(
          ctx,
          display(
            to - from > (fps * options.seconds) / 12
              ? date.age
              : date.age + ' · ' + date.day + (to - from < 0.1 ? ' · ' + date.time : ''),
          ),
          size * 0.75,
          height - size * 2.85,
          size,
        )
      }
      await writer.add(i)
      if (performance.now() - last > 170 || i === count - 1) {
        last = performance.now()
        progress(i + 1, count, canvas)
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    const blob = await writer.finish()
    writer = null
    return blob
  } finally {
    try {
      track?.restore()
    } finally {
      canvas.width = 0
      if (first) first.width = 0
      wake?.release().catch(() => {})
      if (writer) await writer.cancel().catch(() => {})
    }
  }
}

export function videoDialog({ from, to, events, track, controls, resume }) {
  const t = tr,
    mobile = matchMedia('(pointer:coarse)').matches
  const dlg = document.createElement('dialog')
  dlg.className = 'glass'
  dlg.id = 'film'
  dlg.setAttribute('aria-labelledby', 'filmTitle')
  dlg.innerHTML =
    '<div class="filmTitle"><h2 id="filmTitle">' +
    t('Export video', 'Экспорт видео') +
    '</h2>' +
    '<button id="filmClose" aria-label="' +
    t('Close', 'Закрыть') +
    '">×</button></div>' +
    '<form id="filmForm"><div class="filmGrid">' +
    input('filmFrom', t('Start year', 'С какого года'), from) +
    input('filmTo', t('End year', 'До какого года'), to) +
    select('filmMode', t('Playback', 'Монтаж'), [
      ['cinema', t('Cinematic', 'Кино')],
      ['linear', t('Time-lapse', 'Таймлапс')],
    ]) +
    select(
      'filmSeconds',
      t('Length', 'Длительность'),
      [5, 15, 30, 60].map((s) => [s, s + t(' sec', ' сек')]),
      15,
    ) +
    select('filmShape', t('Frame', 'Кадр'), [
      ['wide', '16:9'],
      ['tall', '9:16'],
      ['square', '1:1'],
    ]) +
    select(
      'filmSize',
      t('Resolution', 'Разрешение'),
      [
        [720, '720p'],
        [1080, '1080p'],
        [2160, '4K'],
      ],
      mobile ? 720 : 1080,
    ) +
    select(
      'filmFps',
      t('Frame rate', 'Частота кадров'),
      [24, 30, 60].map((v) => [v, v + ' fps']),
      30,
    ) +
    select('filmCamera', t('Camera', 'Камера'), [
      ['orbit', t('Orbit', 'Облёт')],
      ['fixed', t('Fixed', 'Неподвижная')],
    ]) +
    select('filmOverlay', t('Overlay', 'Интерфейс'), [
      ['date', t('Date only', 'Только дата')],
      ['none', t('None', 'Скрыть')],
      ['full', t('Full interface', 'Полностью')],
    ]) +
    select('filmFormat', t('Format', 'Формат'), []) +
    '</div>' +
    '<p id="filmHint"></p><b id="filmSpec"></b><button class="filmPrimary" id="filmGo" disabled>' +
    t('Render video', 'Создать видео') +
    '</button></form>' +
    '<section id="filmWait" hidden><canvas width="360" height="202"></canvas><progress max="1" value="0"></progress><b></b><p>' +
    t('Keep this tab open and the screen on.', 'Оставьте вкладку открытой и экран включённым.') +
    '</p>' +
    button('filmStop', t('Cancel', 'Отмена')) +
    '</section>' +
    '<section id="filmDone" hidden><video controls playsinline></video><a class="filmPrimary" download></a>' +
    button('filmShare', t('Share', 'Поделиться')) +
    button('filmAgain', t('Back to settings', 'К настройкам')) +
    '</section>' +
    '<p role="status" id="filmError" hidden></p>'
  document.body.append(dlg)
  const form = el('filmForm'),
    go = el('filmGo'),
    wait = el('filmWait'),
    done = el('filmDone'),
    msg = el('filmError')
  const format = el('filmFormat'),
    video = done.querySelector('video')
  let url,
    controller,
    choices = [],
    generation = 0
  const value = (key) => el('film' + key).value
  const options = () => ({
    ...resolution(+value('Size'), value('Shape')),
    fps: +value('Fps'),
    seconds: +value('Seconds'),
    mode: value('Mode'),
    camera: value('Camera'),
    overlay: value('Overlay'),
    from: +value('From'),
    to: +value('To'),
    format: choices[+format.value],
  })
  function error(message) {
    msg.textContent = message
    msg.hidden = !message
  }
  function info() {
    const o = options()
    const n = events.filter((e) => e.years > o.from && e.years < o.to).length
    el('filmHint').textContent =
      (o.mode === 'cinema'
        ? (n ? t('Replays of key events. ', 'Повторы ключевых разрушений. ') : '') +
          t('Before and after at the end. ', 'В конце сравнение до и после. ')
        : '') + t('Silent video, rendered on this device.', 'Видео без звука. Расчёт на этом устройстве.')
    el('filmSpec').textContent =
      o.width +
      ' × ' +
      o.height +
      (o.format ? '  ·  ≈ ' + Math.ceil((o.format.bitrate * o.seconds) / 8e6) + t(' MB', ' МБ') : '')
    const valid =
      value('From') !== '' && value('To') !== '' && o.from < o.to && o.from >= 0 && o.to <= MAX_YEARS
    go.disabled = !valid || !o.format
    if (!valid)
      error(t('End year must be later than start year.', 'Конечный год должен быть позже начального.'))
    else if (!o.format)
      error(
        t(
          'Encoder unavailable. Try 720p, 24 fps or a different browser.',
          'Кодировщик недоступен. Попробуйте 720p, 24 fps или другой браузер.',
        ),
      )
    else if (o.format.type)
      error(
        t(
          'Live capture only. Frame rate and duration may vary.',
          'Доступна запись в реальном времени. Частота кадров и длина могут отличаться.',
        ),
      )
    else error('')
  }
  async function check() {
    const id = ++generation
    const prefer = choices[+format.value]?.format
    choices = []
    go.disabled = true
    format.disabled = true
    const supported = await videoSupport(options()).catch(() => [])
    if (id !== generation || !dlg.open) return
    choices = supported
    format.replaceChildren(
      ...choices.map((v, i) => new Option(v.format.toUpperCase(), i, false, v.format === prefer)),
    )
    format.disabled = choices.length < 2
    info()
  }
  form.oninput = (e) => {
    if (['filmSize', 'filmShape', 'filmFps'].includes(e.target.id)) check()
    else info()
  }
  function clear() {
    video.pause()
    video.removeAttribute('src')
    video.load()
    if (url) URL.revokeObjectURL(url)
    el('filmShare').onclick = null
    url = null
  }
  function cancel() {
    controller?.abort()
    el('filmStop').disabled = true
  }
  dlg.oncancel = (e) => {
    if (controller) {
      e.preventDefault()
      cancel()
    }
  }
  el('filmClose').onclick = () => (controller ? cancel() : dlg.close())
  el('filmStop').onclick = cancel
  el('filmAgain').onclick = () => {
    clear()
    done.hidden = true
    form.hidden = false
    info()
  }
  dlg.onclose = () => {
    clear()
    dlg.remove()
    resume()
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (go.disabled || controller) return
    const o = options()
    controller = new AbortController()
    const signal = controller.signal
    error('')
    form.hidden = true
    el('filmStop').disabled = false
    wait.hidden = false
    const preview = wait.querySelector('canvas')
    preview.width = 360
    preview.height = Math.round((360 * o.height) / o.width)
    wait.querySelector('progress').value = 0
    wait.querySelector('b').textContent = t('Preparing scene…', 'Готовим сцену…')
    const start = performance.now()
    try {
      await new Promise((r) => setTimeout(r, 40))
      const blob = await renderFilm(o, track, events, controls, signal, (i, n, canvas) => {
        preview.getContext('2d').drawImage(canvas, 0, 0, preview.width, preview.height)
        wait.querySelector('progress').value = i / n
        const eta = Math.ceil((((performance.now() - start) / 1000) * (n - i)) / i)
        wait.querySelector('b').textContent =
          Math.floor((i / n) * 100) +
          '%  ·  ' +
          i +
          ' / ' +
          n +
          (i > 10 ? '  ·  ~' + eta + t(' s', ' с') : '')
      })
      if (signal.aborted) return
      const name = 'Entropy-' + o.from + '-' + o.to + '.' + o.format.format
      url = URL.createObjectURL(blob)
      video.src = url
      const link = done.querySelector('a')
      link.href = url
      link.download = name
      link.textContent =
        t('Save video', 'Сохранить видео') + '  ·  ' + (blob.size / 1e6).toFixed(1) + t(' MB', ' МБ')
      const share = el('filmShare')
      share.hidden = true
      if (navigator.canShare && navigator.share) {
        try {
          const files = [new File([blob], name, { type: blob.type })]
          share.hidden = !navigator.canShare({ files })
          share.onclick = () =>
            navigator.share({ files }).catch((e) => {
              if (e.name !== 'AbortError') error(e.message)
            })
        } catch {
          /* Download remains available without native file sharing. */
        }
      }
      done.hidden = false
    } catch (e) {
      console.error(e)
      error(
        t(
          'Could not render. Try 720p or date only. ',
          'Не удалось создать видео. Попробуйте 720p или только дату. ',
        ) + e.message,
      )
    } finally {
      controller = null
      wait.hidden = true
      form.hidden = !done.hidden
    }
  }
  dlg.showModal()
  check()
}
