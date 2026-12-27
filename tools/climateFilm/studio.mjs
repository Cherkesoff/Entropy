// Build an offline film stage only. The site and the simulator source stay untouched.
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { Experiment, readExperiment } from '../../src/experiment.js'
import { presets } from '../../src/model.js'

const here = dirname(fileURLToPath(import.meta.url))
const [temp, saves] = process.argv.slice(2)
const lens = readFileSync(join(here, 'landscape.glsl'),'utf8')
function replace(src, token, body) {
  if (!src.includes(token)) throw Error('Stage integration changed at ' + token)
  return src.replace(token, () => body)
}
const result = await build({
  entryPoints:[join(here,'capture.js')], bundle:true, write:false, format:'iife', minify:true,
  plugins:[{name:'landscape',setup(b){
    b.onLoad({filter:/[\\/]nature\.js$/},args=>{
      let n=readFileSync(args.path,'utf8')
      n=replace(n,'      time: 0,','      region: 0, time: 0,')
      n=replace(n,'    climate = config','    u.region.value=({mid:0,sahara:1,coast:2,arctic:3})[config.id];climate = config')
      n=replace(n,'uniform float focus;', 'uniform int region;uniform sampler2D terrain;uniform float time;uniform float focus;')
      n=replace(n,'  gl_FragColor = vec4(meadow,1.);',lens+'\n gl_FragColor = vec4(meadow,1.);')
      return {contents:n,loader:'js',resolveDir:dirname(args.path)}
    })
  }}],
})
writeFileSync(join(temp,'stage.html'),'<meta charset="utf-8"><canvas></canvas><script>'+result.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script>')
const climates=['mid','sahara','coast','arctic']
const materials=['steel','birch','concrete','brick']
for (const material of [...materials,'all']) {
  const runs=climates.map((id,i)=>new Experiment({
    ...presets.find(p=>p.id===(material==='all'?'mid':id)),
    seed:17465, material:material==='all'?materials[i]:material,
  }))
  const raw=JSON.stringify({version:1,years:500,runs},null,2)
  if (readExperiment(raw).runs.length!==4) throw Error('Invalid experiment')
  writeFileSync(join(saves,material+'.json'),raw)
}
