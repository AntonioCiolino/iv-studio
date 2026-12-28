// The photo set maker: what a training set still needs, and the shots that fill it, starting from one photo.
//   check   each picture is measured (photofacts.js: size, sharpness, light, a fingerprint for near copies) and, when
//           the person asks, looked at by the local writer (which side the face is seen from, how much of the person).
//   report  what's worth taking out (near copies, blurry, small, dark) and what the set never shows (no side view,
//           no full body). Advice only: nothing is ever taken out of a set for the person.
//   shots   the missing views, made from their photo by a picture model on their own ComfyUI.
// Our own code and our own limits. No Node imports: the window reads the report and the shots from here too.

export const VIEWS = { front: 'Facing you', three_quarter: 'Three-quarter', profile: 'Side view', back: 'From behind' }
export const FRAMINGS = { close: 'Close-up', upper: 'Chest or waist up', full: 'Full body' }
// What a character set should show at least (pictures of each). The side and full-body ones are what sets from phone
// photos usually lack.
export const TARGETS = { view: { front: 3, three_quarter: 3, profile: 2 }, framing: { close: 3, upper: 4, full: 2 } }
export const GOOD_SET = 12

// The shots offered. scene goes in the prompt and the caption; ask only in the prompt (a caption never mentions the
// face). An open coat or cardigan names what's under it: left out, Flux 3 kept the photo's own jumper. Clothes, place and light differ in every one, so none of them welds to the trigger word.
export const SHOTS = [
  { id: 'close-front', label: 'Close-up, facing you', view: 'front', framing: 'close', scene: 'close-up, facing the camera, plain grey wall behind, soft window light, wearing a white t-shirt' },
  { id: 'close-left', label: 'Close-up, turned left', view: 'three_quarter', framing: 'close', scene: 'close-up, head turned three-quarters to the left, in a garden in shade, wearing a denim shirt' },
  { id: 'close-side', label: 'Close-up, side view', view: 'profile', framing: 'close', scene: 'close-up in full profile, seen exactly from the side, by a window, soft side light, wearing a black turtleneck' },
  { id: 'chest-right', label: 'Chest up, turned right', view: 'three_quarter', framing: 'upper', scene: 'chest-up, body and head turned three-quarters to the right, on a city street on an overcast day, wearing a dark green rain jacket zipped to the top' },
  { id: 'chest-smile', label: 'Chest up, laughing', view: 'front', framing: 'upper', scene: 'chest-up, facing the camera and laughing, in a kitchen in morning light, wearing a grey knitted jumper' },
  { id: 'waist-cafe', label: 'Sitting in a café', view: 'three_quarter', framing: 'upper', scene: 'waist-up, sitting at a café table and looking out of the window, holding a cup, wearing a cream cardigan over a white top' },
  { id: 'waist-evening', label: 'Evening lamp light', view: 'front', framing: 'upper', scene: 'waist-up, on a sofa in the evening under a warm lamp, wearing an oversized navy hoodie' },
  { id: 'waist-side', label: 'Waist up, side view', view: 'profile', framing: 'upper', scene: 'waist-up in full profile, seen exactly from the side, by a railing at the sea in bright daylight, wearing a striped shirt', ask: 'They look out to sea, never at the camera.' },
  { id: 'full-front', label: 'Full body, standing', view: 'front', framing: 'full', scene: 'full body from head to shoes, standing and facing the camera on a quiet pavement in daylight, wearing a camel coat over a white shirt, jeans and boots' },
  { id: 'full-walk', label: 'Full body, walking', view: 'three_quarter', framing: 'full', scene: 'full body from head to shoes, walking across the picture through a park in autumn, body and head turned three-quarters to the left, looking where they are going, wearing a red jumper, black trousers and trainers' },
  { id: 'full-sit', label: 'Full body, sitting', view: 'front', framing: 'full', scene: 'full body from head to shoes, sitting on wide stone steps in evening sun, wearing a linen shirt, shorts and sandals' },
  { id: 'full-back', label: 'From behind', view: 'back', framing: 'full', scene: 'full body seen from behind, looking back over one shoulder, on a wooden pier under a cloudy sky, wearing a long dark coat' }
]
export const shotOf = (id) => SHOTS.find((s) => s.id === id) || null

// The prompt for one shot. ref: how this model names its first picture ("image 1", "<image1>", "<Picture 1>").
export function shotPrompt({ who, shot, ref = 'image 1', refs = 1 }) {
  const all = refs > 1 ? `${ref} and the other pictures (all the same person)` : ref
  return `A candid, realistic photo of the same person as in ${all}: ${String(who || 'a person').trim()}. Keep their face, hair, skin and build exactly as they are in ${ref}. The pose, the clothes, the place and the light are new: ${shot.scene}. ${shot.ask ? `${shot.ask} ` : ''}They wear only the new clothes, nothing from ${ref}. One person only. No writing anywhere in the picture.`
}

// ---------- the pictures of a set ----------
// In the set: it has a file, a pick (or it's the person's own), and nobody left it out.
export const inSet = (s) => !!s.file && !s.out && (s.pick != null || s.source === 'upload')

// Design is done with the 4 pictures a character needs to train (training.js setTooSmall), or once clips are begun:
// one photo is only the start of a set.
export const designDone = (t) => t.stills.filter(inSet).length >= 4 || (t.clips || []).length > 0

// What a picture shows: what the writer saw, the shot it was made as, or the words of its caption.
export function shownIn(s) {
  if (s.look?.view || s.look?.framing) return { view: s.look.view || null, framing: s.look.framing || null }
  const shot = shotOf(s.shot)
  if (shot) return { view: shot.view, framing: shot.framing }
  const c = `${s.caption || ''} ${s.scene || ''}`.toLowerCase()
  const view = /from behind|back view|seen from the back/.test(c) ? 'back' : /three[- ]quarters?/.test(c) ? 'three_quarter' : /\b(in profile|profile view|side view|side profile)\b/.test(c) ? 'profile' : /facing the camera|looking (?:at|into) the camera/.test(c) ? 'front' : null
  const framing = /full[- ]body|head to (?:toe|shoes)/.test(c) ? 'full' : /close[- ]?up/.test(c) && !/medium close/.test(c) ? 'close' : /(?:chest|waist|shoulders?)[- ]up|medium (?:shot|close)|half[- ]body/.test(c) ? 'upper' : null
  return { view, framing }
}

// The limits, set on 60 pictures from a real library (2026-12-27). near: a resized or recompressed copy differs in at
// most 25 of the 256 bits and a light crop in about 40; the closest two different pictures in 45. sharp: the softest
// good picture measured 327, the same pictures lightly blurred (sigma 2) 132 at the median.
export const LIMITS = { short: 512, sharp: 180, dark: 28, bright: 232, near: 40 }

// Bits that differ between two fingerprints (hex strings of the same length).
export function apart(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity
  let n = 0
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    while (x) (n += x & 1), (x >>= 1)
  }
  return n
}

// Near copies, in groups. The best of a group (sharpest at the biggest size) comes first: that's the one to keep.
export function copies(items) {
  const left = items.filter((s) => s.facts?.hash)
  const groups = []
  const seen = new Set()
  for (const s of left) {
    if (seen.has(s.id)) continue
    const group = [s]
    seen.add(s.id)
    for (let i = 0; i < group.length; i++) for (const o of left) if (!seen.has(o.id) && apart(group[i].facts.hash, o.facts.hash) <= LIMITS.near) (seen.add(o.id), group.push(o))
    if (group.length > 1) groups.push(group.sort((a, b) => worth(b) - worth(a)).map((x) => x.id))
  }
  return groups
}
const worth = (s) => Math.min(s.facts.w, s.facts.h, 1536) * Math.sqrt(Math.max(1, s.facts.sharp))

// The whole report. flags: { stillId: [{ id, text }] }, the reasons to look at a picture again.
export function setReport(t) {
  const kept = (t.stills || []).filter(inSet)
  const flags = {}
  const flag = (id, kind, text) => (flags[id] = [...(flags[id] || []), { id: kind, text }])
  for (const s of kept) {
    const f = s.facts
    if (f?.error) flag(s.id, 'unreadable', 'Can’t be opened')
    else if (f) {
      if (Math.min(f.w, f.h) < LIMITS.short) flag(s.id, 'small', `Small: ${f.w} × ${f.h}`)
      if (f.sharp < LIMITS.sharp) flag(s.id, 'blurry', 'Looks blurry')
      if (f.light < LIMITS.dark) flag(s.id, 'dark', 'Very dark')
      if (f.light > LIMITS.bright) flag(s.id, 'bright', 'Washed out')
    }
    if (t.kind !== 'style' && s.look?.people > 1) flag(s.id, 'people', 'More than one person')
    if (t.kind !== 'style' && s.look?.people === 0) flag(s.id, 'nobody', 'Nobody seen in it')
    if (s.look?.text) flag(s.id, 'text', 'Has writing on it')
  }
  const groups = copies(kept)
  for (const g of groups) for (const id of g.slice(1)) flag(id, 'copy', 'Nearly the same as another')
  const report = { kept: kept.length, unchecked: kept.filter((s) => !s.facts).length, flags, flagged: Object.keys(flags).length, copies: groups }
  if (t.kind === 'style') return report
  // what it shows, counted without the near copies: five copies of one photo are one view
  const extra = new Set(groups.flatMap((g) => g.slice(1)))
  const shown = kept.filter((s) => !extra.has(s.id)).map(shownIn)
  const count = (key, ids) => Object.fromEntries(ids.map((v) => [v, shown.filter((x) => x[key] === v).length]))
  report.view = count('view', Object.keys(VIEWS))
  report.framing = count('framing', Object.keys(FRAMINGS))
  report.unknown = shown.filter((x) => !x.view || !x.framing).length
  // made shots are counted as what was asked for until the writer has looked: a model can miss the angle
  report.assumed = kept.filter((s) => s.shot && !s.look && !extra.has(s.id)).length
  report.gaps = [
    ...Object.entries(TARGETS.framing).map(([id, want]) => ({ key: 'framing', id, want, have: report.framing[id], label: FRAMINGS[id] })),
    ...Object.entries(TARGETS.view).map(([id, want]) => ({ key: 'view', id, want, have: report.view[id], label: VIEWS[id] }))
  ].filter((g) => g.have < g.want)
  report.suggest = suggestShots(t, report)
  return report
}

// The fewest shots that fill the gaps: each time, the one that fills the most. A shot already in the works isn't
// offered again. Pictures nobody has looked at count as not shown, so the window asks for that first.
export function suggestShots(t, report) {
  const need = Object.fromEntries(report.gaps.map((g) => [`${g.key}:${g.id}`, g.want - g.have]))
  const made = (t.stills || []).filter((s) => s.shot && !s.out)
  // a shot still rendering or waiting for a pick already counts toward its gap
  for (const s of made.filter((x) => !inSet(x))) for (const [k, v] of [['view', shotOf(s.shot)?.view], ['framing', shotOf(s.shot)?.framing]]) if (need[`${k}:${v}`] > 0) need[`${k}:${v}`]--
  const left = SHOTS.filter((s) => !made.some((m) => m.shot === s.id))
  const out = []
  const gain = (s) => (need[`view:${s.view}`] > 0 ? 1 : 0) + (need[`framing:${s.framing}`] > 0 ? 1 : 0)
  while (left.length) {
    const best = left.reduce((b, s) => (gain(s) > gain(b) ? s : b))
    if (!gain(best)) break
    left.splice(left.indexOf(best), 1)
    out.push(best.id)
    for (const k of [`view:${best.view}`, `framing:${best.framing}`]) if (need[k] > 0) need[k]--
  }
  return out
}

// ---------- looking at a picture (the local writer) ----------
export const LOOK_SYSTEM = `You sort photos for a training set. You are shown one picture. Answer with JSON only.
"people": how many people the picture is about (a number). Leave out passers-by and anyone small or blurred in the background.
"view": the side the main person's face is seen from: "front" (both eyes, facing the camera), "three_quarter" (head turned, both eyes still visible), "profile" (seen from the side, one eye visible) or "back" (face turned away).
"feet": true if the main person's feet or shoes are in the picture.
"framing": how much of the main person is in the picture: "close" (head and shoulders, or closer), "upper" (chest, waist or thighs up) or "full" (head to feet).
"text": true only if there is a caption, watermark, logo or date printed over the picture.`
export const LOOK_SCHEMA = {
  type: 'object',
  properties: { people: { type: 'integer' }, feet: { type: 'boolean' }, view: { type: 'string', enum: Object.keys(VIEWS) }, framing: { type: 'string', enum: Object.keys(FRAMINGS) }, text: { type: 'boolean' } },
  required: ['people', 'feet', 'view', 'framing', 'text']
}
export function tidyLook(a) {
  const view = VIEWS[a?.view] ? a.view : null
  // the local writer called head-to-shoes pictures "upper" (2026-12-27) but sees the feet, so the feet decide
  const framing = a?.feet === true ? 'full' : FRAMINGS[a?.framing] ? a.framing : null
  if (!view && !framing) throw new Error('The writer couldn’t say what the picture shows.')
  const people = Number(a.people)
  return { view, framing, people: Number.isFinite(people) ? Math.max(0, Math.round(people)) : null, text: a.text === true }
}
