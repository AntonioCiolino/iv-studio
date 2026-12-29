import { isHarness } from './harness.js'
// Film craft for prompts and Projects, after Slate, the prompt studio for AI filmmaking, by Sam Wasserman
// (wassermanproductions.com, Apache-2.0), as built into Imagination Studio:
//   - the writer the person chose in Settings (askWriter) for every job below, and for Projects' script and plans;
//   - the Cinematography picker: Slate's 165 setups (film stocks, lenses, lighting, rigs, moods...) as phrases added
//     to a prompt (resources/slate/setups.json, unchanged);
//   - coverage plans: Slate's twelve ways to cover a scene, which the storyboard planner follows shot for shot
//     (resources/slate/coverage-plans.json, unchanged);
//   - a film's shot list as Markdown or CSV;
//   - prompt tools: a director's note, Tighten, Enrich, Distill, Shot, Angle, and three Variants, each keeping the
//     H3 prompt's sections, spoken lines and labels;
//   - a continuity check across a scene's shot prompts, like a script supervisor;
//   - a Lookbook: a film, director or cinematographer turned into look language with no names in it.
// The wording of the tools is IV Studio's own, written for MiniMax H3's sectioned prompts; the ideas are Slate's.
import fs from 'node:fs'
import path from 'node:path'
import { harnessJson } from './harness.js'
import { localWriterModel, ollamaJson } from './prompter.js'

// ---------- the writer ----------
// writer: { engine, model } from writerOf (paths.js). Claude Code and Codex answer through harness.js; anything else
// (the local writer in Ollama or on an OpenAI-compatible server; Context IR, which only writes H3 prompts) through
// the local writer. Returns the parsed JSON object of `schema`'s shape.
// images: [{ name, data }] (base64 JPEGs): Claude Code and Codex get them as files, the local writer only if it sees pictures.
export async function askWriter(writer, { system, user, schema, cpu = false, temperature = 0.5, ctx = 16384, timeoutMs = 600000, maxTokens, salvage = false, images = [] }) {
  const w = writer || { engine: 'local' }
  if (isHarness(w.engine)) return harnessJson({ engine: w.engine, model: w.model, system, user: `${user}\n\nAnswer with the JSON object only.`, schema, images, timeoutMs })
  return ollamaJson({ system, user, schema, model: w.engine === 'local' ? w.model || undefined : undefined, cpu, temperature, ctx, salvage, images: images.map((im) => im.data), ...(maxTokens ? { maxTokens } : {}) })
}
// Whether the chosen writer can look at pictures (Claude Code, Codex and Hermes can; the local one if its model does).
export async function writerSees(writer) {
  const w = writer || { engine: 'local' }
  if (isHarness(w.engine)) return true
  return localWriterModel(w.engine === 'local' ? w.model || undefined : undefined).then((m) => !!m.vision, () => false)
}
export const writerName = (w) => ({ claude: 'Claude', codex: 'ChatGPT', hermes: 'Hermes' })[w?.engine] || (w?.provider === 'openai' ? 'the OpenAI-compatible writer' : 'the local writer')

// ---------- Slate's data ----------
const cache = new Map()
export function loadSlate(resourcesDir) {
  if (cache.has(resourcesDir)) return cache.get(resourcesDir)
  const read = (f) => JSON.parse(fs.readFileSync(path.join(resourcesDir, 'slate', f), 'utf8'))
  const setups = read('setups.json').categories.map((c) => ({ id: c.id, label: c.label || c.id, items: (c.setups || c.items || []).map((s) => ({ id: s.id, label: s.label, snippet: s.snippet, section: s.section || 'style', tags: s.tags || [] })) }))
  const plans = read('coverage-plans.json').plans.map((p) => ({ id: p.id, label: p.label, group: p.group, description: p.description, shots: p.shots }))
  const out = { setups, plans, byId: new Map(setups.flatMap((c) => c.items.map((s) => [s.id, { ...s, category: c.id }]))) }
  cache.set(resourcesDir, out)
  return out
}

// The snippets of the chosen setups, in the order chosen; unknown ids are dropped.
export const setupSnippets = (slate, ids = []) => ids.map((id) => slate.byId.get(id)).filter(Boolean)

export { withSetups, withoutSetups } from './setuptext.js'

// ---------- coverage ----------
// The planner's instruction for a scene covered with this plan: exactly these shots, in this order.
export function coverageRules(plan, { people = [] } = {}) {
  if (!plan) return ''
  const who = people.length >= 2 ? ` "A" is ${people[0]} and "B" is ${people[1]}.` : ''
  return [
    `COVERAGE: cover this scene with the "${plan.label}" plan: exactly ${plan.shots.length} shots, in this order, one per slot.${who}`,
    ...plan.shots.map((s, i) => `${i + 1}. ${s.slot}: ${s.size}, ${s.angle}, ${s.movement}. Why: ${s.intent} How: ${s.promptGuidance}`),
    'Each shot still follows every rule above: spoken lines word for word in the shot where they fall, staging by screen side, and how it ends. Put the slot\'s size, angle and movement in camera.'
  ].join('\n')
}

// ---------- shot list ----------
const csvCell = (v) => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
function rows(p) {
  const out = []
  p.scenes.forEach((sc, i) =>
    sc.shots.forEach((sh, j) =>
      out.push({
        scene: i + 1,
        heading: sc.heading || sc.name || `Scene ${i + 1}`,
        shot: `${i + 1}.${j + 1}`,
        seconds: sh.seconds,
        camera: sh.camera || '',
        action: sh.action || '',
        staging: sh.staging || '',
        characters: (sh.characters || []).join(', '),
        speaker: sh.speaker || '',
        line: sh.line || '',
        ends: sh.ends || '',
        coverage: sh.slot || '',
        status: sh.finished ? 'finished' : sh.takes?.length || sh.projectId ? 'filmed' : sh.prompt ? 'written' : 'planned',
        prompt: sh.prompt || ''
      })
    )
  )
  return out
}
export const SHOT_LIST_COLUMNS = ['scene', 'heading', 'shot', 'seconds', 'camera', 'action', 'staging', 'characters', 'speaker', 'line', 'ends', 'coverage', 'status', 'prompt']
export function shotListCsv(p, { prompts = true } = {}) {
  const cols = SHOT_LIST_COLUMNS.filter((c) => prompts || c !== 'prompt')
  return [cols.join(','), ...rows(p).map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n'
}
export function shotListMarkdown(p, { prompts = false } = {}) {
  const total = rows(p).reduce((n, r) => n + (Number(r.seconds) || 0), 0)
  const lines = [`# ${p.name || 'Untitled film'}: shot list`, '', p.logline ? `${p.logline}\n` : '', `${p.scenes.length} scenes, ${rows(p).length} shots, about ${Math.round(total)} s. ${p.aspect || ''}`.trim(), '']
  p.scenes.forEach((sc, i) => {
    lines.push(`## ${i + 1}. ${sc.heading || sc.name || `Scene ${i + 1}`}`, '')
    if (sc.coverage) lines.push(`Coverage: ${sc.coverage}`, '')
    lines.push('| Shot | s | Camera | Action | Line |', '|---|---|---|---|---|')
    sc.shots.forEach((sh, j) => {
      const cell = (t) => String(t || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
      lines.push(`| ${i + 1}.${j + 1}${sh.slot ? ` ${cell(sh.slot)}` : ''} | ${sh.seconds} | ${cell(sh.camera)} | ${cell(sh.action)} | ${sh.line ? `${cell(sh.speaker)}: "${cell(sh.line)}"` : ''} |`)
    })
    if (prompts) sc.shots.forEach((sh, j) => sh.prompt && lines.push('', `### ${i + 1}.${j + 1} prompt`, '', '```', sh.prompt, '```'))
    lines.push('')
  })
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n')
}

// ---------- a prompt's sections ----------
// An H3 prompt is a few named sections (subject_definitions, summary, ..., non_diegetic_music), each starting a line.
// The prompt tools below send the writer one field per section and put the prompt back together here, in the
// original order with the original line breaks: a small writer asked for a whole sectioned prompt inside one JSON
// string tends to lose the line breaks, drop or reorder sections, or add one the prompt never had.
export const SECTION_NAMES = ['integrated_multimodal_description', 'detailed_description', 'overall_soundscape', 'non_diegetic_music', 'subject_definitions', 'summary', 'retention_analysis']
const SECTION_AT = new RegExp(`(^|\\n)([ \\t]*)(${SECTION_NAMES.join('|')})[ \\t]*:`, 'g')
// The sections the variants rewrite; the rest (who is who, the summary, what's kept, the music) is copied as it is.
const VARIED = ['integrated_multimodal_description', 'detailed_description', 'overall_soundscape']
// { head, sections: [{ name, indent, lead, body, trail }] }, or null when the prompt has no sections (or one twice).
// lead and trail are the original whitespace around a section's text, so it goes back together the same way.
export function promptSections(prompt) {
  const s = String(prompt || '')
  const marks = [...s.matchAll(SECTION_AT)].map((m) => ({ name: m[3], indent: m[2], at: m.index + m[1].length, end: m.index + m[0].length }))
  if (!marks.length || new Set(marks.map((m) => m.name)).size !== marks.length) return null
  const sections = marks.map((m, i) => {
    const raw = s.slice(m.end, i + 1 < marks.length ? marks[i + 1].at : s.length)
    return { name: m.name, indent: m.indent, lead: raw.match(/^\s*/)[0] || ' ', body: raw.trim(), trail: raw.match(/\s*$/)[0] }
  })
  return { head: s.slice(0, marks[0].at), sections }
}
// The prompt again, with new text for some sections (bodies: { name: text }); the others as they were.
export function joinSections({ head, sections }, bodies = {}) {
  return (head + sections.map((x) => `${x.indent}${x.name}:${x.lead}${bodies[x.name] ?? x.body}${x.trail}`).join('')).trim()
}
// Line breaks back before section names a writer ran into the line before (only the names `names`).
export function repairBreaks(text, names = SECTION_NAMES) {
  if (!names.length) return String(text || '')
  return String(text || '').replace(new RegExp(`([^\\n])[ \\t]*\\b(${names.join('|')})[ \\t]*:`, 'g'), '$1\n$2:')
}
// A writer's text for one section, cleaned: without its own name in front, and cut where it starts writing another
// section. In a description whose [Shot N] labels each began a line, they begin a line again. '' when it's empty.
function sectionText(text, name, original = '') {
  let t = String(text ?? '').trim().replace(new RegExp(`^${name}[ \\t]*:\\s*`, 'i'), '')
  const other = t.search(new RegExp(`\\b(${SECTION_NAMES.filter((n) => n !== name).join('|')})[ \\t]*:`))
  if (other >= 0) t = t.slice(0, other)
  t = t.trim()
  if (/\n[ \t]*\[Shot \d+\]/.test(original)) t = t.replace(/[ \t]+(\[Shot \d+\])/g, '\n$1')
  return t
}
// The new text of each section in names from one answer: its "sections" fields, or (a writer that sent the whole
// prompt anyway) the sections found in its "prompt".
function answerBodies(item, names) {
  const fields = item?.sections && typeof item.sections === 'object' ? item.sections : null
  const found = !fields && typeof item?.prompt === 'string' ? promptSections(repairBreaks(item.prompt, names)) : null
  return Object.fromEntries(names.map((n) => [n, fields ? fields[n] : found?.sections.find((x) => x.name === n)?.body]))
}
// The prompt rebuilt from an answer: each section in names from the writer (cleaned), the rest and any it left
// empty as they were.
function rebuilt(parsed, item, names) {
  const got = answerBodies(item, names)
  const bodies = {}
  for (const n of names) {
    const t = sectionText(got[n], n, parsed.sections.find((x) => x.name === n)?.body)
    if (t) bodies[n] = t
  }
  return joinSections(parsed, bodies)
}
// A description split at its [Shot N] labels: { start (the words before [Shot 1]), shots: [{ n, text }], sep (the
// whitespace before each label) }, or null without labels (or with a label twice).
const SHOT_AT = /\[Shot (\d+)\]/g
export function descriptionShots(body) {
  const b = String(body || '')
  const marks = [...b.matchAll(SHOT_AT)].map((m) => ({ n: Number(m[1]), at: m.index, end: m.index + m[0].length }))
  if (!marks.length || new Set(marks.map((m) => m.n)).size !== marks.length) return null
  const shots = marks.map((m, i) => ({ n: m.n, text: b.slice(m.end, i + 1 < marks.length ? marks[i + 1].at : b.length).trim() }))
  return { start: b.slice(0, marks[0].at).trim(), shots, sep: /\n[ \t]*\[Shot \d+\]/.test(b) ? '\n' : ' ' }
}
// One shot's new words, cleaned: without its own label in front, cut where it runs into the next shot or a section,
// and with the original's cut time ("At 00:05.000,") in front when the writer left it out.
function shotText(text, original) {
  let t = String(text ?? '').trim().replace(/^\[Shot \d+\]\s*/, '')
  const cut = t.search(new RegExp(`\\[Shot \\d+\\]|\\b(${SECTION_NAMES.join('|')})[ \\t]*:`))
  if (cut >= 0) t = t.slice(0, cut)
  t = t.trim()
  const time = String(original).match(/^At \d{1,2}:\d{2}(?:\.\d+)?,?\s*/)?.[0]
  if (t && time && !t.startsWith(time.trim().replace(/,$/, ''))) t = `${time.trim().endsWith(',') ? time.trim() : `${time.trim()},`} ${t}`
  return t
}
const sectionsSchema = (names) => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'string' }])), required: names, additionalProperties: false })
// The [Shot N] labels a prompt cuts on: in its description when it has sections (retention_analysis names shots too),
// else anywhere in it.
const DESCRIPTIONS = ['integrated_multimodal_description', 'detailed_description']
function shotLabels(prompt) {
  const s = promptSections(prompt)
  const where = s ? s.sections.filter((x) => DESCRIPTIONS.includes(x.name)).map((x) => x.body).join('\n') : String(prompt)
  return [...new Set(where.match(/\[Shot \d+\]/g) || [])]
}
const lostShotsOf = (before, after) => {
  const now = new Set(shotLabels(after))
  return shotLabels(before).filter((l) => !now.has(l))
}
const lostShots = (before, after) => lostShotsOf(before, after).length > 0

// ---------- prompt tools ----------
const KEEP = `Rules that always hold:
- Keep the prompt's [Shot N] labels and cut times.
- Keep every spoken line inside <d>...</d> word for word, with its speaker and language tag.
- Keep {char}, <Picture N>, <Video N>, <Audio N>, <Subject N> and <RefMod N> exactly as written.
- MiniMax H3 has no negative prompt: every word is something it shows. Describe what is there, not what isn't.
- Write plain, concrete, physical English: what the camera sees and hears. No names of real films, directors or cinematographers.`
export const PROMPT_TOOLS = {
  tighten: { label: 'Tighten', what: 'Shorter by about a third', task: 'Shorten this prompt by about a third. Cut repetition and weak modifiers first. Keep every concrete visual and sound fact.' },
  enrich: { label: 'Enrich', what: 'More cinematography', task: 'Deepen this prompt with specific cinematography: lens behaviour, light quality and direction, texture, atmosphere, how the camera moves. Keep its intent, subject and action. Enrich, do not pad.' },
  distill: { label: 'Distill', what: 'Just the essentials', task: 'Strip this prompt to its strongest core: the fewest words that still carry every critical visual and sound fact.' },
  shot: { label: 'Stronger shot', what: 'Clearer framing and blocking', task: 'Make this a stronger, more intentional shot: clarify the shot size, what is in the frame and where, and the blocking (who is where by screen side and where they move). Leave the rest alone unless it contradicts the new framing.' },
  angle: { label: 'New angle', what: 'A more dramatic camera angle', task: 'Choose a more dramatic camera angle and perspective for this shot and rewrite the camera and framing to match. Keep the subject, action, place and continuity identical.' }
}
const PROMPT_SCHEMA = { type: 'object', properties: { prompt: { type: 'string' }, reply: { type: 'string' } }, required: ['prompt', 'reply'] }
const contextLines = (c = {}) =>
  [c.film && `Film: ${c.film}`, c.scene && `Scene: ${c.scene}`, c.look && `Look: ${c.look}`, c.spec && `Shot: ${c.spec}`, c.keep?.length ? `Keep these words exactly as they are: ${c.keep.map((k) => `"${k}"`).join('; ')}` : ''].filter(Boolean).join('\n')

// tool: one of PROMPT_TOOLS, or 'note' with the director's note. Returns { prompt, reply, missing } (missing: kept
// words or spoken lines the rewrite dropped; the caller decides).
export async function rewritePrompt(writer, { prompt, tool = 'note', note = '', context = {}, cpu = false }) {
  const text = String(prompt || '').trim()
  if (!text) throw new Error('Write or generate the prompt first.')
  const t = tool === 'note' ? null : PROMPT_TOOLS[tool]
  if (!t && !note.trim()) throw new Error('Write the note first.')
  const task = t ? t.task : `The director gives this note: "${note.trim()}". Change the prompt so it does exactly what the note asks and nothing else. If the note is a question, answer it in reply and give the prompt back unchanged.`
  const user = [contextLines(context), `TASK: ${task}`, '', 'THE PROMPT:', text].filter((l) => l !== undefined).join('\n')
  const parsed = promptSections(text)
  const names = parsed ? parsed.sections.map((x) => x.name) : []
  // a sectioned prompt: one field per section, put back together here; anything else as one prompt
  const system = parsed
    ? `You are a sharp, experienced director's collaborator who edits MiniMax H3 video prompts.\n${KEEP}\nThe prompt is in sections (${names.join(', ')}). Answer as JSON: "sections" has one field for each of those sections, holding that section's whole new text without its name (a section the task doesn't touch comes back as it was); "reply" is one or two sentences on what you changed (or your answer).`
    : `You are a sharp, experienced director's collaborator who edits MiniMax H3 video prompts.\n${KEEP}\n- Keep the prompt's section names and order exactly, and only the sections it has.\nAnswer as JSON: "prompt" is the whole new prompt, ready to render; "reply" is one or two sentences on what you changed (or your answer).`
  const schema = parsed ? { type: 'object', properties: { sections: sectionsSchema(names), reply: { type: 'string' } }, required: ['sections', 'reply'] } : PROMPT_SCHEMA
  let out, next
  // once more when the answer lost a [Shot N] label (the cuts would go)
  for (let i = 0; i < 2; i++) {
    out = await askWriter(writer, { system, user, schema, cpu, temperature: i ? 0.3 : 0.4 })
    next = parsed ? (out?.sections || out?.prompt ? rebuilt(parsed, out, names) : '') : String(out?.prompt || '').trim()
    if (next && !lostShots(text, next)) break
  }
  if (!next) throw new Error('The writer gave nothing back. Try again.')
  return { prompt: next, reply: String(out?.reply || '').trim(), missing: dropped(text, next, context.keep) }
}
// Spoken lines, kept words, labels, [Shot N] labels and sections in the old prompt that the new one lost.
export function dropped(before, after, keep = []) {
  const lines = (s) => [...String(s).matchAll(/<d>([\s\S]*?)<\/d>/g)].map((m) => m[1].trim())
  const lost = lines(before).filter((l) => !after.includes(l)).map((l) => `<d>${l}</d>`)
  for (const k of keep || []) if (k && before.includes(k) && !after.includes(k)) lost.push(k)
  for (const tag of String(before).match(/\{char\}|<(Picture|Video|Audio|Subject|RefMod) \d+>/g) || []) if (!after.includes(tag) && !lost.includes(tag)) lost.push(tag)
  for (const shot of lostShotsOf(before, after)) lost.push(shot)
  const sectionsOf = (s) => new Set([...String(s).matchAll(SECTION_AT)].map((m) => m[3]))
  const had = sectionsOf(after)
  for (const name of sectionsOf(before)) if (!had.has(name)) lost.push(`${name}:`)
  return lost
}

const VARIANTS_SCHEMA = { type: 'object', properties: { variants: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'object', properties: { label: { type: 'string' }, prompt: { type: 'string' } }, required: ['label', 'prompt'] } } }, required: ['variants'] }
// Three versions of a prompt, each weighting the shot differently (composition, light, motion or mood). Same subject,
// action, lines and continuity. Returns [{ label, prompt, missing }].
export async function promptVariants(writer, { prompt, context = {}, cpu = false }) {
  const text = String(prompt || '').trim()
  if (!text) throw new Error('Write or generate the prompt first.')
  const task = 'TASK: Write three distinct versions of this prompt, each weighting the shot differently: one composition-forward, one light-forward, one motion-forward (or mood-forward when the shot barely moves). Same subject, action, spoken lines, place and continuity; different emphasis and language.'
  const user = [contextLines(context), task, '', 'THE PROMPT:', text].join('\n')
  // a sectioned prompt: only the description and the soundscape are rewritten, and the variant is put back together
  // here with the other sections as they are. A description with [Shot N] labels goes shot by shot (description:
  // the words before [Shot 1]; shot_1, shot_2...), so every cut and its time stays where it was.
  const parsed = promptSections(text)
  const names = parsed ? parsed.sections.map((x) => x.name).filter((n) => VARIED.includes(n)) : []
  const sectioned = names.length > 0
  const desc = sectioned ? parsed.sections.find((x) => DESCRIPTIONS.includes(x.name)) : null
  const split = desc ? descriptionShots(desc.body) : null
  const fields = !sectioned ? [] : split ? [...(split.start ? ['description'] : []), ...split.shots.map((s) => `shot_${s.n}`), ...names.filter((n) => !DESCRIPTIONS.includes(n))] : names
  const what = split
    ? `Only the description and the sound are rewritten, as these fields: ${split.start ? '"description" (the words before the first shot), ' : ''}${split.shots.map((s) => `"shot_${s.n}" ([Shot ${s.n}]'s words, without the label, starting with its cut time when it has one)`).join(', ')}${names.includes('overall_soundscape') ? ', "overall_soundscape"' : ''}. Every shot keeps what happens in it, who is in it and its spoken lines word for word; only the camera, light and language change. The other sections stay as they are and aren't part of the answer.`
    : `Only these sections of the prompt are rewritten: ${names.join(', ')}. The others stay as they are and aren't part of the answer.`
  const system = sectioned
    ? `You write MiniMax H3 video prompts.\n${KEEP}\n${what} Answer as JSON: {"variants":[{"label":"2 to 4 words","sections":{${fields.map((n) => `"${n}":"..."`).join(',')}}}]} with exactly three variants.`
    : `You write MiniMax H3 video prompts.\n${KEEP}\n- Keep the prompt's section names and order exactly, and only the sections it has.\nAnswer as JSON: {"variants":[{"label":"2 to 4 words","prompt":"the whole prompt"}]} with exactly three variants.`
  const schema = sectioned ? { type: 'object', properties: { variants: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'object', properties: { label: { type: 'string' }, sections: sectionsSchema(fields) }, required: ['label', 'sections'] } } }, required: ['variants'] } : VARIANTS_SCHEMA
  // one variant's prompt: shot by shot into the description, or section by section
  const variantPrompt = (v) => {
    if (!split) return rebuilt(parsed, v, names)
    // a writer that sent the whole prompt anyway: its description's shots and its sound
    let got = v.sections && typeof v.sections === 'object' ? v.sections : null
    if (!got && typeof v.prompt === 'string') {
      const whole = promptSections(repairBreaks(v.prompt, names))
      const d = descriptionShots(whole?.sections.find((x) => DESCRIPTIONS.includes(x.name))?.body)
      got = { description: d?.start, ...Object.fromEntries((d?.shots || []).map((s) => [`shot_${s.n}`, s.text])), overall_soundscape: whole?.sections.find((x) => x.name === 'overall_soundscape')?.body }
    }
    if (!got) return ''
    // the whole description in one field instead of shot by shot
    if (typeof got[desc.name] === 'string' && !split.shots.some((s) => typeof got[`shot_${s.n}`] === 'string')) {
      const d = descriptionShots(sectionText(got[desc.name], desc.name))
      got = { ...got, description: d?.start, ...Object.fromEntries((d?.shots || []).map((s) => [`shot_${s.n}`, s.text])) }
    }
    const start = split.start ? sectionText(got.description, desc.name) || split.start : ''
    const shots = split.shots.map((s) => `[Shot ${s.n}] ${shotText(got[`shot_${s.n}`], s.text) || s.text}`)
    const bodies = { [desc.name]: [start, ...shots].filter(Boolean).join(split.sep) }
    for (const n of names.filter((x) => !DESCRIPTIONS.includes(x))) {
      const t = sectionText(got[n], n)
      if (t) bodies[n] = t
    }
    return joinSections(parsed, bodies)
  }
  let list = []
  // once more when a variant lost a [Shot N] label or a spoken line
  for (let i = 0; i < 2; i++) {
    const out = await askWriter(writer, { system, user, schema, cpu, temperature: i ? 0.5 : 0.7 })
    list = (out?.variants || [])
      .map((v) => ({ label: String(v.label || 'Variant').trim().slice(0, 40), prompt: sectioned ? variantPrompt(v) : String(v.prompt || '').trim() }))
      .filter((v) => v.prompt)
    if (list.length && !list.some((v) => dropped(text, v.prompt, context.keep).length)) break
  }
  if (!list.length) throw new Error('The writer gave no variants back. Try again.')
  return list.map((v) => ({ ...v, missing: dropped(text, v.prompt, context.keep) }))
}

// ---------- continuity ----------
const CONTINUITY_SCHEMA = { type: 'object', properties: { issues: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['error', 'warn'] }, shots: { type: 'array', items: { type: 'string' } }, issue: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'shots', 'issue', 'fix'] } } }, required: ['issues'] }
// shots: [{ name, prompt, action?, staging?, ends? }] in order. Returns [{ severity, shots: [names], issue, fix }].
// sketches: [{ shot, data }] (base64 JPEGs of the shots' storyboard sketches), looked at as well when the writer
// sees pictures: a backwards phone or a changed shirt is in the picture, not the words (GitHub #37).
export async function continuityCheck(writer, { scene = '', look = '', shots = [], cpu = false, sketches = [] }) {
  const list = shots.filter((s) => String(s.prompt || s.action || '').trim())
  if (list.length < 2) throw new Error('A continuity check needs at least two shots with prompts.')
  const images = sketches.map((s) => ({ name: `sketch-${s.shot}.jpg`, data: s.data }))
  const eyes = images.length
    ? `\n\nThe storyboard sketches of these shots are attached as pictures named sketch-<shot>.jpg${writer?.engine === 'claude' ? ' in your working folder: open each one with the Read tool' : ''}. Look at them too, and report what they show wrong, naming the shot: a person whose face, hair, age or clothes differ between sketches or from the words; a phone, screen, book or sign facing the wrong way (a screen faces the person using it); a prop in the wrong hand or that appears or vanishes; a person standing inside a wall, a table or furniture, or a body that's physically wrong; the place or light changing. A sketch's mistake carries into its video, so its fix is "redraw the sketch" or which words to change.`
    : ''
  const system = `You are a film's script supervisor. You read every shot prompt of one scene, in order, and find continuity mistakes between them: a person's look, hair, age or wardrobe that changes; props that appear, vanish or move between hands; the light, time of day or weather that changes; the place that changes; screen sides and eyelines that flip (someone on the left in one shot on the right in the next without moving); where one shot ends against where the next begins. Report only real mismatches, most serious first, each with a concrete fix (which words to change in which shot). "error" breaks the cut; "warn" is likely to be noticed. An empty list when it's clean.`
  const user = [scene && `Scene: ${scene}`, look && `Look: ${look}`, '', ...list.map((s) => `--- ${s.name} ---\n${[s.prompt || s.action, s.staging && `Staging: ${s.staging}`, s.ends && `Ends: ${s.ends}`].filter(Boolean).join('\n')}`)].filter((l) => typeof l === 'string').join('\n') + eyes
  const out = await askWriter(writer, { system, user, schema: CONTINUITY_SCHEMA, cpu, temperature: 0.2, ctx: 24576, images })
  const names = new Set(list.map((s) => s.name))
  return (out?.issues || [])
    .map((i) => ({ severity: i.severity === 'error' ? 'error' : 'warn', shots: (i.shots || []).map(String).filter((n) => names.has(n) || /\d/.test(n)), issue: String(i.issue || '').trim(), fix: String(i.fix || '').trim() }))
    .filter((i) => i.issue)
}

// ---------- lookbook ----------
export const LOOK_FIELDS = [
  ['tone', 'Tone'],
  ['palette', 'Palette'],
  ['lighting', 'Lighting'],
  ['lens', 'Lens'],
  ['movement', 'Camera movement'],
  ['blocking', 'Blocking'],
  ['texture', 'Texture and grain']
]
const LOOK_SCHEMA = { type: 'object', properties: Object.fromEntries(LOOK_FIELDS.map(([k]) => [k, { type: 'string' }])), required: LOOK_FIELDS.map(([k]) => k) }
// source: a film, series, director or cinematographer, or a description ("rain-soaked 90s Hong Kong night").
// Returns { source, fields: { tone, palette, ... }, words } where words is one paragraph for prompts, with no names.
export async function lookbook(writer, { source, cpu = false }) {
  const s = String(source || '').trim()
  if (!s) throw new Error('Name a film, director or cinematographer, or describe the look.')
  const system = `You are a cinematographer. Study the visual style named or described and turn it into reusable look language for an AI video model: concrete, physical, photographable. Never name the film, series, person or studio in what you write: describe the look itself. Each field is one or two sentences. Answer as JSON with exactly these fields: ${LOOK_FIELDS.map(([k]) => k).join(', ')}.`
  const out = await askWriter(writer, { system, user: `The look: ${s}`, schema: LOOK_SCHEMA, cpu, temperature: 0.5 })
  const fields = Object.fromEntries(LOOK_FIELDS.map(([k]) => [k, String(out?.[k] || '').trim()]))
  const words = scrubNames(LOOK_FIELDS.map(([k]) => fields[k]).filter(Boolean).join(' '), s)
  if (!words) throw new Error('The writer gave no look back. Try again.')
  return { source: s, fields, words }
}
// The source's own name never goes into a prompt (H3 would try to draw it, and it's someone else's work).
export function scrubNames(text, source) {
  let out = String(text || '')
  const names = String(source || '')
    .split(/[,;/]| and /)
    .map((n) => n.trim())
    .filter((n) => n.length > 2 && /[A-Z]/.test(n))
  for (const n of names) out = out.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'the look')
  return out.replace(/\s{2,}/g, ' ').trim()
}
