// The writer stays on the GPU while a ComfyUI on another PC renders: only this computer's ComfyUI shares its card.
// node test/gpu-busy-elsewhere.mjs
import assert from 'node:assert/strict'
import { onThisMachine } from '../src/service/comfylauncher.js'
import { Studio } from '../src/service/studio.js'
let n = 0
const ok = (name, fn) => (fn(), n++, console.log('ok', name))
const here = { hostname: 'Antonios-MacBook-Pro.local', interfaces: { en0: [{ address: '192.168.4.52' }, { address: 'fe80::1' }] } }
ok('localhost and loopback are this machine', () => {
  for (const u of ['http://127.0.0.1:8188', 'http://localhost:8188', 'http://[::1]:8188', 'http://127.0.1.1:8188']) assert.equal(onThisMachine(u, here), true, u)
})
ok('this machine by its own name or address', () => {
  for (const u of ['http://antonios-macbook-pro.local:8188', 'http://Antonios-MacBook-Pro:8188', 'http://192.168.4.52:8188']) assert.equal(onThisMachine(u, here), true, u)
})
ok('another PC on the network is not', () => {
  for (const u of ['http://pc1080.local:8188', 'http://192.168.4.23:8188', 'not a url']) assert.equal(onThisMachine(u, here), false, u)
})
const busy = (comfy) => Studio.prototype.gpuBusy.call({ comfy })
const running = { queue: async () => ({ queue_running: [['x']], queue_pending: [] }) }
assert.equal(await busy({ ...running, url: 'http://127.0.0.1:8188', remote: false }), true)
assert.equal(await busy({ ...running, url: 'http://pc1080.local:8188', remote: false }), false)
assert.equal(await busy({ ...running, url: 'http://127.0.0.1:8188', remote: true }), false)
assert.equal(await busy({ queue: async () => ({ queue_running: [], queue_pending: [] }), url: 'http://127.0.0.1:8188', remote: false }), false)
n++
console.log('ok gpuBusy: a render on this PC counts; one on another PC or the cloud does not')
console.log(`gpu-busy-elsewhere: ${n}/${n}`)
