// Training on another PC over SSH (sshtrain.js): the commands it sends, what it reads back, and how it picks the card.
// Stand-in ssh only: nothing is run or reached.   node test/ssh-training.mjs
import assert from 'node:assert/strict'
import { estimate } from '../src/service/training.js'
import { findFilesCommand, findFizgigCommand, launchCommand, parseFound, parseGpus, parsePoll, pollCommand, scp, shq, sshExec, sshOptions, stopCommand } from '../src/service/sshtrain.js'
let n = 0
const ok = async (name, fn) => (await fn(), n++, console.log('ok', name))
const stand = (r) => {
  const calls = []
  return { calls, run: (file, args, opts, cb) => (calls.push({ file, args, opts }), cb(r.err || null, r.out ?? '', r.stderr || '')) }
}

await ok('shq keeps awkward text as one shell word', () => {
  assert.equal(shq("it's"), `'it'\\''s'`)
  assert.equal(shq('/a b/c'), "'/a b/c'")
})
await ok('ssh never asks, fails fast and shares one connection (not on Windows)', () => {
  const m = sshOptions({ platform: 'darwin' }).join(' ')
  assert.match(m, /BatchMode=yes/)
  assert.match(m, /ConnectTimeout=8/)
  assert.match(m, /ControlMaster=auto/)
  assert.doesNotMatch(sshOptions({ platform: 'win32' }).join(' '), /ControlMaster/)
})
await ok('sshExec puts "--" before the host, and refuses a host that looks like an option', async () => {
  const s = stand({ out: 'hi' })
  const r = await sshExec({ host: 'pc1080', command: 'echo hi', run: s.run })
  assert.equal(r.stdout.toString(), 'hi')
  const a = s.calls[0].args
  assert.equal(a[a.length - 3], '--')
  assert.equal(a[a.length - 2], 'pc1080')
  await assert.rejects(sshExec({ host: '-oProxyCommand=x', command: 'x', run: s.run }), /isn’t valid/)
  assert.equal(s.calls.length, 1)
})
await ok('a failed command comes back as failed, with its exit code', async () => {
  const r = await sshExec({ host: 'pc1080', command: 'false', run: stand({ err: Object.assign(new Error('x'), { code: 3 }), stderr: 'nope' }).run })
  assert.equal(r.failed, true)
  assert.equal(r.code, 3)
})
await ok('scp copies down or up, with a "--" and the host on the remote side only', async () => {
  const s = stand({})
  await scp({ host: 'pc1080', from: '/r/a.safetensors', to: '/tmp/a', up: false, run: s.run })
  assert.deepEqual(s.calls[0].args.slice(-3), ['--', 'pc1080:/r/a.safetensors', '/tmp/a'])
  await scp({ host: 'pc1080', from: '/tmp/d', to: '/r/', recursive: true, run: s.run })
  assert.ok(s.calls[1].args.includes('-r'))
  assert.deepEqual(s.calls[1].args.slice(-3), ['--', '/tmp/d', 'pc1080:/r/'])
})
await ok('the biggest readable NVIDIA card is picked; an unreadable one is left out', () => {
  const g = parseGpus('0, GPU-aaa, NVIDIA GeForce RTX 3060, 12288\n1, GPU-bbb, NVIDIA GeForce RTX 5060 Ti, 16311\nUnable to determine the device handle for GPU1: 0000:07:00.0: Unknown Error\n')
  assert.deepEqual(g.map((x) => x.name), ['NVIDIA GeForce RTX 5060 Ti', 'NVIDIA GeForce RTX 3060'])
  assert.equal(g[0].uuid, 'GPU-bbb')
  assert.deepEqual(parseGpus('Unable to determine the device handle for GPU1: Unknown Error'), [])
  assert.deepEqual(parseGpus(''), [])
})
await ok('the trainer is looked for in the chosen folder, then ~/Fizgig, ~/fizgig', () => {
  const c = findFizgigCommand("/opt/my fiz'g")
  assert.match(c, /'\/opt\/my fiz'\\''g' "\$HOME\/Fizgig" "\$HOME\/fizgig"/)
  assert.match(findFizgigCommand(''), /^for d in "\$HOME\/Fizgig" "\$HOME\/fizgig"/)
})
await ok('files are found by name and read back by name', () => {
  const c = findFilesCommand(['/m/vae', "/m/o'dd"], ['a.safetensors', 'b.safetensors'])
  assert.match(c, /-name 'a.safetensors' -o -name 'b.safetensors'/)
  assert.match(c, /'\/m\/o'\\''dd'/)
  assert.deepEqual(parseFound('a.safetensors\t/m/vae/a.safetensors\nb.safetensors\t/m/x/b.safetensors\na.safetensors\t/other/a.safetensors\n'), { 'a.safetensors': '/m/vae/a.safetensors', 'b.safetensors': '/m/x/b.safetensors' })
})
await ok('the launch backgrounds only the runner, in its own session, on the chosen card', () => {
  const c = launchCommand({ python: '/f/venv/bin/python', fizDir: '/f', root: '/r/run', gpuUuid: 'GPU-bbb' })
  assert.match(c, /^cd '\/f' \|\| exit 1; /)
  assert.match(c, /CUDA_VISIBLE_DEVICES='GPU-bbb'/)
  assert.match(c, /CUDA_DEVICE_ORDER=PCI_BUS_ID/)
  assert.match(c, /PYTHONPATH='\/f\/src'/)
  assert.match(c, / setsid nohup '\/f\/venv\/bin\/python' '\/r\/run\/runner.py' '\/r\/run\/commands.json' '\/r\/run\/train.log' '\/f' >\/dev\/null 2>&1 < \/dev\/null & echo \$!$/)
  assert.doesNotMatch(c, /&& .*setsid/) // never "cd && runner &": that backgrounds the whole list and $! is a wrapper
})
await ok('a poll reads the size, whether the runner is alive, and only the new bytes', () => {
  const c = pollCommand({ log: '/r/train.log', offset: 120, pid: 4321 })
  assert.match(c, /tail -c \+121/)
  assert.match(c, /kill -0 4321/)
  const p = parsePoll(Buffer.from('__IV_SIZE__ 130\n__IV_ALIVE__ 1\nepoch 1/2\n'))
  assert.equal(p.size, 130)
  assert.equal(p.alive, true)
  assert.equal(p.bytes.toString(), 'epoch 1/2\n')
  assert.equal(parsePoll(Buffer.from('__IV_SIZE__ 0\n__IV_ALIVE__ 0\n')).alive, false)
  assert.equal(parsePoll(Buffer.from('garbage')), null)
})
await ok('stop sends the group, then the pid, and refuses a nonsense pid', () => {
  const c = stopCommand(4321)
  assert.match(c, /kill -TERM -- -4321/)
  assert.match(c, /kill -KILL -- -4321/)
  assert.throws(() => stopCommand(0), /No run/)
  assert.throws(() => stopCommand('1; rm -rf /'), /No run/)
})
await ok('the estimate for another PC times stills and clips apart, as measured on a 5060 Ti', () => {
  const stills = estimate({ items: 8, epochs: 60, gpu: 'ssh', where: 'ssh', clips: 0 })
  assert.equal(stills.steps, 480)
  assert.ok(stills.minutes >= 15 && stills.minutes <= 30, `stills only: ${stills.minutes} min`)
  const clips = estimate({ items: 24, epochs: 60, gpu: 'ssh', where: 'ssh', clips: 8 })
  assert.equal(clips.steps, 1440)
  assert.ok(clips.minutes >= 130 && clips.minutes <= 175, `8 stills and 8 clips: ${clips.minutes} min`)
  assert.equal(stills.dollars, 0)
  assert.equal(estimate({ items: 24, epochs: 60, gpu: 'H200' }).minutes, estimate({ items: 24, epochs: 60, gpu: 'H200', clips: 8 }).minutes) // the cloud's figures don't use clips
})
console.log(`ssh-training: ${n}/${n}`)
