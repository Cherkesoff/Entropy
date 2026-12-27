import { grainStructure } from './grains.js'
import { weakestCut } from './faults.js'
import { MAX_YEARS } from './experiment.js'
import { birchCohesion, birchDryDensity } from './birchModel.js'
import { litter, woodContact } from './birchLitter.js'

// Upper bound on grain IDs in grains.js. The stopping condition below is
// exhaustion of the actual contact graph, not a budget for animation clips.
export const MAX_PARTS = 320
const cache = new WeakMap()
const N = 15600
function pseudo(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function material(run) {
  const seed = run.seed,
    rng = pseudo(seed ^ 0xb47c)
  const wood = run.material === 'birch'
  const cast = run.material === 'concrete'
  const { pattern, centers, sizes, edges } = grainStructure(seed, run.material)
  const { phi, resistance, multiplier, aggregate, itz } = run.at(0).model.material()
  const nominal = cast ? 0.13 : wood ? 0.6 : 0.23
  const count = centers.length,
    weak = new Float64Array(count)
  for (let i = 0; i < N; i++)
    weak[pattern[i]] +=
      ((phi[i] - nominal) * (cast ? 4.5 : wood ? 3.4 : 7) + (resistance[i] - 1)) / sizes[pattern[i]]
  const scattering = 0.4 + 0.75 * rng()
  const bed = [rng() - 0.5, rng() - 0.5, rng() - 0.5],
    len = Math.hypot(...bed) || 1
  const thickness = 0.55 + 0.65 * rng()
  const sensitivity = 0.4 + 0.53 * rng()
  const dilation = (0.0016 + 0.0078 * rng()) * Math.sqrt(thickness)
  const mismatch = 0.45 + 1.14 * rng()
  const grains = centers.map((_, i) => Math.exp(-weak[i] * 1.8 + scattering * (rng() - 0.5)))
  const links = edges.map(({ a, b, faces }) => {
    const dx = centers[b][0] - centers[a][0],
      dy = centers[b][1] - centers[a][1],
      dz = centers[b][2] - centers[a][2]
    const d = Math.hypot(dx, dy, dz),
      normal = [dx / d, dy / d, dz / d]
    const alignment = Math.abs((dx * bed[0] + dy * bed[1] + dz * bed[2]) / (d * len))
    const bond =
      Math.exp((rng() - 0.5) * scattering * 2.7) *
      Math.sqrt(grains[a] * grains[b]) *
      (cast ? 1 : 1 - 0.46 * alignment ** 2)
    if (cast) {
      // Fracture through a mineral inclusion costs more than separation along
      // its mortar interface. Count the actual faces crossing both phases.
      let section = 0
      for (const face of faces) {
        const i = Math.floor(face / 3),
          axis = face % 3
        const j = i + (axis === 0 ? 1 : axis === 1 ? 50 : 650)
        const core = Math.min(aggregate[i], aggregate[j])
        const boundary = Math.max(itz[i], itz[j], Math.abs(aggregate[i] - aggregate[j]))
        section += 1 + 1.15 * core - 0.43 * boundary
      }
      return { a, b, faces, normal, capacity: thickness * section * bond }
    }
    if (!wood) return { a, b, faces, normal, capacity: thickness * faces.length * bond }
    // Cutting the fibres costs more than splitting adjacent bundles apart.
    // Count actual contacting faces along each axis (elongated cells have
    // centroids far apart even when their interface is longitudinal).
    const net = [0, 0, 0]
    let cross = 0
    for (const face of faces) {
      const axis = face % 3
      net[axis] += pattern[Math.floor(face / 3)] === a ? 1 : -1
      if (axis === 0) cross++
    }
    const magnitude = Math.hypot(...net)
    return {
      a,
      b,
      faces,
      normal: magnitude ? net.map((v) => v / magnitude) : normal,
      capacity: thickness * bond * (0.84 * faces.length + 4.4 * cross),
    }
  })
  const woodCells = wood ? Array.from({ length: count }, () => []) : null
  if (wood) for (let i = 0; i < N; i++) woodCells[pattern[i]].push(i)
  let prior
  const climates = run.history.map(({ model, start, dose }) => {
    const year = model.dose(1),
      rates = new Float64Array(count)
    for (let i = 0; i < N; i++)
      rates[pattern[i]] += year[i] / (sizes[pattern[i]] * multiplier[i] ** sensitivity)
    if (!wood) return { start, rates }
    // The old empirical wet dose represented a mix of swelling stress and
    // softening. Charge part of it to the contact resistance instead of
    // applying it fully as a second independent load.
    const decay = new Float64Array(count),
      previous = new Float64Array(count)
    for (let i = 0; i < N; i++) {
      const id = pattern[i]
      const rate = year.rot[i] / sizes[id]
      decay[id] += rate
      rates[id] -= (0.5 * rate) / multiplier[i] ** sensitivity
    }
    // The graph uses annual rates. Carry that same approximation across
    // a climate change without replacing part of a year by a seasonal dose.
    if (prior)
      for (let i = 0; i < count; i++) previous[i] = prior.previous[i] + (start - prior.start) * prior.decay[i]
    prior = { start, rates, decay, previous, year, dose }
    return prior
  })
  const contact = wood
    ? woodCells.map((cells) => cells.reduce((v, i) => v + woodContact(i), 0) / cells.length)
    : null
  return {
    run,
    contact,
    pattern,
    centers,
    sizes,
    count,
    links,
    climates,
    seed,
    dilation,
    mismatch,
    wood,
    woodCells,
  }
}

// Relative bond units reference the force transferred by a 25 mm² patch.
// Refresh dry weight and the surviving footprint at each separation. In
// the material frame the lowermost surviving layer bears the reactions.
function woodDemand(g, ids, links, climate, start, load) {
  const extra = litter(g.run, start)
  const dt = start - climate.start
  const live = new Uint16Array(g.count),
    contact = new Uint16Array(g.count)
  let weight = 0,
    feet = 0,
    bottom = 13
  const forcePerCell = (9.81 * birchDryDensity * 125e-9) / (0.45 * 25)
  const limit = Math.log(13) / 3
  for (const id of ids) {
    for (const i of g.woodCells[id]) {
      if ((climate.dose?.[i] ?? 0) + dt * climate.year[i] >= limit) continue
      live[id]++
      const y = Math.floor(i / 50) % 13
      if (y < bottom) {
        bottom = y
        feet = 0
        contact.fill(0)
      }
      if (y === bottom) {
        contact[id]++
        feet++
      }
    }
    weight += live[id] * forcePerCell
  }
  if (feet) for (const id of ids) load[id] += (contact[id] / feet) * weight - live[id] * forcePerCell
  for (const edge of links) {
    const { a, b } = edge
    edge.rate = (climate.decay[a] + climate.decay[b]) * 0.5
    edge.rot = (climate.previous[a] + climate.previous[b]) * 0.5 + dt * edge.rate
    const contactWeight = 0.5 * (g.contact[a] + g.contact[b])
    edge.rot += extra.dose * contactWeight
    edge.rate += extra.rate * contactWeight
  }
}
const woodCapacity = (edge, t) => edge.capacity * birchCohesion(edge.rot + edge.rate * t)

function centre(g, ids) {
  const c = [0, 0, 0]
  let mass = 0
  for (const i of ids) {
    const w = g.sizes[i]
    mass += w
    for (let k = 0; k < 3; k++) c[k] += g.centers[i][k] * w
  }
  for (let k = 0; k < 3; k++) c[k] /= mass
  return { c, mass }
}
// Two equivalent self-balanced loads: differential swelling across each
// contact and incompatibility with the material further inside the piece.
function drive(g, ids, links, vol, dose) {
  const avg = [0, 0, 0]
  const loads = [new Float64Array(g.count), new Float64Array(g.count), new Float64Array(g.count)]
  for (const i of ids) {
    const w = g.sizes[i] * dose[i]
    for (let k = 0; k < 3; k++) {
      const v =
        (g.centers[i][k] - vol.c[k]) *
        w *
        g.dilation *
        (g.wood ? (k === 0 ? 0.12 : k === 1 ? 0.83 : 1.55) : 1)
      loads[k][i] = v
      avg[k] += v
    }
  }
  for (const i of ids) for (let k = 0; k < 3; k++) loads[k][i] -= (avg[k] * g.sizes[i]) / vol.mass
  for (const { a, b, normal, faces } of links) {
    const pressure = (dose[a] + dose[b]) * faces.length * g.mismatch
    for (let k = 0; k < 3; k++) {
      const v = normal[k] * pressure * (g.wood ? (k === 0 ? 0.22 : k === 1 ? 0.84 : 1.22) : 1)
      loads[k][a] -= v
      loads[k][b] += v
    }
  }
  return loads
}
function children(g, ids, links, side) {
  // Resolve an exact tie into connected pieces, never group disjoint islands
  // into one moving body. Split off a leaf in the component adjacency tree.
  const parent = Int32Array.from({ length: g.count }, (_, i) => i)
  function root(i) {
    while (parent[i] !== i) i = parent[i]
    return i
  }
  for (const e of links) if (side[e.a] === side[e.b]) parent[root(e.a)] = root(e.b)
  const groups = new Map()
  for (const i of ids) {
    const c = root(i)
    if (!groups.has(c)) groups.set(c, [])
    groups.get(c).push(i)
  }
  const sets = [...groups.values()]
  if (sets.length === 2) return sets
  if (sets.length < 2) throw new Error('Вырожденное сечение')
  const first = root(ids[0]),
    q = [first],
    seen = new Set(q)
  for (const i of q)
    for (const e of links) {
      const a = root(e.a),
        b = root(e.b)
      if (a !== i && b !== i) continue
      const other = a === i ? b : a
      if (!seen.has(other)) {
        seen.add(other)
        q.push(other)
      }
    }
  const leaf = q.at(-1)
  return [ids.filter((i) => root(i) !== leaf), groups.get(leaf)]
}
function forecast(g, body) {
  const { ids, born, vol } = body
  if (ids.length < 2) return null
  const membership = new Uint8Array(g.count)
  for (const i of ids) membership[i] = 1
  const links = g.links.filter((e) => membership[e.a] && membership[e.b])
  const initial = body.inherited.slice()
  for (let j = 0; j < g.climates.length; j++) {
    const climate = g.climates[j],
      start = Math.max(born, climate.start),
      end = g.climates[j + 1]?.start ?? MAX_YEARS
    if (start >= end) continue
    const loads = drive(g, ids, links, vol, initial),
      slopes = drive(g, ids, links, vol, climate.rates)
    if (g.wood) woodDemand(g, ids, links, climate, start, loads[1])
    let best = MAX_YEARS,
      section = null,
      axis = 0
    for (let k = 0; k < 3; k++) {
      const trial = weakestCut(g.count, links, loads[k], slopes[k], best, g.wood ? woodCapacity : null)
      if (trial && trial.time < best) {
        best = trial.time
        section = trial.side
        axis = k
      }
    }
    if (section) {
      const crossed = links.filter((e) => section[e.a] !== section[e.b])
      const paths = g.wood ? crossed.map((e) => ({ ...e })) : crossed
      let q0 = 0,
        qd = 0,
        total = 0
      for (const i of ids)
        if (section[i]) {
          q0 += loads[axis][i]
          qd += slopes[axis][i]
        }
      for (const edge of paths) total += edge.capacity
      body.faces.push({
        start,
        end,
        paths,
        base: q0 / total,
        rate: qd / total,
        total,
        side: g.wood ? section : null,
      })
    }
    if (section && start + best < end) {
      for (const i of ids) initial[i] += best * climate.rates[i]
      let [retained, freed] = children(g, ids, links, section)
      let mainVolume = centre(g, retained),
        freeVolume = centre(g, freed)
      if (mainVolume.mass < freeVolume.mass) {
        ;[retained, freed] = [freed, retained]
        ;[mainVolume, freeVolume] = [freeVolume, mainVolume]
      }
      const rel = freeVolume.mass / vol.mass
      const next = (ids, volume) => {
        const inherited = initial.slice()
        // Partial stress relaxation after separation, greatest for small flakes.
        for (const i of ids) inherited[i] *= 0.24 + (0.39 * volume.mass) / vol.mass
        return { ids, vol: volume, born: start + best, inherited, faces: [] }
      }
      const child = next(freed, freeVolume),
        main = next(retained, mainVolume)
      const cutCentre = [0, 0, 0],
        normal = [0, 0, 0]
      const released = new Set(freed)
      let area = 0
      for (const e of links)
        if (released.has(e.a) !== released.has(e.b)) {
          for (let k = 0; k < 3; k++) normal[k] += e.normal[k] * e.faces.length * (released.has(e.a) ? -1 : 1)
          for (const face of e.faces) {
            const i = Math.floor(face / 3)
            cutCentre[0] += 5 * (i % 50) - 122.5
            cutCentre[1] += 5 * (((i / 50) | 0) % 13) + 2.5
            cutCentre[2] += 5 * ((i / 650) | 0) - 57.5
            cutCentre[face % 3] += 2.5
            area++
          }
        }
      const len = Math.hypot(...normal) || 1
      return {
        years: start + best,
        main,
        child,
        rel,
        normal: normal.map((v) => v / len),
        point: cutCentre.map((v) => v / area),
      }
    }
    for (const i of ids) initial[i] += (end - start) * climate.rates[i]
  }
  return null
}
function describe(event, wood) {
  const [x, y, z] = event.child.vol.c
  if (wood) {
    if (event.child.vol.mass < 250) {
      if (Math.abs(x) > 98) return 'Щепа у торца'
      return y > 42 ? 'Отделение верхней щепы' : y < 19 ? 'Щепа у основания' : 'Отделение щепы'
    }
    if (Math.abs(event.normal[0]) > 0.67) return 'Поперечный излом'
    return Math.abs(event.normal[1]) > 0.72 ? 'Расслоение древесины' : 'Продольный раскол'
  }
  if (event.rel > 0.27) return event.mass > N * 0.75 ? 'Сквозной раскол' : 'Раскол фрагмента'
  if (event.rel > 0.12) return event.mass > N * 0.6 ? 'Крупный скол' : 'Разлом фрагмента'
  const along = Math.abs(x) / 125,
    across = Math.abs(z) / 60
  if (along > 0.67 && across > 0.52) return 'Скол ' + (x > 0 ? 'правого' : 'левого') + ' угла'
  if (across > 0.6) return 'Скол ' + (z > 0 ? 'передней' : 'задней') + ' грани'
  if (along > 0.7) return 'Скол ' + (x > 0 ? 'правого' : 'левого') + ' торца'
  return y < 32.5 ? 'Скол основания' : 'Скол верхней грани'
}
function timeline(run) {
  if (cache.has(run.history)) return cache.get(run.history)
  const g = material(run)
  const ids = Array.from({ length: g.count }, (_, i) => i)
  const root = { ids, born: 0, vol: centre(g, ids), inherited: new Float64Array(g.count), faces: [] }
  const bodies = [root],
    queue = [forecast(g, root)],
    events = []
  const ownership = new Uint16Array(g.count)
  // The damage dose is monotone. One ordinal per cell reconstructs support
  // at any separation without solving the entire weather field again.
  const goneAt = new Uint16Array(N).fill(65535)
  const lostDose = Math.log(13) / 3
  const states = [{ ids: new Uint16Array(N), bodies: bodies.slice() }]
  while (bodies.length < g.count) {
    let p = -1
    for (let i = 0; i < queue.length; i++) if (queue[i] && (p < 0 || queue[i].years < queue[p].years)) p = i
    if (p < 0) break
    const e = queue[p],
      child = bodies.length
    for (const i of e.child.ids) ownership[i] = child
    e.mass = bodies[p].vol.mass
    const partition = new Uint16Array(N)
    const segment = run.at(e.years)
    const accumulated = segment.model.dose(e.years, segment.dose, segment.start)
    let visible = 0
    for (let i = 0; i < N; i++) {
      partition[i] = ownership[g.pattern[i]]
      if (accumulated[i] >= lostDose) {
        if (goneAt[i] === 65535) goneAt[i] = events.length
      } else if (partition[i] === child) visible++
    }
    const event = {
      years: e.years,
      fault: events.length,
      name: describe(e, g.wood),
      parent: p,
      child,
      visible,
      normal: e.normal,
      point: e.point,
      rel: e.rel,
      cells: e.child.vol.mass,
      ids: partition,
    }
    events.push(event)
    bodies[p] = e.main
    bodies.push(e.child)
    queue[p] = forecast(g, e.main)
    queue.push(forecast(g, e.child))
    states.push({ ids: partition, bodies: bodies.slice() })
  }
  const result = { events, states, g, goneAt, visible: events.filter((e) => e.visible >= 4) }
  cache.set(run.history, result)
  return result
}
export function fractureEvents(run) {
  if (run.material === 'steel') return []
  return timeline(run).events
}
export function visibleBreaks(run) {
  if (run.material === 'steel') return []
  return timeline(run).visible
}
export function supportLoss(run, index, loss) {
  const gone = timeline(run).goneAt
  for (let i = 0; i < N; i++) loss[i] = gone[i] <= index ? 1 : 0
}
// A cut is a candidate for separation, not an already open surface. Retain
// its two sides so the wood shader can locate the centre of a fine check.
// Visibility is a rendering approximation, never fed back into the loads.
function woodChecks(g, part, s, progress, sides, drive) {
  for (const id of part.ids) sides[id] = s.side[id] ? 1 : -1
  let area = 0,
    capacity = 0
  for (const e of s.paths) {
    area += e.faces.length
    capacity += e.capacity
  }
  const mean = capacity / area
  // A through-split can open more than a shallow flake at the same load.
  // Scale by the area relative to a longitudinal cut through the block.
  const span = Math.min(1, area / (50 * 13))
  for (const e of s.paths) {
    const resistance = e.capacity / e.faces.length
    const delay = (0.3 * resistance) / (resistance + mean)
    for (const face of e.faces) {
      const axis = face % 3
      const i = (face / 3) | 0
      const j = i + (axis === 0 ? 1 : axis === 1 ? 50 : 650)
      // Exposed end grain checks first. Delay transverse bonds that sever
      // fibres, leaving the tip attached until mechanical separation.
      const x = i % 50
      const inward = Math.min(x, 49 - x) / 24
      const opening = progress * (1 + 0.22 * span) - delay - 0.23 * inward - (axis === 0 ? 0.38 : 0)
      drive[i] = Math.max(drive[i], opening)
      drive[j] = Math.max(drive[j], opening)
    }
  }
}
// The metal is one corroding solid. Disconnected remnants are settled by
// the surface renderer, not by a brittle fracture of the original stock.
const plate = new Uint16Array(N)
export function fractureMap(run, frame, count) {
  if (run.material === 'steel') return { seed: run.seed, ids: plate, pattern: plate, cracks: null }
  const { g, states } = timeline(run)
  const state = states[count]
  const cracks = new Float32Array(3 * N)
  const sides = g.wood ? new Int8Array(g.count) : null
  const checks = g.wood
    ? { side: new Int8Array(N), drive: new Float32Array(N), colonization: frame.fields.colonization }
    : null
  for (const part of state.bodies) {
    const s = part.faces.find((row) => frame.years >= row.start && frame.years < row.end)
    if (!s) continue
    const dt = frame.years - s.start
    const strength = g.wood ? s.paths.reduce((v, e) => v + woodCapacity(e, dt), 0) / s.total : 1
    const progress = Math.min(1, Math.max(0, (s.base + dt * s.rate) / strength))
    for (const e of s.paths) for (const face of e.faces) cracks[face] = progress
    if (checks && progress > 0.4) woodChecks(g, part, s, progress, sides, checks.drive)
  }
  if (checks) for (let i = 0; i < N; i++) checks.side[i] = sides[g.pattern[i]]
  return { seed: run.seed, ids: state.ids, pattern: g.pattern, cracks, checks }
}
