import { createStage } from '../../src/stage.js'
import { Experiment } from '../../src/experiment.js'
import { presets } from '../../src/model.js'
import { birchExposure } from '../../src/birchExposure.js'
import { fractureState, updateDeposits } from '../../src/fractureMotion.js'
import { createBed } from '../../src/depositBed.js'

const stage=createStage(document.querySelector('canvas'),()=>{},()=>{})
stage.setCount(1)
let run, prev, track
const beds=[createBed(),createBed()]
window.prepare=(material,region,full)=>{
  track?.restore()
  run=new Experiment({...presets.find(c=>c.id===region),material,seed:17465})
  prev=null
  track=stage.beginFilm(full?1920:960,full?1080:540)
}
window.draw=({age,day,pose,dt=1/30})=>{
  const seg=run.at(age)
  const f=run.sample(age)
  f.sceneModel=seg.model
  f.ground=seg.config.ground
  if(run.material==='birch')f.birchExposure=birchExposure(run,age)
  f.fractures=fractureState(run,f)
  updateDeposits(run,f,prev?.depositBed===beds[0]?beds[1]:beds[0],prev)
  stage.setFrame(0,f,seg.config,{mode:'natural',cut:'none',depth:0.5,replay:false})
  const season={day:Math.floor(day)/365,sign:1,mix:day%1,radius:3,meadow:day/365}
  const canvas=track.shoot(prev?dt:2,season,pose)
  prev=f
  return [canvas.toDataURL('image/jpeg',.955).split(',')[1],f.stats.loss,f.years]
}
