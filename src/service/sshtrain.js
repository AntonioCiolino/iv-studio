// Training on another PC of the person's own, over SSH (Characters → Train → Another PC). The same Fizgig recipe as
// This PC (training.js trainArgs, LOCAL_RUNNER), but Fizgig, the five H3 files and the graphics card are on the other
// PC: IV Studio builds the set here, copies it over, starts the runner there (detached, so a closed app or a dropped
// connection doesn't stop it), follows its log, and copies the checkpoints back.
// Only commands, paths and the log cross the connection. SSH never asks anything: BatchMode fails at once without a key.
import { execFile } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { sshHostOk } from './comfyssh.js'

// Quote one value for the remote shell: 'it'\''s'
export const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`

// ssh/scp options: never ask, fail fast, and share one connection (a follower asks every few seconds). Windows' OpenSSH
// has no connection sharing.
export function sshOptions({ platform = process.platform, tmp = '/tmp' } = {}) {
  const o = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3']
  if (platform !== 'win32') o.push('-o', 'ControlMaster=auto', '-o', `ControlPath=${tmp}/ivssh-%C`, '-o', 'ControlPersist=120')
  return o
}

// Runs a command on the host: -> { stdout (Buffer), stderr, code }. run stands in for execFile in tests.
export function sshExec({ host, command, timeoutMs = 60000, run = execFile, ...opts } = {}) {
  const target = String(host || '').trim()
  if (!sshHostOk(target)) return Promise.reject(new Error('The SSH host isn’t valid. Use a name from your ~/.ssh/config, or user@host.'))
  return new Promise((resolve, reject) => {
    run('ssh', [...sshOptions(opts), '--', target, command], { timeout: timeoutMs, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '')
      const errText = String(stderr || '')
      if (!err) return resolve({ stdout: out, stderr: errText, code: 0 })
      if (err.code === 'ENOENT') return reject(new Error('ssh isn’t installed on this computer, so IV Studio can’t reach the PC.'))
      if (err.killed) return reject(new Error(`${target} didn’t answer within ${Math.round(timeoutMs / 1000)} s.`))
      resolve({ stdout: out, stderr: errText, code: typeof err.code === 'number' ? err.code : 1, failed: true })
    })
  })
}
// The same, but the text of stdout, and an error when the command failed.
export async function sshText(args) {
  const r = await sshExec(args)
  if (r.failed) {
    const last = r.stderr.trim().split('\n').filter(Boolean).pop() || `exit ${r.code}`
    throw new Error(/permission denied|could not resolve|refused|timed out|no route/i.test(last) ? `Can’t reach ${args.host}: ${last}` : last)
  }
  return r.stdout.toString('utf8')
}
// scp one file or folder: direction 'up' (local -> remote) or 'down'.
export function scp({ host, from, to, up = true, recursive = false, timeoutMs = 20 * 60 * 1000, run = execFile, ...opts } = {}) {
  if (!sshHostOk(String(host || '').trim())) return Promise.reject(new Error('The SSH host isn’t valid. Use a name from your ~/.ssh/config, or user@host.'))
  const h = String(host).trim()
  const args = [...sshOptions(opts), ...(recursive ? ['-r'] : []), '--', up ? from : `${h}:${from}`, up ? `${h}:${to}` : to]
  return new Promise((resolve, reject) => {
    run('scp', args, { timeout: timeoutMs, windowsHide: true }, (err, _out, stderr) => {
      if (!err) return resolve(true)
      if (err.code === 'ENOENT') return reject(new Error('scp isn’t installed on this computer, so IV Studio can’t copy to the PC.'))
      reject(new Error(String(stderr || err.message).trim().split('\n').pop()))
    })
  })
}

// nvidia-smi --query-gpu=index,uuid,name,memory.total --format=csv,noheader,nounits -> the cards, biggest first.
// A card that can't be read (nvidia-smi prints an error line instead of a row) is left out.
export function parseGpus(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.split(',').map((x) => x.trim()))
    .filter((p) => p.length >= 4 && /^GPU-/.test(p[1]) && Number(p[3]) > 0)
    .map(([index, uuid, name, mib]) => ({ index: Number(index), uuid, name, vram: Number(mib) * 1024 ** 2 }))
    .sort((a, b) => b.vram - a.vram)
}

// The remote command that finds the trainer: the person's folder, else ~/Fizgig, ~/fizgig -> "<dir>\n<python>" or nothing.
export function findFizgigCommand(folder = '') {
  const tries = [folder, '$HOME/Fizgig', '$HOME/fizgig'].filter(Boolean)
  const q = (d) => (d.startsWith('$HOME') ? `"${d}"` : shq(d))
  return `for d in ${tries.map(q).join(' ')}; do if [ -f "$d/src/fizgig/families/train.py" ] && [ -x "$d/venv/bin/python" ]; then echo "$d"; echo "$d/venv/bin/python"; break; fi; done`
}
// The remote command that finds the H3 files by name in the folders ComfyUI lists (depth 4) -> "<name>\t<path>" per find.
export function findFilesCommand(dirs, names) {
  const d = dirs.map(shq).join(' ')
  const n = names.map((x) => `-name ${shq(x)}`).join(' -o ')
  return `find -L ${d} -maxdepth 4 -type f \\( ${n} \\) 2>/dev/null | while read -r p; do printf '%s\\t%s\\n' "$(basename "$p")" "$p"; done`
}
export const parseFound = (text) => {
  const found = {}
  for (const line of String(text || '').split('\n')) {
    const [name, p] = line.split('\t')
    if (name && p && !found[name]) found[name] = p.trim()
  }
  return found
}

// Starts the runner detached in its own session (so its group can be stopped with one kill) and prints its pid. Only the
// runner itself goes to the background (after the cd, not in a list with it), so that pid is the runner's own, and its
// group's: setsid makes it the leader of a new one and nothing forks in between.
// The card: Fizgig sees only the chosen one (by UUID, in PCI order, like the person's ComfyUI start script does).
export function launchCommand({ python, fizDir, root, gpuUuid }) {
  const env = [`PYTHONPATH=${shq(`${fizDir}/src`)}`, 'PYTHONUNBUFFERED=1', 'PYTHONIOENCODING=utf-8', 'CUDA_DEVICE_ORDER=PCI_BUS_ID', ...(gpuUuid ? [`CUDA_VISIBLE_DEVICES=${shq(gpuUuid)}`] : [])].join(' ')
  return `cd ${shq(fizDir)} || exit 1; ${env} setsid nohup ${shq(python)} ${shq(`${root}/runner.py`)} ${shq(`${root}/commands.json`)} ${shq(`${root}/train.log`)} ${shq(fizDir)} >/dev/null 2>&1 < /dev/null & echo $!`
}
// One look at a run: its log's size, whether the runner is alive, and the log's new bytes after offset.
export function pollCommand({ log, offset = 0, pid, max = 400000 }) {
  const n = Math.max(0, Math.floor(Number(offset) || 0))
  const p = Math.max(0, Math.floor(Number(pid) || 0))
  return `f=${shq(log)}; s=$(stat -c %s "$f" 2>/dev/null || echo 0); echo "__IV_SIZE__ $s"; if [ ${p} -gt 0 ] && kill -0 ${p} 2>/dev/null; then echo "__IV_ALIVE__ 1"; else echo "__IV_ALIVE__ 0"; fi; if [ "$s" -gt ${n} ]; then tail -c +${n + 1} "$f" | head -c ${max}; fi`
}
// -> { size, alive, bytes (the new log bytes as a Buffer) }
export function parsePoll(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '')
  let at = 0
  const line = () => {
    const i = b.indexOf(0x0a, at)
    if (i < 0) return null
    const s = b.subarray(at, i).toString('utf8')
    at = i + 1
    return s
  }
  const a = line() || ''
  const c = line() || ''
  const size = Number((/__IV_SIZE__ (\d+)/.exec(a) || [])[1])
  const alive = (/__IV_ALIVE__ (\d)/.exec(c) || [])[1] === '1'
  if (!Number.isFinite(size)) return null
  return { size, alive, bytes: b.subarray(at) }
}
// A decoder that keeps a character cut by the chunk edge for the next chunk
export const logDecoder = () => new StringDecoder('utf8')

export function stopCommand(pid) {
  const p = Math.floor(Number(pid))
  if (!(p > 1)) throw new Error('No run to stop.')
  return `kill -TERM -- -${p} 2>/dev/null || kill -TERM ${p} 2>/dev/null; sleep 2; if kill -0 ${p} 2>/dev/null; then kill -KILL -- -${p} 2>/dev/null; fi; true`
}
