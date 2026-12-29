// Film craft (filmcraft.js, after Sam Wasserman's Slate) with no ComfyUI and no real writer: Slate's data as
// bundled, cinematography phrases in a prompt, coverage rules, the shot list, what a rewrite dropped, names kept out
// of a lookbook, and the prompt tools, variants, continuity and lookbook through a stand-in OpenAI-compatible
// writer; then Projects: the chosen writer plans a covered scene, history and going back, the shot list.
//   node test/filmcraft.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { continuityCheck, coverageRules, dropped, joinSections, loadSlate, lookbook, promptSections, promptVariants, repairBreaks, rewritePrompt, scrubNames, setupSnippets, shotListCsv, shotListMarkdown, withSetups, withoutSetups } from '../src/service/filmcraft.js'
import { setLlmSource } from '../src/service/llm.js'
import { lookWords, Productions } from '../src/service/productions.js'

let passed = 0
const test = async (name, fn) => {
  await fn()
  passed++
  console.log(`ok - ${name}`)
}
const RES = path.resolve('resources')
const PROMPT = 'integrated_multimodal_description: [Shot 1] Live-action. {char} waits at a bus stop in the rain and says <d>[English] Late again.</d> <Picture 1> is the shelter.\n\noverall_soundscape: Rain on the roof.\n\nnon_diegetic_music: N/A'

// the stand-in writer answers by what the system message asks for (or with the next queued answer)
const seen = []
const queued = []
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const send = (o) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }] })))
    if (req.url === '/v1/models') return (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify({ data: [{ id: 'craft' }] })))
    const j = JSON.parse(body)
    const sys = j.messages[0].content
    const user = j.messages.at(-1).content
    seen.push({ sys, user, schema: j.response_format?.json_schema?.schema })
    if (queued.length) return send(queued.shift())
    if (/script supervisor/.test(sys)) return send({ issues: [{ severity: 'error', shots: ['1.2'], issue: 'Her coat turns red.', fix: 'Say "grey coat" in shot 1.2.' }] })
    if (/^You are a cinematographer/.test(sys)) return send({ tone: 'Melancholy, hushed.', palette: 'Teal and amber, Wong Kar-wai style.', lighting: 'Neon spill.', lens: 'Long lens.', movement: 'Step-printed handheld.', blocking: 'Close and cramped.', texture: 'Heavy grain.' })
    if (/three variants/.test(sys)) return send({ variants: [{ label: 'Light first', prompt: PROMPT.replace('Rain on', 'Hard rain on') }, { label: 'Composition first', prompt: PROMPT }, { label: 'Lost a line', prompt: PROMPT.replace(/<d>.*?<\/d>/, '') }] })
    if (/collaborator who edits/.test(sys)) return send({ prompt: PROMPT.replace('waits', 'waits, shoulders hunched,'), reply: 'Made her colder.' })
    if (/breaking one scene/.test(sys))
      return send({
        shots: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ action: `Shot ${n} action.`, staging: 'Tess screen-left, Theo screen-right.', camera: 'Medium, static', characters: ['Tess'], speaker: n === 2 ? 'Tess' : '', line: n === 2 ? 'Late again.' : '', seconds: 4, ends: 'They stand still.' }))
      })
    send({})
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
setLlmSource(() => ({ provider: 'openai', url: `http://127.0.0.1:${server.address().port}/v1`, model: 'craft', vision: false }))
const writer = { engine: 'local', provider: 'openai', model: 'craft' }

await test("Slate's data as bundled: 165 setups in 12 groups, 12 coverage plans", () => {
  const s = loadSlate(RES)
  assert.equal(s.setups.length, 12)
  assert.equal(s.setups.reduce((n, g) => n + g.items.length, 0), 165)
  assert.equal(s.plans.length, 12)
  assert.ok(s.byId.get('kodak-portra-400').snippet.startsWith('Shot on Kodak Portra 400'))
  assert.deepEqual(s.plans.find((p) => p.id === 'dialogue-coverage').shots.map((x) => x.slot), ['Master', 'OTS A', 'OTS B', 'CU A', 'CU B', 'Reaction'])
  assert.ok(fs.existsSync(path.join(RES, 'slate', 'NOTICE')) && fs.readFileSync(path.join(RES, 'slate', 'NOTICE'), 'utf8').includes('Sam Wasserman'))
})

await test('cinematography phrases go at the end of the description, once, and come out again', () => {
  const s = loadSlate(RES)
  const picks = setupSnippets(s, ['kodak-portra-400', 'rembrandt-lighting', 'no-such-id'])
  assert.equal(picks.length, 2)
  const out = withSetups(PROMPT, picks)
  const [body, rest] = out.split('\n\noverall_soundscape:')
  assert.ok(body.endsWith(picks[1].snippet) && body.includes(picks[0].snippet), body)
  assert.ok(rest.startsWith(' Rain on the roof.'))
  assert.equal(withSetups(out, picks), out, 'added once')
  assert.equal(withoutSetups(out, picks), PROMPT)
  assert.equal(withSetups('', picks), picks.map((p) => p.snippet).join(' '))
  const ref = 'subject_definitions:\n<Subject 1> is Tess.\n\ndetailed_description:\n[Shot 1] She waits.\n\nnon_diegetic_music: N/A'
  assert.ok(withSetups(ref, picks.slice(0, 1)).includes(`She waits. ${picks[0].snippet}\n\nnon_diegetic_music`))
})

await test('a coverage plan becomes exact planner rules, with A and B named', () => {
  const plan = loadSlate(RES).plans.find((p) => p.id === 'dialogue-coverage')
  const r = coverageRules(plan, { people: ['Tess', 'Theo'] })
  assert.match(r, /exactly 6 shots/)
  assert.match(r, /"A" is Tess and "B" is Theo/)
  assert.match(r, /2\. OTS A: MCU, over-shoulder, locked/)
  assert.equal(coverageRules(null), '')
})

const film = {
  name: 'Dry Seat',
  logline: 'Two strangers, one dry seat.',
  aspect: '9:16',
  scenes: [{ heading: 'EXT. BUS STOP - NIGHT', coverage: 'Dialogue Coverage', shots: [{ seconds: 5, camera: 'Wide, static', action: 'Tess waits, "soaked".', speaker: 'Tess', line: 'Late, again', slot: 'Master', prompt: 'p1' }, { seconds: 4, camera: 'Close-up', action: 'Theo | sits.', prompt: '' }] }]
}
await test('the shot list as Markdown and CSV', () => {
  const md = shotListMarkdown(film)
  assert.match(md, /^# Dry Seat: shot list/)
  assert.match(md, /1 scenes, 2 shots, about 9 s/)
  assert.match(md, /\| 1\.1 Master \| 5 \| Wide, static \| Tess waits, "soaked"\. \| Tess: "Late, again" \|/)
  assert.match(md, /Theo \\\| sits\./)
  const csv = shotListCsv(film)
  const lines = csv.trim().split('\r\n')
  assert.equal(lines.length, 3)
  assert.ok(lines[0].startsWith('scene,heading,shot,seconds,camera'))
  assert.ok(lines[1].includes('"Tess waits, ""soaked""."') && lines[1].includes('"Late, again"'))
  assert.ok(!shotListCsv(film, { prompts: false }).includes(',p1'))
})

await test('what a rewrite dropped: spoken lines, kept words and labels', () => {
  assert.deepEqual(dropped(PROMPT, PROMPT), [])
  const lost = dropped(PROMPT, PROMPT.replace(/<d>.*?<\/d>/, '').replace('{char}', 'Tess').replace('<Picture 1>', 'the photo'), ['bus stop'])
  assert.deepEqual(lost, ['<d>[English] Late again.</d>', '{char}', '<Picture 1>'])
  assert.deepEqual(dropped('a bus stop', 'a shelter', ['bus stop']), ['bus stop'])
})

// a references prompt with every section, each starting a line, and one [Shot N] per line in the description
const REF = [
  'subject_definitions:\n<Subject 1> is the ranger, whose face is derived from <Picture 1>.\n<Subject 2> is the ferryman.',
  'summary:\n[reference generation] <Subject 1> crosses the river on the ferry and steps ashore.',
  'retention_analysis:\n<Subject 1> (appears in [Shot 1], [Shot 2]): fully_preserved - Identity, red hair.',
  'detailed_description:\nLive-action, dawn mist.\n[Shot 1] A wide shot of the ferry on a grey river.\n[Shot 2] At 00:05.000, <Subject 1> says: <d>[English] Keep the change.</d>',
  'overall_soundscape:\nWater slaps the hull.',
  'non_diegetic_music:\nN/A'
].join('\n')
const FIXED = ['subject_definitions', 'summary', 'retention_analysis', 'non_diegetic_music']
const bodyOf = (p, name) => promptSections(p).sections.find((x) => x.name === name)?.body
await test("a prompt's sections: found in order, and put back together exactly", () => {
  const s = promptSections(REF)
  assert.deepEqual(s.sections.map((x) => x.name), ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description', 'overall_soundscape', 'non_diegetic_music'])
  assert.equal(joinSections(s), REF)
  assert.equal(joinSections(promptSections(PROMPT)), PROMPT)
  assert.equal(promptSections('A woman waits at a bus stop.'), null)
  assert.equal(repairBreaks('detailed_description: x overall_soundscape: y'), 'detailed_description: x\noverall_soundscape: y')
})
await test('what a rewrite dropped: [Shot N] labels and whole sections too', () => {
  const flat = REF.replace('[Shot 2] ', '').replace(/\noverall_soundscape:\nWater slaps the hull\./, '')
  assert.deepEqual(dropped(REF, flat), ['[Shot 2]', 'overall_soundscape:'])
  // retention_analysis names shots too, but only the description's labels are the cuts
  assert.deepEqual(dropped(REF, REF.replace('\n[Shot 2] ', ' ')), ['[Shot 2]'])
  assert.deepEqual(dropped(REF, REF.replace(/\[Shot 2\]/g, '')), ['[Shot 2]'])
})
await test('variants of a sectioned prompt: shot by shot, with the other sections kept as they were', async () => {
  // what a small writer sends back: one variant fine; one with labels in its fields, a shot running into the next,
  // a cut time left out and the music written into the sound; one with the whole description in one line
  const line = '<Subject 1> says: <d>[English] Keep the change.</d>'
  queued.push({
    variants: [
      { label: 'Composition first', sections: { description: 'Live-action, symmetrical frames.', shot_1: 'A centred wide of the ferry.', shot_2: `At 00:05.000, a two-shot as ${line}`, overall_soundscape: 'Water slaps the hull.' } },
      { label: 'Light first', sections: { description: 'detailed_description: Live-action, gold dawn.', shot_1: '[Shot 1] Low sun through mist. [Shot 2] stray words', shot_2: `Backlit, ${line}`, overall_soundscape: 'Birds and water. non_diegetic_music: A cello.' } },
      { label: 'Motion first', sections: { detailed_description: `Live-action. [Shot 1] The camera tracks the ferry. [Shot 2] At 00:05.000, it whips to ${line}`, overall_soundscape: '' } }
    ]
  })
  const v = await promptVariants(writer, { prompt: REF })
  const asked = seen.at(-1)
  assert.match(asked.sys, /"shot_1" \(\[Shot 1\]'s words/)
  assert.deepEqual(asked.schema.properties.variants.items.properties.sections.required, ['description', 'shot_1', 'shot_2', 'overall_soundscape'])
  assert.deepEqual(v.map((x) => x.label), ['Composition first', 'Light first', 'Motion first'])
  for (const x of v) {
    assert.deepEqual(promptSections(x.prompt).sections.map((s) => s.name), promptSections(REF).sections.map((s) => s.name), x.label)
    for (const name of FIXED) assert.equal(bodyOf(x.prompt, name), bodyOf(REF, name), `${x.label}: ${name}`)
    assert.deepEqual(x.missing, [], x.label)
    assert.deepEqual(bodyOf(x.prompt, 'detailed_description').split('\n').map((l) => l.match(/^\[Shot \d\]/)?.[0] || 'start'), ['start', '[Shot 1]', '[Shot 2]'], x.label)
  }
  assert.equal(bodyOf(v[0].prompt, 'detailed_description'), `Live-action, symmetrical frames.\n[Shot 1] A centred wide of the ferry.\n[Shot 2] At 00:05.000, a two-shot as ${line}`)
  assert.equal(bodyOf(v[1].prompt, 'detailed_description'), `Live-action, gold dawn.\n[Shot 1] Low sun through mist.\n[Shot 2] At 00:05.000, Backlit, ${line}`, 'labels cut, the cut time put back')
  assert.equal(bodyOf(v[1].prompt, 'overall_soundscape'), 'Birds and water.')
  assert.equal(bodyOf(v[2].prompt, 'detailed_description'), `Live-action.\n[Shot 1] The camera tracks the ferry.\n[Shot 2] At 00:05.000, it whips to ${line}`)
  assert.equal(bodyOf(v[2].prompt, 'overall_soundscape'), 'Water slaps the hull.', 'an empty section keeps its text')
})
await test('variants: a writer that sends the whole prompt on one line still gets its sections back', async () => {
  const flat = REF.replace(/\n/g, ' ').replace('Water slaps the hull.', 'Rain on the river.').replace('A wide shot', 'A low wide shot')
  queued.push({ variants: [{ label: 'A', prompt: flat }, { label: 'B', prompt: flat }, { label: 'C', prompt: flat }] })
  const v = await promptVariants(writer, { prompt: REF })
  assert.equal(bodyOf(v[0].prompt, 'overall_soundscape'), 'Rain on the river.')
  assert.match(bodyOf(v[0].prompt, 'detailed_description'), /\n\[Shot 1\] A low wide shot/)
  for (const name of FIXED) assert.equal(bodyOf(v[0].prompt, name), bodyOf(REF, name))
  assert.deepEqual(v[0].missing, [])
})
await test('variants: asked once more when a variant lost a spoken line', async () => {
  const fine = { description: 'Live-action.', shot_1: 'A wide.', shot_2: 'At 00:05.000, <Subject 1> says: <d>[English] Keep the change.</d>', overall_soundscape: 'Water.' }
  queued.push({ variants: [{ label: 'A', sections: { ...fine, shot_2: 'At 00:05.000, <Subject 1> pays him.' } }, { label: 'B', sections: fine }, { label: 'C', sections: fine }] }, { variants: [{ label: 'A', sections: fine }, { label: 'B', sections: fine }, { label: 'C', sections: fine }] })
  const before = seen.length
  const v = await promptVariants(writer, { prompt: REF })
  assert.equal(seen.length - before, 2)
  assert.ok(v.every((x) => x.missing.length === 0))
})
await test('a note on a sectioned prompt: every section is a field, and the prompt comes back in its order', async () => {
  const sections = Object.fromEntries(promptSections(REF).sections.map((s) => [s.name, s.body]))
  // the writer returns the sections in another order, the music changed as the note asked
  queued.push({ sections: { non_diegetic_music: 'A low cello.', ...sections, non_diegetic_music: 'A low cello.' }, reply: 'Added a cello.' })
  const r = await rewritePrompt(writer, { prompt: REF, tool: 'note', note: 'add a cello' })
  assert.deepEqual(seen.at(-1).schema.properties.sections.required, promptSections(REF).sections.map((s) => s.name))
  assert.equal(r.prompt, REF.replace('non_diegetic_music:\nN/A', 'non_diegetic_music:\nA low cello.'))
  assert.equal(r.reply, 'Added a cello.')
  assert.deepEqual(r.missing, [])
})
await test("a lookbook's names never reach the prompt", () => {
  assert.equal(scrubNames('Teal and amber, Wong Kar-wai style.', 'Wong Kar-wai'), 'Teal and amber, the look style.')
  assert.equal(scrubNames('deep shadows like Roger Deakins and Christopher Doyle', 'Roger Deakins and Christopher Doyle'), 'deep shadows like the look and the look')
})

await test('prompt tools, variants, continuity and lookbook through the chosen writer', async () => {
  const r = await rewritePrompt(writer, { prompt: PROMPT, tool: 'note', note: 'make it colder', context: { film: 'Dry Seat', keep: ['bus stop'] } })
  assert.match(r.prompt, /shoulders hunched/)
  assert.equal(r.reply, 'Made her colder.')
  assert.deepEqual(r.missing, [])
  assert.match(seen.at(-1).user, /director gives this note: "make it colder"/)
  assert.match(seen.at(-1).user, /Keep these words exactly as they are: "bus stop"/)
  assert.match(seen.at(-1).sys, /no negative prompt/)
  await rewritePrompt(writer, { prompt: PROMPT, tool: 'tighten' })
  assert.match(seen.at(-1).user, /Shorten this prompt by about a third/)
  await assert.rejects(rewritePrompt(writer, { prompt: '', tool: 'tighten' }), /Write or generate the prompt first/)
  await assert.rejects(rewritePrompt(writer, { prompt: PROMPT, tool: 'note', note: ' ' }), /Write the note first/)
  const v = await promptVariants(writer, { prompt: PROMPT })
  assert.deepEqual(v.map((x) => x.label), ['Light first', 'Composition first', 'Lost a line'])
  assert.deepEqual(v[2].missing, ['<d>[English] Late again.</d>'])
  const issues = await continuityCheck(writer, { scene: 'Bus stop', shots: [{ name: '1.1', prompt: 'grey coat' }, { name: '1.2', prompt: 'red coat' }] })
  assert.deepEqual(issues, [{ severity: 'error', shots: ['1.2'], issue: 'Her coat turns red.', fix: 'Say "grey coat" in shot 1.2.' }])
  await assert.rejects(continuityCheck(writer, { shots: [{ name: '1.1', prompt: 'x' }] }), /at least two shots/)
  const look = await lookbook(writer, { source: 'Wong Kar-wai' })
  assert.equal(look.fields.lens, 'Long lens.')
  assert.ok(!/wong kar-wai/i.test(look.words), look.words)
  assert.match(look.words, /^Melancholy, hushed\. Teal and amber/)
})

await test('Projects: the chosen writer plans a covered scene; history, going back and the shot list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-filmcraft-'))
  const studio = { gpuBusy: async () => false, characters: () => [], listJobs: () => [], refreshJob: async () => {} }
  const prod = new Productions({ dataDir: dir, studio: () => studio, writer: () => writer })
  // shot prompts are written by writeShotPrompt (the H3 writer, with MiniMax's guide); here they're stubbed
  prod.writeShotPrompt = async (id, sceneId, shotId) => prod.setShotPrompt(id, sceneId, shotId, `${PROMPT} (${shotId})`, 'written')
  let p = prod.create({ name: 'Dry Seat', script: 'EXT. BUS STOP - NIGHT\n\nTess waits.\n\nTESS\nLate again.\n' })
  const sc = p.scenes[0]
  const plan = loadSlate(RES).plans.find((x) => x.id === 'dialogue-coverage')
  p = prod.setCoverage(p.id, sc.id, plan)
  assert.equal(p.scenes[0].coverage.label, 'Dialogue Coverage')
  prod.update(p.id, { look: { notes: 'Wet streets.', setups: [{ id: 'kodak-portra-400', label: 'Kodak Portra 400', snippet: 'Portra skin.' }], lookbook: { words: 'Neon spill.' } } })
  assert.equal(lookWords(prod.get(p.id).look), 'Wet streets. Neon spill. Portra skin.')
  prod.breakDown(p.id)
  await prod.running.get(p.id)
  p = prod.get(p.id)
  assert.equal(p.breakdown.state, 'done', p.breakdown.error)
  const shots = p.scenes[0].shots
  assert.equal(shots.length, 6, 'the plan has six slots; the writer gave seven')
  assert.deepEqual(shots.map((s) => s.slot), plan.shots.map((x) => x.slot))
  const asked = seen.find((x) => /breaking one scene/.test(x.sys))
  assert.match(asked.sys, /COVERAGE: cover this scene with the "Dialogue Coverage" plan: exactly 6 shots/)
  assert.match(asked.user, /Look: Wet streets\. Neon spill\. Portra skin\./)
  // a note on a shot: the old prompt goes into its history, and back again
  const sh = shots[1]
  const before = sh.prompt
  const r = await prod.reworkShot(p.id, sc.id, sh.id, { tool: 'note', note: 'colder' })
  assert.match(r.prompt, /shoulders hunched/)
  let now = prod.get(p.id).scenes[0].shots[1]
  assert.equal(now.history[0].prompt, before)
  assert.equal(now.history[0].why, 'note: colder')
  prod.editShot(p.id, sc.id, sh.id, { prompt: 'typed by hand' })
  now = prod.get(p.id).scenes[0].shots[1]
  assert.equal(now.history[0].why, 'edited')
  prod.restoreShotPrompt(p.id, sc.id, sh.id, 1)
  now = prod.get(p.id).scenes[0].shots[1]
  assert.equal(now.prompt, before)
  assert.equal(now.history[0].prompt, 'typed by hand')
  const issues = await prod.checkContinuity(p.id, sc.id)
  assert.equal(issues.length, 1)
  assert.equal(prod.get(p.id).scenes[0].continuity.issues[0].issue, 'Her coat turns red.')
  const md = prod.shotList(p.id, 'md')
  assert.match(md, /Coverage: Dialogue Coverage/)
  assert.match(md, /\| 1\.2 OTS A \|/)
  assert.equal(prod.shotList(p.id, 'csv').trim().split('\r\n').length, 7)
  fs.rmSync(dir, { recursive: true, force: true })
})

server.close()
console.log(`\n${passed} passed`)
