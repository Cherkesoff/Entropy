import * as T from 'three'
import { createNature } from './nature.js'
import { createSpecimen, scalesFor } from './brick.js'
import { createMasonryView } from './masonryView.js'
import { clamp } from './experiment.js'
import { probeOffset } from './islands.js'
import { displayWeather } from './playback.js'

const rad = Math.PI / 180
export function layout(count, w, h) {
  const phone = w <= 700 && h > w,
    controls = phone ? 204 : h < 570 ? 92 : 156,
    top = phone ? 84 : h < 570 ? 49 : 79
  if (count === 1) return [{ x: 0, y: 0, w, h, top, bottom: controls }]
  const cols = count === 2 && phone ? 1 : 2,
    rows = Math.ceil(count / cols)
  const middle = Math.round((h + top - controls) * 0.5)
  return Array.from({ length: count }, (_, i) => {
    const left = i % cols === 0,
      first = rows === 1 || i < cols,
      last = rows === 1 || i >= cols
    const x = left ? 0 : Math.floor(w / cols),
      y = first ? 0 : middle
    return {
      x,
      y,
      w: cols === 1 || (count === 3 && last) ? w : left ? Math.floor(w / 2) : Math.ceil(w / 2),
      h: last ? h - y : middle,
      top: first ? top + 35 : 36,
      bottom: last ? controls : 12,
    }
  })
}

export function createStage(canvas, onTap, requestDraw) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.outputColorSpace = T.SRGBColorSpace
  const camera = new T.PerspectiveCamera(36, 1, 0.5, 6000)
  const slots = [],
    target = new T.Vector3(),
    ray = new T.Raycaster()
  const pointers = new Map()
  let az,
    el,
    zoom,
    w,
    h,
    areas,
    number = 1,
    dirty = true,
    windTime = 0,
    previousTouch = null
  let filming = false
  function resize() {
    if (filming) return
    w = canvas.clientWidth
    h = canvas.clientHeight
    const ratio = Math.max(0.65, Math.min(devicePixelRatio, 1.7, Math.sqrt(2350000 / (w * h))))
    renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
    areas = layout(number, w, h)
    dirty = true
  }
  let wallCamera = false
  function reset() {
    az = wallCamera ? 0.36 : 0.52
    el = wallCamera ? 0.305 : 0.445
    zoom = 1
    target.set(0, wallCamera ? 51 : 31, 0)
    dirty = true
    requestDraw()
  }
  // Inspect the actual site of a manually selected break, including a chip
  // hidden on the far face. Restore the user's orbit when leaving the replay.
  let saved = null
  function focusMasonry(event, m) {
    if (number !== 1) return
    saved = { az, el, zoom, target: target.clone() }
    if (event.kind === 'brick') {
      const unit = m.elements[event.focusIndex ?? event.id]
      const side = Math.abs(event.focusZ) > 15 ? event.focusZ : unit.direction
      az = (side < 0 ? Math.PI : 0) + 0.41
      el = event.travel > 110 ? 0.52 : 0.42
      target.set(unit.x * 0.078, 46, 0)
      zoom = 1.1
    } else {
      const grid = m.coats[event.face]
      const u = ((event.id % grid.nx) + 0.5) / grid.nx - 0.5
      const v = (Math.floor(event.id / grid.nx) + 0.5) / grid.ny
      const side = event.face === 'left' || event.face === 'right'
      const sign = event.face === 'left' || event.face === 'back' ? -1 : 1
      const top = event.face === 'top'
      const k = m.width > 300 ? 0.24 : 1
      const x = side ? sign * m.width * 0.5 : u * m.width
      const y = top ? m.height : v * m.height
      const z = side ? u * m.depth : top ? (v - 0.5) * m.depth : sign * m.depth * 0.5
      az = side ? sign * 1.14 : event.face === 'back' ? Math.PI + 0.27 : 0.26
      el = top ? 0.68 : 0.3
      target.set(x * k * 0.84, clamp(0.65 * y * k + 10, 19, 66), z * k * 0.68)
      zoom = side ? 1.69 : 1.55
    }
    dirty = true
  }
  function focusBreak(event, pose) {
    if (number !== 1 || !pose || event.cells > 1800) return
    saved = { az, el, zoom, target: target.clone() }
    const normal = new T.Vector3(...event.normal).applyQuaternion(pose.q)
    target
      .set(...event.point)
      .applyQuaternion(pose.q)
      .add(pose.p)
    const look = target
      .clone()
      .sub(new T.Vector3(0, 32, 0))
      .normalize()
      .add(normal)
    az = Math.atan2(look.x, look.z) + 0.28
    el = clamp(0.36 + 0.24 * normal.y, 0.11, 0.73)
    target.addScaledVector(normal, 11)
    target.y = clamp(target.y * 0.72 + 5, 9, 47)
    zoom = event.cells < 280 ? 2.16 : 1.55
    dirty = true
  }
  function endFocus() {
    if (!saved) return
    az = saved.az
    el = saved.el
    zoom = saved.zoom
    target.copy(saved.target)
    saved = null
    dirty = true
  }
  resize()
  reset()
  function allocate() {
    const scene = new T.Scene()
    const nature = createNature(scene, renderer)
    const fill = new T.DirectionalLight(0xffeed9, 0)
    fill.position.set(1, 1.8, 1.2)
    scene.add(fill)
    const objects = new T.Group()
    scene.add(objects)
    slots.push({ scene, nature, objects, specimen: null, material: null, fill, sky: displayWeather() })
  }
  function setCount(n) {
    while (slots.length < n) allocate()
    while (slots.length > n) {
      const { specimen, nature, scene } = slots.pop()
      specimen?.dispose()
      nature.dispose()
      scene.clear()
    }
    number = n
    areas = layout(n, w, h)
    dirty = true
  }
  function setFrame(i, frame, config, view, prepared) {
    const s = slots[i]
    if (!s.specimen || s.material !== frame.material) {
      s.specimen?.dispose()
      s.material = frame.material
      s.specimen = frame.masonry
        ? createMasonryView(s.objects, scalesFor(s.material))
        : createSpecimen(s.objects, s.material)
    }
    s.frame = frame
    if (i === slots.length - 1) {
      const hasWall = slots.some((slot) => slot.material === 'wall')
      if (hasWall !== wallCamera) {
        wallCamera = hasWall
        reset()
      }
    }
    // A soft inspection light reveals breaks during night frosts.
    s.fill.intensity = view.replay ? 2.45 * (1 - frame.weather.light) + 0.3 : 0
    s.specimen.update(frame, view, prepared)
    s.nature.update(frame, config, view)
    dirty = true
  }
  // Show one unoccupied clearing, including in comparison mode. The old
  // specimen, its helper box and the camera orbit are kept for Cancel.
  function showClearing(weather, config) {
    const s = slots[0]
    const blank = { years: 0, weather, stats: { water: 0, ice: 0 }, shards: [] }
    s.nature.update(blank, config, { mode: 'natural', cut: 'none' })
    s.objects.visible = false
    const light = s.fill.intensity
    s.fill.intensity = 0
    try {
      camera.position.set(195, 201, 356)
      camera.lookAt(0, 20, 0)
      camera.setViewOffset(w, h, 0, 0, w, h)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      s.nature.tick(1, camera, windTime)
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, w, h)
      renderer.render(s.scene, camera)
    } finally {
      s.objects.visible = true
      s.fill.intensity = light
      dirty = true
    }
  }
  function clearScene() {
    setCount(0)
    pointers.clear()
    previousTouch = null
    canvas.classList.remove('drag')
    saved = null
    wallCamera = false
    reset()
  }
  function locate(a) {
    const avail = Math.max(80, a.h - a.top - a.bottom)
    const ratio = number > 1 ? 0.78 : w < 760 ? 0.88 : wallCamera ? 0.71 : 0.64
    const envelope = wallCamera ? 158 : 194
    const f = 2 * Math.tan(18 * rad)
    const size =
      number > 1
        ? Math.min(
            ...areas.map((b) =>
              Math.min((b.w * ratio) / 298, (Math.max(80, b.h - b.top - b.bottom) * 0.71) / envelope),
            ),
          )
        : Math.min((a.w * ratio) / 298, (avail * 0.8) / envelope)
    // User framing does not depend on age, damage, or fragment count.
    const d = clamp((a.h * (w < 760 ? 1.08 : 1.025)) / (f * size * zoom), 98, 2700)
    camera.position.setFromSphericalCoords(d, Math.PI / 2 - el, az).add(target)
    camera.position.y = Math.max(8, camera.position.y)
    camera.lookAt(target)
    const lift = (a.bottom - a.top) * 0.5
    camera.setViewOffset(a.w, a.h, 0, lift, a.w, a.h)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  function render(dt, season = null) {
    windTime += dt
    renderer.setScissorTest(true)
    for (let i = 0; i < slots.length; i++) {
      const a = areas[i],
        s = slots[i]
      locate(a)
      const by = h - a.y - a.h
      renderer.setViewport(a.x, by, a.w, a.h)
      renderer.setScissor(a.x, by, a.w, a.h)
      const updating = season || s.sky.moving
      const weather = s.sky.update(s.frame, season, dt)
      if (updating) s.nature.setWeather(weather, season?.meadow ?? s.frame.years)
      s.weather = s.nature.tick(dt, camera, windTime)
      s.specimen.setWeather(s.weather)
      renderer.setScissorTest(true)
      renderer.setViewport(a.x, by, a.w, a.h)
      renderer.setScissor(a.x, by, a.w, a.h)
      renderer.render(s.scene, camera)
    }
    renderer.setScissorTest(false)
    dirty = false
  }
  function point(x, y) {
    const i = areas.findIndex((a) => x >= a.x && x < a.x + a.w && y >= a.y && y < a.y + a.h)
    if (i < 0 || !slots[i]?.specimen) return
    const a = areas[i]
    locate(a)
    ray.setFromCamera({ x: (2 * (x - a.x)) / a.w - 1, y: 1 - (2 * (y - a.y)) / a.h }, camera)
    const hit = ray
      .intersectObject(slots[i].specimen.group, true)
      .find((h) => h.object.visible && h.object.isMesh && !h.object.isInstancedMesh)
    if (!hit) return onTap(i, null)
    if (slots[i].frame.masonry) {
      const result = slots[i].specimen.probe(hit)
      return onTap(i, result ? { ...result, p: result.point, x, y } : null)
    }
    const p = hit.object.worldToLocal(hit.point.clone())
    const g = hit.object.geometry
    if (g.userData.worldSlice) {
      const delta = new T.Vector3()
        .fromBufferAttribute(g.attributes.materialPoint, hit.face.a)
        .sub(new T.Vector3().fromBufferAttribute(g.attributes.position, hit.face.a))
      p.add(delta)
    }
    const dy = probeOffset(g, hit.face.a)
    if (dy) p.sub(new T.Vector3(0, dy, 0).applyQuaternion(hit.object.quaternion.clone().invert()))
    const index =
      clamp(Math.floor(p.x / 5 + 25), 0, 49) +
      50 * (clamp(Math.floor(p.y / 5), 0, 12) + 13 * clamp(Math.floor(p.z / 5 + 12), 0, 23))
    onTap(i, { p, index, x, y })
  }
  function pinch() {
    const [a, b] = pointers.values()
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  function pan(dx, dy) {
    target.addScaledVector(new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), (-dx * 0.36) / zoom)
    target.addScaledVector(new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), (dy * 0.36) / zoom)
    target.clamp(new T.Vector3(-120, 0, -60), new T.Vector3(120, wallCamera ? 106 : 65, 60))
  }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, d: 0, pan: e.button === 2 || e.shiftKey })
    if (pointers.size === 2) {
      previousTouch = pinch()
      for (const a of pointers.values()) a.d = 100
    }
    canvas.classList.add('drag')
  })
  canvas.addEventListener('pointermove', (e) => {
    const a = pointers.get(e.pointerId)
    if (!a) return
    const dx = e.clientX - a.x,
      dy = e.clientY - a.y
    a.d += Math.abs(dx) + Math.abs(dy)
    a.x += dx
    a.y += dy
    if (pointers.size === 2 && previousTouch) {
      const touch = pinch()
      zoom = clamp((zoom * touch.dist) / Math.max(1, previousTouch.dist), 0.62, 6)
      pan(touch.x - previousTouch.x, touch.y - previousTouch.y)
      previousTouch = touch
    } else if (a.pan) pan(dx, dy)
    else if (a.d > 4) {
      az -= dx * 0.006
      el = clamp(el + dy * 0.005, 0.035, 1.552)
    }
    dirty = true
    requestDraw()
  })
  function up(e) {
    const a = pointers.get(e.pointerId)
    pointers.delete(e.pointerId)
    if (a && a.d <= 4 && e.type === 'pointerup' && !a.pan) point(a.x, a.y)
    if (!pointers.size) canvas.classList.remove('drag')
    previousTouch = pointers.size === 2 ? pinch() : null
  }
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      zoom = clamp(zoom * Math.exp(-clamp(e.deltaY, -150, 150) * 0.0016), 0.62, 6)
      dirty = true
      requestDraw()
    },
    { passive: false },
  )
  canvas.addEventListener('dblclick', reset)
  // Use the existing GPU scene, including the user's orbit and split views.
  // Never rely on CSS dimensions or a device pixel ratio for the output size.
  function beginFilm(width, height) {
    const start = { az, el, zoom, target: target.clone(), windTime }
    filming = true
    const restore = () => {
      filming = false
      ;({ az, el, zoom, windTime } = start)
      target.copy(start.target)
      resize()
    }
    try {
      w = width
      h = height
      renderer.setPixelRatio(1)
      renderer.setSize(w, h, false)
      const gl = renderer.getContext()
      if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) throw Error('WebGL resolution')
      areas = layout(number, w, h)
      if (number === 1) areas[0].top = areas[0].bottom = 0
      else if (number === 2 && h > w)
        areas = [0, 1].map(i => ({ x: 0, y: i * h / 2, w, h: h / 2, top: 0, bottom: 0 }))
      return {
        restore,
        shoot(dt, season, pose = {}) {
          if (gl.isContextLost()) throw Error('WebGL context lost')
          az = pose.az ?? start.az + (pose.orbit || 0)
          el = pose.el ?? start.el
          zoom = pose.zoom ?? start.zoom
          if (pose.target) target.fromArray(pose.target)
          else target.copy(start.target)
          render(dt, season)
          // WebGL buffers are transient. Consume this canvas synchronously.
          return canvas
        },
      }
    } catch (e) {
      restore()
      throw e
    }
  }
  return {
    beginFilm,
    focusBreak,
    showClearing,
    clearScene,
    focusMasonry,
    endFocus,
    resize,
    reset,
    render,
    weatherAt: (i) => slots[i]?.weather,
    setFrame,
    setCount,
    get dirty() {
      return dirty
    },
    get moving() {
      return slots.some((s) => s.nature.moving || s.sky.moving)
    },
    get areas() {
      return areas
    },
  }
}
