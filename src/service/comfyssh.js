// Starting a ComfyUI that runs on another PC of the person's own, over SSH (Settings → ComfyUI → Start it over SSH).
// The person names an SSH host (an alias from their ~/.ssh/config, or user@host) and, if the default doesn't fit,
// the command to run there. SSH never asks anything: BatchMode fails at once when there is no key or the command
// wants a password, and the error says so. IV Studio only runs the command; the key, the host and the command are the
// person's own.
import { execFile } from 'node:child_process'

export const DEFAULT_SSH_COMMAND = 'sudo -n systemctl start comfyui.service'

// A host is an alias or user@host. Anything that could read as an ssh option (a leading '-') or carry shell syntax is refused.
export const SSH_HOST = /^[A-Za-z0-9_][A-Za-z0-9._@:\-\[\]]{0,127}$/
export const sshHostOk = (host) => typeof host === 'string' && SSH_HOST.test(host.trim())

// What the person sees when ssh fails: the cause in plain words, then ssh's own last line.
export function sshFailure(host, code, stderr = '') {
  const last = String(stderr).trim().split('\n').filter(Boolean).pop() || ''
  let why = `The command on ${host} failed${code ? ` (exit ${code})` : ''}.`
  if (/permission denied \(publickey|permission denied, please try again/i.test(last)) why = `${host} refused the SSH key. Check that this Mac’s key is in its authorized_keys.`
  else if (/could not resolve|name or service not known|nodename nor servname/i.test(last)) why = `${host} isn’t reachable. Is the PC on?`
  else if (/connection (refused|timed out)|no route to host|operation timed out/i.test(last)) why = `${host} didn’t answer SSH. Is the PC on?`
  else if (/a password is required|a terminal is required|sudo: /i.test(last)) why = `${host} wants a password for that command. Allow it without one (a sudoers rule for systemctl start comfyui), or change the command in Settings.`
  return new Error(last && !why.includes(last) ? `${why} (${last})` : why)
}

// Runs the command on the host. run stands in for execFile in tests: (file, args, opts, cb).
export function startOverSsh({ host, command = '', timeoutMs = 30000, run = execFile } = {}) {
  const target = String(host || '').trim()
  if (!sshHostOk(target)) return Promise.reject(new Error('The SSH host isn’t valid. Use a name from your ~/.ssh/config, or user@host.'))
  const cmd = String(command || '').trim() || DEFAULT_SSH_COMMAND
  return new Promise((resolve, reject) => {
    // '--' ends ssh's options, so a host can never be read as one
    run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '--', target, cmd], { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve({ host: target, command: cmd, output: String(stdout || '').trim() })
      if (err.code === 'ENOENT') return reject(new Error('ssh isn’t installed on this computer, so IV Studio can’t reach the PC.'))
      if (err.killed) return reject(new Error(`${target} didn’t finish the command within ${Math.round(timeoutMs / 1000)} s.`))
      reject(sshFailure(target, typeof err.code === 'number' ? err.code : null, stderr))
    })
  })
}
