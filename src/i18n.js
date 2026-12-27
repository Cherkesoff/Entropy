import { english } from './english.js'

const supported = (code) => code === 'ru' || code === 'en'
const preference = 'entropy-language'
export function chooseLanguage(query, local, portfolio, browser) {
  const first = String(browser ?? '')
    .toLowerCase()
    .split(/[-_]/)[0]
  return [query, local, portfolio, first].find(supported) ?? 'en'
}

// Match the longest phrase first. Boundaries use Cyrillic letters so
// units next to a number and dynamic event names are handled too.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const phrase = Object.keys(english)
  .sort((a, b) => b.length - a.length)
  .map(escape)
  .join('|')
const matcher = new RegExp('(^|[^А-Яа-яЁё])(' + phrase + ')(?![А-Яа-яЁё])', 'g')
export function inEnglish(value) {
  if (!value) return value
  const s = String(value)
  if (!/[А-Яа-яЁё\d]/.test(s)) return s
  // Translate before converting punctuation in formatted measurements.
  const text = s.replace(matcher, (_, prefix, key) => prefix + english[key])
  return text
    .replace(/(\d),(?=\d{1,2}(?!\d))/g, '$1.')
    .replace(/(\d)[\u00a0\u202f ](?=\d{3}(?!\d))/g, '$1,')
    .replace(/([0-9,]+) year\b/g, (_, n) => (n === '1' ? '1 year' : n + ' years'))
    .replace(/(\d) %/g, '$1%')
    .replace(/№\s*/g, 'No. ')
    .replaceAll('«', '“')
    .replaceAll('»', '”')
}

let language = 'ru'
export const display = (value) => (language === 'en' ? inEnglish(value) : value)
const originals = new WeakMap()
const attributes = ['title', 'aria-label', 'aria-valuetext', 'data-tip', 'placeholder', 'alt']

// Remember originals for the lifetime of each DOM node.
// Updating only text nodes and labels preserves input values, the WebGL
// context, the exact replay position and the open panel.
function localize(node, key) {
  const text = key === 'text'
  const current = text ? node.data : node.getAttribute(key)
  if (!current) return
  let entries = originals.get(node)
  const prior = entries?.[key]
  const source = prior?.shown === current ? prior.source : current
  const shown = display(source)
  if (!prior && shown === source) return
  if (!entries) originals.set(node, (entries = {}))
  entries[key] = { source, shown }
  if (shown === current) return
  if (text) node.data = shown
  else node.setAttribute(key, shown)
}
function walk(node) {
  if (node.nodeType === 3) {
    if (node.parentElement?.id !== 'lic') localize(node, 'text')
    return
  }
  if (node.nodeType !== 1 || node.matches('script,style,template,svg,#lic')) return
  for (const key of attributes) if (node.hasAttribute(key)) localize(node, key)
  for (const child of node.childNodes) walk(child)
}
function syncFooter() {
  let owner = document
  // Only synchronise with the same-origin portfolio host of this scene.
  try {
    if (parent !== window && parent.document.documentElement.dataset.portfolio === 'entropy' &&
        parent.document.getElementById('project') === window.frameElement) {
      owner = parent.document
      owner.documentElement.lang = language
      owner.title = document.title
      window.frameElement.title = document.title
      const u = new URL(parent.location.href)
      if (u.searchParams.has('lang') && u.searchParams.get('lang') !== language) {
        u.searchParams.set('lang', language)
        parent.history.replaceState(parent.history.state, '', u)
      }
    }
  } catch { /* Cross-origin embeds have their own navigation. */ }
  const bar = owner.querySelector('.site-scene-nav')
  if (bar && owner !== document) bar.querySelector('a').href = '/?lang=' + language
  if (!bar) return
  bar.lang = language
  const nav = bar.querySelector('[role=navigation]')
  const label = bar.querySelector('.site-scene-label')
  const title = display('Навигация по сайту')
  if (nav.getAttribute('aria-label') !== title) nav.setAttribute('aria-label', title)
  if (label.textContent !== display('К проектам')) label.textContent = display('К проектам')
}

export function installLanguages() {
  const url = new URL(location.href)
  function saved(key) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }
  const buttons = document.querySelectorAll('#languages button')
  const roots = [...document.querySelectorAll('title,#interface,#newExperience,#boot,#world')]
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') localize(record.target, record.attributeName)
      else if (record.type === 'characterData') localize(record.target, 'text')
      else for (const child of record.addedNodes) walk(child)
    }
  })
  function apply(next) {
    language = next
    document.documentElement.lang = language
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.lang === language))
    observer.disconnect()
    for (const node of roots) {
      walk(node)
      observer.observe(node, {
        subtree: true,
        characterData: true,
        childList: true,
        attributeFilter: attributes,
      })
    }
    syncFooter()
  }
  apply(
    chooseLanguage(
      url.searchParams.get('lang'),
      saved(preference),
      saved('cherkesov-language'),
      navigator.language,
    ),
  )
  document.addEventListener('DOMContentLoaded', syncFooter, { once: true })
  for (const button of buttons) {
    button.onclick = () => {
      const next = button.dataset.lang
      try {
        localStorage.setItem(preference, next)
      } catch {}
      const u = new URL(location.href)
      if (u.searchParams.has('lang')) {
        u.searchParams.set('lang', next)
        try {
          history.replaceState(history.state, '', u)
        } catch {}
      }
      apply(next)
    }
  }
}
