import { build } from 'esbuild'
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const common = {
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  write: false,
  legalComments: 'none',
}
// A classic blob worker works for both file:// and the hosted single page.
const worker = await build({ ...common, entryPoints: ['src/meshWorker.js'] })
// One lazy ES module is shared by the gravity worker and its local fallback.
const gravity = await build({ ...common, format: 'esm', entryPoints: ['src/gravityWorker.js'] })
const bundled = await build({
  ...common,
  entryPoints: ['src/app.js'],
  define: {
    __ENTROPY_MESH_WORKER__: JSON.stringify(worker.outputFiles[0].text),
    __ENTROPY_GRAVITY_WORKER__: JSON.stringify(gravity.outputFiles[0].text),
  },
})
const font = (set) =>
  read('node_modules/@fontsource-variable/manrope/files/manrope-' + set + '-wght-normal.woff2').toString(
    'base64',
  )
const css = read('src/style.css', 'utf8').replace(/FONT_(latin|cyrillic)/g, (_, set) => font(set))
const rapier = '@dimforge/rapier3d-deterministic-compat'
const licenses = ['three', 'lucide', '@fontsource-variable/manrope', rapier, 'mediabunny']
  .map((name) => {
    const attribution =
      name === rapier
        ? 'Rapier 3D · ' + rapier + ' · Apache-2.0\nhttps://rapier.rs\nBundled and minified for Entropy.\n'
        : name === 'mediabunny' ? 'Mediabunny · unmodified source at https://www.npmjs.com/package/mediabunny/v/1.66.8\n' : name + '\n'
    return attribution + read('node_modules/' + name + '/LICENSE', 'utf8')
  })
  .join('\n\n')
const page = read('src/index.html', 'utf8')
  .replace('/* STYLE */', () => css)
  .replace('/* CODE */', () => bundled.outputFiles[0].text.replaceAll('</script', '<\\/script'))
  .replace('/* LICENSES */', () => licenses.replaceAll('<', '&lt;'))
const dir = process.argv[2] || 'dist'
mkdirSync(dir, { recursive: true })
const name = join(dir, 'Энтропия.html')
write(name, page)
console.log(name, Buffer.byteLength(page), 'bytes')
