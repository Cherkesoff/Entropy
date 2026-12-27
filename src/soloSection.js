import * as T from 'three'
import { geometry, mark } from './brickSurface.js'
import { wallSection } from './wallSection.js'
import { bedLimits } from './depositSection.js'

// Use the very same plane as the bed. The displaced mesh is clipped in
// place, in its own coordinates; interpolated material points survive
// island settlement and remain available for the grain shader and probe.
export function soloSections() {
  const cache = []
  const body = { m: new T.Matrix4(), offset: [0, 0, 0] }
  const v = new T.Vector3(),
    scale = new T.Vector3(1, 1, 1)
  function apply(mesh, id, view, stretch) {
    const axis = 'xyz'.indexOf(view.cut)
    const limit = bedLimits(view)[axis] / stretch.getComponent(axis)
    const g = mesh.geometry,
      a = g.attributes,
      provenance = []
    const source = {
      positions: a.position.array,
      normals: a.normal.array,
      triangles: g.index.array,
      count: g.drawRange.count,
      used: g.userData.vertexCount,
      provenance,
    }
    body.m.compose(mesh.position, mesh.quaternion, scale)
    const row = wallSection(source, body, axis, limit)
    if (row === source) return
    if (!row?.count) {
      mesh.visible = false
      return
    }
    let dest = cache[id]
    if (!dest || dest.attributes.position.count < row.used || dest.index.count < row.count) {
      dest?.dispose()
      cache[id] = dest = geometry(row.used, row.count)
      dest.setAttribute('materialPoint', dest.attributes.position.clone())
      dest.setAttribute('materialNormal', dest.attributes.normal)
      dest.userData.worldSlice = true
    }
    const b = dest.attributes
    b.position.array.set(row.positions)
    b.normal.array.set(row.normals)
    dest.index.array.set(row.triangles)
    dest.setDrawRange(0, row.count)
    dest.userData.vertexCount = row.used
    for (const key of ['materialPoint', 'tear', 'crack', 'fault', 'clay']) {
      const src = a[key].array,
        dst = b[key].array,
        n = b[key].itemSize
      for (let i = 0, k = 0, p = 0; i < row.used; i++, k += 3) {
        const lo = provenance[k] * n,
          hi = provenance[k + 1] * n,
          t = provenance[k + 2]
        for (let j = 0; j < n; j++) dst[p++] = src[lo + j] + (src[hi + j] - src[lo + j]) * t
      }
    }
    // On a fresh section do not extrude the lips of a nearby crack.
    for (let i = 0; i < row.used; i++)
      if (row.flags[i]) {
        b.crack.array[i] = 0
        b.tear.array[i] = 10
      }
    for (const k of ['position', 'normal', 'materialPoint', 'clay', 'fault', 'crack', 'tear'])
      mark(b[k], row.used)
    mark(dest.index, row.count)
    dest.boundingBox.makeEmpty()
    for (let i = 0; i < row.used; i++) dest.boundingBox.expandByPoint(v.fromBufferAttribute(b.position, i))
    dest.boundingBox.getBoundingSphere(dest.boundingSphere)
    mesh.geometry = dest
  }
  return {
    apply,
    dispose() {
      for (const g of cache) g?.dispose()
    },
  }
}

// The texture stays attached to the original material, but the absence of
// weathering on a freshly exposed section depends on the actual world plane.
export function sectionShader(material) {
  const compile = material.onBeforeCompile
  material.onBeforeCompile = (program, renderer) => {
    compile.call(material, program, renderer)
    program.vertexShader =
      'varying vec3 sliceWorld;\n' +
      program.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n sliceWorld=(modelMatrix*vec4(position,1.)).xyz;',
      )
    program.fragmentShader =
      'varying vec3 sliceWorld;\n' +
      program.fragmentShader.replace(
        /section\.w-dot\(section\.xyz,(?:p|localPos)\)/g,
        'section.w-dot(section.xyz,sliceWorld)',
      )
  }
}
