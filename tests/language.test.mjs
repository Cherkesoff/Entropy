import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseLanguage, inEnglish } from '../src/i18n.js'
import { english } from '../src/english.js'
import { materials, modes, params, axes, grounds, limits, rates, asYears, stamp } from '../src/experiment.js'
import { presets } from '../src/model.js'

test('Явный выбор языка важнее каталога и браузера', () => {
  assert.equal(chooseLanguage('en', 'ru', 'ru', 'ru-RU'), 'en')
  assert.equal(chooseLanguage(null, 'ru', 'en', 'en-GB'), 'ru')
  assert.equal(chooseLanguage(null, null, 'ru', 'en'), 'ru')
  assert.equal(chooseLanguage(null, null, null, 'ru-KZ'), 'ru')
  assert.equal(chooseLanguage(null, null, null, 'de-DE'), 'en')
})
test('Меню, шкала времени, климат и все надписи имеют английский вариант', () => {
  const labels = [
    ...Object.values(materials).flatMap(Object.values),
    ...Object.values(modes),
    ...Object.values(grounds),
    ...Object.values(axes),
    ...Object.values(params).flatMap((p) => p.slice(0, 2)),
    ...limits.map((a) => a[1]),
    ...rates.map((a) => a[1]),
    ...presets.map((p) => p.name),
    ...Array.from({ length: 12 }, (_, i) => stamp(i / 12).day),
  ]
  for (const label of labels) assert.doesNotMatch(inEnglish(label), /[а-яё]/i, label)
  for (const [key, value] of Object.entries(english)) {
    assert.doesNotMatch(value, /[а-яё]/i, key)
    assert.ok(inEnglish(key).length > 0, key)
  }
  assert.equal(inEnglish(asYears(21)), '21 years')
  assert.equal(inEnglish(asYears(1)), '1 year')
  assert.equal(inEnglish(asYears(50000)), '50,000 years')
  assert.equal(inEnglish('Скол левого угла'), 'Left corner chip')
  assert.equal(inEnglish('1,03 × 0,44 м · известь'), '1.03 × 0.44 m · lime')
  assert.equal(inEnglish('Осадки · 1 800 мм/год'), 'Precipitation · 1,800 mm/year')
})

test('До запуска JavaScript заставка уже на английском', () => {
  const page = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8')
  const splash = page.match(/<div id="boot"[^>]*>.*?<\/div>/s)?.[0]
  assert.match(splash, /lang="en"/)
  assert.match(splash, /Entropy/)
  assert.doesNotMatch(splash, /[а-яё]/i)
})
