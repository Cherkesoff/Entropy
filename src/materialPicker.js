import { materials } from './experiment.js'

// Same size specimens. Keep the end and grain direction
// consistent with the world camera.
const blocks = {
  concrete: `<path fill="#d2d0c4" d="M5 18 35 5l53 12-29 15z"/>
    <path fill="#a6a6a0" d="M5 18v15l54 15V32z"/><path fill="#727676" d="M59 32v16l29-16V17z"/>
    <path fill="none" stroke="#edefe9" stroke-width="1" d="M6 19l53 14 28-15"/>
    <path fill="#666a68" d="m19 26 3-1 2 3-2 2-3-1zm26 9 2-1 2 3-4 1zm1-23 3 2-2 2-3-1zm29 18 3-2 2 1-3 3z"/>
    <path d="M15 27h.1M55 22h.1M41 19h.1M31 17h.1M36 28h.1M65 19h.1M15 17h.1M52 39h.1M29 36h.1M10 26h.1M72 26h.1M63 40h.1" stroke="#525754" stroke-linecap="round" stroke-width="1.6"/>
    <path d="M11 30h.1M24 16h.1M38 35h.1M65 34h.1M82 28h.1M27 29h.1M49 22h.1" stroke="#f0ebdc" stroke-linecap="round" stroke-width="2.2"/>`,
  wall: `<path fill="#e69a69" d="m8 8 11-5 67 6-10 5z"/>
    <path fill="#8f4028" d="M76 14l10-5v31l-10 7z"/>
    <path fill="#bd5c3a" d="M8 8l68 6v33L8 40z"/>
    <g transform="matrix(1 .091 0 1 8 8)">
    <path fill="#d2794b" d="M17 0h17v8H17zM0 16h17v8H0zM43 24h17v8H43z"/>
    <path d="M0 8h68M0 16h68M0 24h68M17 0v8m17-8v8m17-8v8M17 16v8m17-8v8m17-8v8M8 8v8m17-8v8m17-8v8m17-8v8M8 24v8m17-8v8m17-8v8m17-8v8" stroke="#e7d3b1" stroke-width="1.45" fill="none"/></g>
    <path stroke="#b09a81" d="m76 22 10-5m-10 13 10-5m-10 13 10-5"/>`,
  plastered: `<path fill="#d07a4d" d="M5 18 35 5l53 12-29 15z"/>
    <path fill="#b85635" d="M5 18v15l54 15V32z"/><path fill="#97492b" d="M59 32v16l29-16V17z"/>
    <path fill="#f3e7d3" d="M4 17 35 4l51 11-15 5-7-2-4 4-9 2-2 4z"/>
    <path fill="#d1c6b3" d="M4 17v17l22 6 3-3 11 2 2-6 7-5z"/>
    <path d="m29 37-3-6 2-3-5-6" fill="none" stroke="#837767"/>
    <path fill="#a79b86" d="m71 20 17-5v16l-6-2-3-7z"/>`,
  steel: `<defs>
    <linearGradient id="rolledTop" x2="1" y2=".23">
      <stop stop-color="#8294a8"/><stop offset=".34" stop-color="#c1d0df"/><stop offset=".63" stop-color="#f6fbff"/><stop offset="1" stop-color="#92a5ba"/>
    </linearGradient>
    <linearGradient id="rolledSide" x2=".28" y2="1"><stop stop-color="#475564"/><stop offset=".58" stop-color="#8494a2"/><stop offset="1" stop-color="#526371"/></linearGradient>
    </defs>
    <path fill="url(#rolledTop)" d="M5 18 35 5l53 12-29 15z"/>
    <path fill="url(#rolledSide)" d="M5 18v15l54 15V32z"/>
    <path fill="#43505d" d="M59 32v16l29-16V17z"/>
    <path stroke="#eef8ff" stroke-width="1.1" d="M5 18l54 14 29-15M59 32v16" fill="none"/>
    <path stroke="#dce8f9" stroke-width=".6" opacity=".58" d="M8 23l24 6M16 28l39 10M32 36l22 6M67 32l18-10M62 42l14-8"/>
    <path stroke="#62778a" stroke-width=".5" opacity=".5" d="M17 15l39 10M35 9l42 10M29 15l16 4"/>`,
  birch: `<path fill="#f3d9ac" d="M5 18 35 5l53 12-29 15z"/>
    <path fill="#d9b786" d="M5 18v15l54 15V32z"/>
    <path fill="#aa8050" d="M59 32v16l29-16V17z"/>
    <g fill="none" stroke="#996739" stroke-width=".92" opacity=".66">
      <path d="M13 16c10 1 17 6 29 6s16 5 21 6M22 12c12 6 27 3 49 12M29 9c16 3 20 2 32 7 9 4 14 2 18 4M9 29l47 14M8 22c13 3 19 8 32 9s14 5 18 6"/>
      <ellipse cx="46" cy="21" rx="6" ry="1.5" transform="rotate(10 46 21)"/></g>
    <path d="M62 43q12-19 23-12m-22-2q10-8 22-6M68 42q8-11 13-7" stroke="#e9c891" stroke-width="1.15" fill="none"/>`,
  brick: `<path fill="#e69a69" d="M5 18 35 5l53 12-29 15z"/>
    <path fill="#bf6441" d="M5 18v15l54 15V32z"/>
    <path fill="#90432c" d="M59 32v16l29-16V17z"/>
    <path fill="none" d="M7 18.5 59 32l28-14" stroke="#efac76" stroke-width="1.1"/>
    <path d="M34 14h.1M55 22h.1M23 18h.1M70 18h.1M18 29h.1M35 32h.1M47 40h.1M71 32h.1M49 16h.1" stroke="#7e3c2b" stroke-width="2.2" stroke-linecap="round" opacity=".6"/>`,
}

export const materialChoices = (prefix) =>
  '<div class="material-options" role="group" aria-label="Материал">' +
  Object.keys(materials)
    .map(
      (id) =>
        '<button id="' +
        prefix +
        '-' +
        id +
        '" class="material-choice" type="button"><svg aria-hidden="true" viewBox="0 0 94 54">' +
        blocks[id] +
        '</svg>' +
        materials[id].short +
        '</button>',
    )
    .join('') +
  '</div>'

export const materialPicker = () =>
  materialChoices('material') +
  '<div class="material-desc"><b id="dimensions"></b><p id="material-details"></p></div>' +
  '<div id="mixChoices">' +
  '<div id="jointChoice"><h3>Кладочный раствор</h3><div class="mix-options"><button id="mortar-lime">Известковый</button><button id="mortar-cement">Цементный</button></div></div>' +
  '<div id="coatChoice"><h3>Штукатурка</h3><div class="mix-options"><button id="plaster-none">Без неё</button><button id="plaster-lime">Известковая</button><button id="plaster-cement">Цементная</button></div></div></div>'

const descriptions = {
  brick: 'Полнотелый кирпич из обожжённой глины. Намокание и замерзание воды в порах влияют на прочность.',
  concrete: 'Бетон без арматуры. На сколах и в разрезе видны каменные зёрна и цементная матрица.',
  steel: 'Углеродистая сталь без покрытия. Влага, кислород и соли способствуют коррозии.',
  birch: 'Берёза повислая без коры и пропитки. На торцевом срезе видны годичные кольца.',
  wall: 'Шесть рядов кирпича с перевязкой. Толщина шва 10 мм. Штукатурка закрывает фасад.',
  plastered: 'Отдельный кирпич под слоем штукатурки. В разрезе видно границу двух материалов.',
}
export function bindMaterialPicker(initial, settings = {}) {
  const el = (id) => document.getElementById(id)
  let value = initial,
    mortar = settings.mortar ?? 'lime',
    wallCoat = initial === 'wall' ? (settings.plaster ?? 'none') : 'none',
    singleCoat = initial === 'plastered' ? (settings.plaster ?? 'lime') : 'lime'
  const plaster = () => (value === 'wall' ? wallCoat : singleCoat)
  const mixes = ['lime', 'cement']
  function redraw() {
    const wall = value === 'wall',
      single = value === 'plastered'
    for (const id in materials) el('material-' + id).setAttribute('aria-pressed', String(value === id))
    el('dimensions').textContent = wall ? '1 030 × 120 × 440 мм' : '250 × 120 × 65 мм'
    el('material-details').textContent = descriptions[value]
    el('jointChoice').hidden = !wall
    el('coatChoice').hidden = !(single || wall)
    el('plaster-none').hidden = !wall
    for (const mix of mixes) el('mortar-' + mix).setAttribute('aria-pressed', String(mortar === mix))
    for (const mix of ['none', ...mixes])
      el('plaster-' + mix).setAttribute('aria-pressed', String(plaster() === mix))
  }
  for (const name in materials)
    el('material-' + name).onclick = () => {
      value = name
      redraw()
    }
  for (const mix of mixes)
    el('mortar-' + mix).onclick = () => {
      mortar = mix
      redraw()
    }
  for (const mix of ['none', ...mixes])
    el('plaster-' + mix).onclick = () => {
      if (value === 'wall') wallCoat = mix
      else singleCoat = mix
      redraw()
    }
  redraw()
  return () => ({ material: value, mortar, plaster: plaster() })
}
