// The local writer's cache and the simple prompt style.
// - Every shot of a mode gets the same instructions (system), so Ollama's prompt cache keeps the long guide from shot
//   to shot; what a shot changes (its length, speaker, main character) goes in the request.
// - While the writer is kept loaded, every call to Ollama asks for one context size, so a small call doesn't reload it.
// - Settings → Prompt writer → Prompt style → Simple: no guide, a rule to write only what the idea asks for.
// node test/writer-cache.mjs
import assert from 'node:assert/strict'
import { FILM_SPEECH_RULE, setWriterKeepAlive, setWriterStyle, sharedCtx, SIMPLE_RULE, systemParts, systemPrompt, WRITER_CTX, writeLocal, writerSimple } from '../src/service/prompter.js'
let n = 0
const ok = async (name, fn) => (await fn(), n++, console.log('ok', name))
const guide = { base: 'GUIDE BASE TEXT '.repeat(200), ref: 'GUIDE REF' }
await ok('two different shots share the same instructions; the differences are in the shot part', () => {
  const a = systemParts({ mode: 'text', seconds: 5, speech: true, guide, character: { name: 'Lily Tan' } })
  const b = systemParts({ mode: 'text', seconds: 8, speech: false, guide })
  assert.equal(a.fixed, b.fixed)
  assert.ok(a.fixed.includes('GUIDE BASE TEXT'))
  assert.ok(a.shot.includes(FILM_SPEECH_RULE) && !b.shot.includes(FILM_SPEECH_RULE))
  assert.notEqual(a.shot, b.shot)
  assert.ok(!a.fixed.includes(FILM_SPEECH_RULE))
})
await ok('systemPrompt still holds everything: the fixed part, then the shot part', () => {
  const p = systemPrompt({ mode: 'text', seconds: 5, speech: true, guide })
  assert.ok(p.includes('GUIDE BASE TEXT') && p.includes(FILM_SPEECH_RULE))
  assert.ok(p.indexOf('GUIDE BASE TEXT') < p.indexOf('FOR THIS SHOT:'))
})
await ok('simple: no guide and no directing method, the keep-it-simple rule instead', () => {
  const s = systemParts({ mode: 'text', seconds: 5, guide, full: true, simple: true })
  assert.ok(s.fixed.includes(SIMPLE_RULE))
  assert.ok(!s.fixed.includes('GUIDE BASE TEXT'))
  assert.ok(!s.fixed.includes('THE DIRECTING METHOD'))
  assert.ok(systemParts({ mode: 'text', seconds: 5, guide, full: true }).fixed.includes('THE DIRECTING METHOD'))
})
await ok('one context size while the writer is kept; the asked-for size when it is let go', () => {
  setWriterKeepAlive(() => '30m')
  assert.equal(sharedCtx(4096), WRITER_CTX)
  assert.equal(sharedCtx(16384), WRITER_CTX)
  assert.equal(sharedCtx(32768), 32768)
  setWriterKeepAlive(() => 0)
  assert.equal(sharedCtx(4096), 4096)
})
await ok('the style setting: simple only when it says simple', () => {
  setWriterStyle(() => 'simple')
  assert.equal(writerSimple(), true)
  for (const v of ['full', undefined, null]) {
    setWriterStyle(() => v)
    assert.equal(writerSimple(), false)
  }
  setWriterStyle(() => {
    throw new Error('no settings')
  })
  assert.equal(writerSimple(), false)
})
await ok('writeLocal: the same system for two shots, the shot rules in the request, one context, simple shorter', async () => {
  const sent = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    if (u.endsWith('/api/chat')) {
      sent.push(JSON.parse(opts.body))
      throw new Error('captured')
    }
    if (u.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'huihui_ai/qwen3-vl-abliterated:8b-instruct', size: 1 }] }))
    return new Response(JSON.stringify({ version: '1', models: [] }))
  }
  try {
    setWriterKeepAlive(() => '30m')
    setWriterStyle(() => 'full')
    await writeLocal({ idea: 'Lily sits on the bed. No one speaks.', seconds: 5 }).catch(() => {})
    await writeLocal({ idea: 'Lily stands up. She says exactly these words: "Hi."', seconds: 8, speech: true }).catch(() => {})
    setWriterStyle(() => 'simple')
    await writeLocal({ idea: 'Lily sits on the bed. No one speaks.', seconds: 5 }).catch(() => {})
  } finally {
    globalThis.fetch = real
    setWriterStyle(() => 'full')
    setWriterKeepAlive(() => 0)
  }
  const [a, b, s] = sent
  const sys = (r) => r.messages[0].content
  assert.equal(sys(a), sys(b))
  assert.ok(b.messages[1].content.startsWith('FOR THIS SHOT:') && b.messages[1].content.includes(FILM_SPEECH_RULE))
  assert.equal(a.options.num_ctx, WRITER_CTX)
  assert.equal(s.options.num_ctx, WRITER_CTX)
  assert.ok(sys(s).includes(SIMPLE_RULE))
  assert.ok(sys(s).length < sys(a).length)
  assert.ok(s.options.num_predict < a.options.num_predict)
})
console.log(`writer-cache: ${n}/${n}`)
