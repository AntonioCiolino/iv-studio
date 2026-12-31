// A character's Who is the start of every caption: it names the kind of person, never the face. node test/caption-who.mjs
import assert from 'node:assert/strict'
import { captionStart, whoProblem } from '../src/service/loracaptions.js'
let n = 0
const ok = (name, fn) => (fn(), n++, console.log('ok', name))
ok('a plain Who reads fine', () => {
  for (const w of ['', 'a young woman', 'a man in his 60s', 'an elderly woman in a headscarf', 'a teenage boy']) assert.equal(whoProblem(w), '', w)
})
ok('face, hair, eyes and skin words are flagged', () => {
  for (const w of ['a woman with long wavy hair', 'a man, green eyes', 'freckles across the nose', 'a pale redhead', 'a young woman with a round face']) assert.ok(whoProblem(w), w)
})
ok('Ginger Glaze’s saved Who is flagged', () => {
  const who = 'a beautiful sutnning redhead with long wavy hair, freckles and speckled green eyes. Young but sexy, round cute face, pale but ruddy.'
  assert.match(whoProblem(who, 'freckles and speckled green eyes. Young but sexy, round cute face, pale but ruddy.'), /every caption/)
})
ok('a long Who, or one that repeats the Face text, is flagged', () => {
  assert.ok(whoProblem('a woman who is walking through the city every morning to get to her job at the bakery'))
  assert.ok(whoProblem('a quiet sturdy stoic traveller', 'sturdy stoic quiet traveller'))
})
ok('a name or a job alone is flagged as not saying what kind of person', () => {
  for (const w of ['Khaos Doll', 'Stage Performer.', 'a quiet traveller']) assert.match(whoProblem(w), /what kind of person/, w)
  for (const w of ['a young person', 'an androgynous adult', 'a stage performer, a woman in her 20s']) assert.equal(whoProblem(w), '', w)
})
ok('the caption start is the trigger, then Who', () => {
  assert.equal(captionStart({ kind: 'character', trigger: 'gINGLAZE', who: ' a young woman ' }), 'gINGLAZE, a young woman')
  assert.equal(captionStart({ kind: 'character', trigger: 'gINGLAZE', who: '' }), 'gINGLAZE')
  assert.equal(captionStart({ kind: 'style', trigger: 'st4le', who: 'ignored' }), 'st4le')
})
console.log(`caption-who: ${n}/${n}`)
