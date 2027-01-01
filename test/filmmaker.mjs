import assert from 'node:assert/strict'
import fs from 'node:fs'
import { MusicVideos, sceneKey } from '../src/service/musicvideo.js'
import { Studio } from '../src/service/studio.js'
import { buildPrompt, checkPrompt, separateRefModTakes } from '../src/service/graph.js'
import { planPreviews } from '../src/service/plan.js'
import { withLivePreview } from '../src/service/remote.js'

const read = ext => JSON.parse(fs.readFileSync(new URL('../resources/workflows/iv_studio_api'+ext+'.json', import.meta.url)))
for (const mode of ['text', 'reference']) {
  const plan = planPreviews({ mode, prompt: '{char} waves', character: 'a', seconds: 5, previews: 3, seed: 1 }, [{ id: 'a', name: 'Maya', refmod: 'maya' }])
  const graph = separateRefModTakes(withLivePreview(buildPrompt(read(''), read('.groups'), plan.groups, plan.values)))
  assert.deepEqual(checkPrompt(graph), [])
  const guides = [15,115,125].map(id => graph[id].inputs.guider[0])
  assert.equal(new Set(guides).size, 3)
  assert.equal(new Set(guides.map(id=>JSON.stringify(graph[graph[id].inputs.conditioning[0]].inputs))).size,3)
  assert.ok(graph.iv_live.inputs.preview_frames > 1)
  for (const guide of guides) {
    const cond = graph[graph[guide].inputs.conditioning[0]]
    assert.equal(graph[cond.inputs.mods[0]].inputs.mod_1,'maya')
    assert.equal(graph[guide].inputs.model[0], 'iv_live')
  }
}
for (const edit of ['control', 'cast', 'location', 'prompt']) {
  const scene = { id:'s', start:0, end:5, prompt:'sing', refs:['a'] }
  const mv = {id:'v', song:{file:'song.wav'}, scenes:[scene], cast:[{character:'A'}], refs:[{id:'a',picture:'stage.png',kind:'place'}], sceneJobs:{}, jobs:['preview']}
  const key = sceneKey(mv,scene)
  mv.sceneJobs.s = {previews:'preview',key}
  const api = Object.create(MusicVideos.prototype)
  api.get = () => mv
  api.write = () => mv
  let count = 0
  Object.defineProperty(api, 'studio', {value: {
    publicJob: x=>x, getJob:id=>({id,status:'success',outputs:[{kind:id==='preview'?'preview':'final'}]}),
    finishCandidate: async () => {count++; return {id:'finish'}}
  }})
  if(edit==='cast') api.save('v',{cast:[{character:'B'}]})
  if(edit==='location') scene.refs=[]
  if(edit==='prompt') scene.prompt='dance'
  if(edit==='control') await api.finish('v',0)
  else await assert.rejects(api.finish('v',0), /predates/)
  assert.equal(count,edit==='control'?1:0)
  assert.equal(api.view('v').scenes[0].state.fresh, edit==='control')
  assert.equal(mv.sceneJobs.s.key,key)
}

const service = Object.create(Studio.prototype)
let polls = 0, settlements = 0
service.comfy = {history: async () => {polls++;throw Error('no history')}}
service.getJob = () => ({id:'f',promptId:'p',kind:'finish',status:'running'})
service.partial = new Map([['p',{}]])
service.collectOutputs = () => [{kind:'final',path:import.meta.filename}]
service.settleJob = async () => {settlements++;return {status:'success'}}
assert.equal((await service.refreshJob('f')).reconnecting,true)
assert.equal(settlements,0)
service.succeeded = new Set(['p'])
await Promise.all([service.refreshJob('f'),service.refreshJob('f')])
assert.equal(polls,2)
assert.equal(settlements,1)
service.comfy.remote = true
assert.equal(service.completedFinish(service.getJob()), null)
service.comfy.remote = false
service.succeeded.clear()
service.comfy.history = async () => ({})
service.comfy.queue = async () => { throw Error('queue unavailable') }
assert.equal((await service.refreshJob('f')).reconnecting,true)
assert.equal(settlements,1)
service.comfy.queue = async () => ({queue_running:[[0,'p']],queue_pending:[]})
service.progress = new Map()
assert.equal((await service.refreshJob('f')).status,'running')
assert.equal(settlements,1)
// Real H3 can produce preview2 first. Match the number under the live clip
// to the number the editor uses when the user picks it to finish.
const originalSocket = globalThis.WebSocket
let mockSocket
globalThis.WebSocket = class { constructor(){mockSocket=this} close(){} }
const watcher = Object.create(Studio.prototype)
watcher.comfy = {url:'http://127.0.0.1:9',queue:async()=>({queue_running:[]})}
watcher.queueIndex = () => new Map([['hunt',{kind:'previews'}]])
watcher.live = new Map()
watcher.progress = new Map()
const seen = []
const stopWatch = watcher.watch(msg=>{if(msg.type==='iv_live')seen.push(msg.data.take)})
try {
  const send = (type,data) => mockSocket.onmessage({data:JSON.stringify({type,data})})
  for(const node of ['115','125','15']){
    send('executing',{node,prompt_id:'hunt'})
    for (const step of [0,1]) send('kj_preview_override',{image:'AA==',mime:'video/mp4',step,total:1})
  }
  send('executing',{node:null,prompt_id:'hunt'})
  send('executing',{node:'115',prompt_id:'other'})
  send('kj_preview_override',{image:'AA==',step:1,total:4})
  assert.deepEqual(seen,[2,2,3,3,1,1,1])
} finally {
  stopWatch()
  globalThis.WebSocket = originalSocket
}
console.log('Filmmaker checks passed')
import os from 'node:os'
import path from 'node:path'
import { withCast, Cast } from '../src/service/cast.js'
import { Locations } from '../src/service/locations.js'
import { Productions, placePicture } from '../src/service/productions.js'
import { Trainings } from '../src/service/training.js'
import { Space } from '../src/service/space.js'
const root = fs.mkdtempSync(path.join(os.tmpdir(),'film-133-'))
const put = (name,value) => {
  const f = path.join(root,name)
  fs.mkdirSync(path.dirname(f), {recursive:true})
  fs.writeFileSync(f, JSON.stringify(value))
  return f
}
try {
  const lib = new Locations(root)
  const lake = lib.save({name:'Lake', files:[put('dock.png',1), put('boat.png',2)]})
  const cover = lake.pictures[1]
  assert.equal(lib.save({id:lake.id,cover}).pictures[0],cover)
  assert.equal(placePicture(lib.list()[0]),cover)
  const cast = new Cast({dataDir:root,characters:()=>[{id:'a',name:'Rin',refmod:'rin'},{id:'b',name:'Zoe',refmod:'zoe'}],facePicture:()=>null})
  assert.equal(cast.members().find(m=>m.handle==='Lake').picture,cover)
  const req = withCast({character:'a',with:['b'],prompt:'{char} greets @Zoe',refmods:[{name:'dock'}]},cast.members())
  const shot = planPreviews(req,cast.characters())
  assert.equal(shot.values['1101.mod_3'],'zoe')
  assert.equal(req.refmods.length,1)
  assert.ok(shot.values['87'].includes('Zoe uses <RefMod 3>') && !shot.values['87'].includes('@Zoe'))
  lib.save({id:lake.id,archived:true})
  assert.ok(fs.existsSync(cover))
  assert.throws(()=>lib.save({name:'Bad',files:[put('bad.txt',1)]}))
  const film = Object.create(Productions.prototype)
  const clip = put('sample.wav', 'audio')
  film.studio = ()=>({characters:()=>[{id:'star',name:'Helen',voiceId:'wrong'},{id:'other',name:'Poppy',voiceId:'voice',autoReference:true}]})
  film.voices = ()=>({get:id=>id==='voice'?{reference:clip}:null})
  const story = {cast:[{as:'Jess',characterId:'other'}]}
  const line = {speaker:'Jess',character:'star',line:'Hello'}
  assert.equal(film.voiceSampleFor(story,line).file,clip)
  assert.equal(film.dialogueMode(story,line),'sample')
  const short = {...line,seconds:5,action:'Jess speaks.',line:'The train is right on time.'}
  assert.equal(film.speechOf(story,short).seconds,3)
  for (const keep of [{secondsBy:'person'}, {lineMode:'locked'}, {voiceLine:{file:clip}}, {action:'A train pulls into the station.'}, {continues:true}, {line:'This is a much longer sentence with enough words to fill the time.'}]) {
    assert.equal(film.speechOf(story,{...short,...keep}).seconds,5)
  }
  assert.equal(film.dialogueMode(story,{...line,lineMode:'locked'}),'locked')
  assert.equal(film.dialogueMode({...story,settings:{lineMode:'locked'}},line),'locked')
  assert.equal(film.dialogueMode(story,{...line,voiceLine:{file:clip}}),'locked')
  assert.equal(film.voiceSampleFor(story,{...line,line:''}),null)
  const dataDir = root
  const projectId = 'project001'
  const old = {id:'previous001',kind:'previews',status:'success',projectId,outputs:[]}
  const newer = {...old,id:'newer001'}
  const detail = {id:'completed001',kind:'finish',parent:old.id,status:'success',projectId,plan:{finish:{candidate:1}},outputs:[{kind:'final'}]}
  const jobs = {[old.id]:old,[newer.id]:newer,[detail.id]:detail}
  const studio = {dataDir,publicJob:j=>j,getJob:id=>jobs[id],comfy:{remote:false}}
  const videos = new MusicVideos({dataDir,studio})
  const scene = {id:'a',start:0,end:5,prompt:'A boat',refs:[]}
  const m = {id:'song1',scenes:[scene],cast:[],sceneJobs:{},jobs:Object.keys(jobs)}
  const key = sceneKey(m,scene)
  videos.remember(m,'a',{previews:old.id,finish:detail.id,key,finals:{1:detail.id}})
  videos.remember(m,'a',{previews:newer.id,key})
  videos.write(m)
  assert.deepEqual(videos.view(m.id).scenes[0].state.hunts,[old.id,newer.id])
  assert.equal(videos.chooseHunt(m.id,'a',old.id).finished,1)
  assert.equal(videos.chooseFinal(m.id,'a',1).finished,1)
  assert.equal(videos.chooseHunt(m.id,'a',newer.id).finished,0)
  assert.throws(()=>videos.chooseHunt(m.id,'a','unrelated'))
  const trainer = new Trainings({dataDir,studio,onChange:()=>{}})
  const cp = [1,2,3].map(epoch=>({epoch,file:'test-00000'+epoch+'.safetensors'}))
  const training = {id:'train1',train:{name:'Model',where:'local',state:'done'},checkpoints:cp,chosenEpoch:2,tests:[]}
  trainer.write(training)
  const original = put('trainings/train1/train/Model/loras/'+cp[0].file,0)
  const trash = async f=>fs.renameSync(f,f+'.bin')
  await assert.rejects(trainer.recycleEpoch('train1',2,trash))
  await assert.rejects(trainer.recycleEpoch('train1',3,trash))
  assert.equal((await trainer.recycleEpoch('train1',1,trash)).checkpoints.length,2)
  assert.ok(fs.existsSync(original+'.bin'))
  put('projects/'+projectId+'.json',{id:projectId,jobs:Object.keys(jobs)})
  old.outputs = [1,2,3].map(candidate=>({kind:'preview',candidate,path:put('renders/take'+candidate+'.mp4',candidate)}))
  Object.values(jobs).forEach(j=>put('jobs/'+j.id+'.json',j))
  put('edits/keep.json',{file:old.outputs[2].path})
  const space = new Space({studio,baseDir:root,findRoot:async()=>null,trash})
  await assert.rejects(space.removeTake(old.id,1))
  await assert.rejects(space.removeTake(old.id,3))
  assert.equal((await space.removeTake(old.id,2)).moved,1)
  assert.ok(fs.existsSync(old.outputs[1].path+'.bin'))
  assert.ok(fs.existsSync(old.outputs[0].path) && fs.existsSync(old.outputs[2].path))
  console.log('Location, voice, hunt, checkpoint and take protection tests passed')
} finally {
  fs.rmSync(root,{recursive:true,force:true})
}
