// A breakdown saved as running when the app closed reads as stopped at start-up, so the board isn't stuck on
// "Planning…" with nothing planning. One still running in this app is left alone.
// node test/stale-breakdown.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Productions } from '../src/service/productions.js'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-stale-'))
const studio = { characters: () => [], listJobs: () => [], refreshJob: async () => {}, gpuBusy: async () => false }
const films = new Productions({ dataDir: dir, studio: () => studio })
const make = (name) => films.create({ name, script: 'EXT. YARD - DAY\n\nTess opens the kiln.\n' })
const left = make('Left running')
const live = make('Still running')
const idle = make('Idle')
for (const p of [left, live]) films.patch(p.id, (q) => (q.breakdown = { state: 'running', scenes: 1, scenesDone: 1, shots: 7, shotsDone: 3, error: null }))
films.running.set(live.id, new Promise(() => {}))
const ended = films.endStaleBreakdowns()
assert.deepEqual(ended, [left.id])
assert.equal(films.get(left.id).breakdown.state, 'error')
assert.match(films.get(left.id).breakdown.error, /Plan the scene again/)
assert.equal(films.get(left.id).breakdown.shotsDone, 3)
assert.equal(films.get(live.id).breakdown.state, 'running')
assert.equal(films.get(idle.id).breakdown?.state, undefined)
assert.deepEqual(films.endStaleBreakdowns(), [])
console.log('ok a breakdown left running by a closed app reads as stopped; a live one and an idle film are left alone')
console.log('stale-breakdown: 1/1')
