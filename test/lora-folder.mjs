// Settings → ComfyUI → LoRA folder on this computer: downloads and My LoRAs use it first, so a ComfyUI on another PC
// that loads the same shared folder gets them. node test/lora-folder.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Civitai, ownLoraFolder } from '../src/service/civitai.js'
let n = 0
const ok = async (name, fn) => (await fn(), n++, console.log('ok', name))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-lorafolder-'))
const shared = path.join(tmp, 'nas-loras')
const comfyOwn = path.join(tmp, 'comfy-loras')
fs.mkdirSync(path.join(shared, 'Civitai', 'Fingers'), { recursive: true })
fs.mkdirSync(comfyOwn)
fs.writeFileSync(path.join(shared, 'Civitai', 'Fingers', 'f.safetensors'), 'x')
// a ComfyUI on another PC: its folders are paths this computer doesn't have
const remoteComfy = (names = []) => ({
  req: async (p) => (p === '/experiment/models' ? [{ name: 'loras', folders: ['/home/someone/ComfyUI/models/loras', '/mnt/nas/ai/models/loras'] }] : null),
  objectInfo: async () => ({ LoraLoaderModelOnly: { input: { required: { lora_name: [names] } } } })
})
const make = (folder, comfy) => new Civitai({ dataDir: tmp, comfy, loraFolder: () => folder })
await ok('ownLoraFolder: only a folder that exists here', () => {
  assert.equal(ownLoraFolder(shared), shared)
  assert.equal(ownLoraFolder(''), null)
  assert.equal(ownLoraFolder(path.join(tmp, 'missing')), null)
  assert.equal(ownLoraFolder(path.join(shared, 'Civitai', 'Fingers', 'f.safetensors')), null)
})
await ok('the chosen folder comes first; ComfyUI folders this computer lacks are left out', async () => {
  assert.deepEqual(await make(shared, remoteComfy()).localLoraFolders(), [shared])
})
await ok('unset: ComfyUI’s own folders that exist here', async () => {
  const comfy = { req: async () => [{ name: 'loras', folders: [comfyOwn, '/nope'] }] }
  assert.deepEqual(await make('', comfy).localLoraFolders(), [comfyOwn])
})
await ok('a set folder still works while ComfyUI is unreachable', async () => {
  const down = { req: async () => Promise.reject(new Error('down')) }
  assert.deepEqual(await make(shared, down).localLoraFolders(), [shared])
  await assert.rejects(make('', down).localLoraFolders())
})
await ok('My LoRAs finds a remote ComfyUI’s LoRA in the shared folder', async () => {
  const items = await make(shared, remoteComfy(['Civitai/Fingers/f.safetensors', 'MiniMax H3/Turbo/t.safetensors'])).yours()
  assert.equal(items[0].file, path.join(shared, 'Civitai', 'Fingers', 'f.safetensors'))
  assert.equal(items[0].size, 1)
  assert.equal(items[1].file, null)
})
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`lora-folder: ${n}/${n}`)
