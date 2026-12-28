// Starting a ComfyUI on another PC over SSH (comfyssh.js). Stand-in ssh only: nothing is run or reached.
//   node test/comfy-ssh-start.mjs
import { DEFAULT_SSH_COMMAND, sshHostOk, startOverSsh } from '../src/service/comfyssh.js'
let failed = 0
const check = (name, ok, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !more ? '' : `: ${more}`}`)
  if (!ok) failed++
}
const stand = (result) => {
  const calls = []
  const run = (file, args, opts, cb) => (calls.push({ file, args, opts }), cb(result.err || null, result.out || '', result.stderr || ''))
  return { run, calls }
}
const fails = async (opts, re) => startOverSsh(opts).then(() => false, (e) => re.test(e.message) || e.message)

check('aliases and user@host are valid hosts', ['pc1080', 'aciolino@pc1080.local', 'user@192.168.4.23'].every(sshHostOk))
check('option-like and shell-like hosts are refused', ['', '-oProxyCommand=x', 'a b', 'h;rm -rf /', 'h$(x)', 'h`x`', null].every((h) => !sshHostOk(h)))

let s = stand({ out: 'ok\n' })
let r = await startOverSsh({ host: ' pc1080 ', run: s.run })
check('runs ssh with BatchMode, a timeout, "--" before the host and the default command', s.calls.length === 1 && s.calls[0].file === 'ssh' && s.calls[0].args.join(' ') === `-o BatchMode=yes -o ConnectTimeout=8 -- pc1080 ${DEFAULT_SSH_COMMAND}`, JSON.stringify(s.calls[0]))
check('returns the host, command and output', r.host === 'pc1080' && r.command === DEFAULT_SSH_COMMAND && r.output === 'ok')

s = stand({})
await startOverSsh({ host: 'pc1080', command: 'systemctl --user start comfyui', run: s.run })
check('a command from Settings replaces the default', s.calls[0].args.at(-1) === 'systemctl --user start comfyui')

s = stand({})
check('an invalid host is refused before ssh runs', (await fails({ host: '-oProxyCommand=x', run: s.run }, /isn’t valid/)) === true && s.calls.length === 0)

const cases = [
  ['a refused key', { err: Object.assign(new Error('x'), { code: 255 }), stderr: 'aciolino@pc1080: Permission denied (publickey).' }, /refused the SSH key/],
  ['an unresolvable host', { err: Object.assign(new Error('x'), { code: 255 }), stderr: 'ssh: Could not resolve hostname pc1080.local: nodename nor servname provided' }, /isn’t reachable/],
  ['a host that is off', { err: Object.assign(new Error('x'), { code: 255 }), stderr: 'ssh: connect to host pc1080 port 22: Operation timed out' }, /didn’t answer SSH/],
  ['sudo wanting a password', { err: Object.assign(new Error('x'), { code: 1 }), stderr: 'sudo: a password is required' }, /wants a password/],
  ['no ssh program', { err: Object.assign(new Error('x'), { code: 'ENOENT' }) }, /ssh isn’t installed/],
  ['a timeout', { err: Object.assign(new Error('x'), { killed: true }) }, /didn’t finish/]
]
for (const [what, result, re] of cases) {
  const t = stand(result)
  const got = await fails({ host: 'pc1080', run: t.run }, re)
  check(`${what} says so in plain words`, got === true, String(got))
}

console.log(failed ? `\n${failed} FAILED` : '\nall ok')
process.exit(failed ? 1 : 0)
