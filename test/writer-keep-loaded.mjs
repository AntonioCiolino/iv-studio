// Settings → Prompt writer → Keep the writer loaded: Ollama keeps the writer's model between prompts while ComfyUI
// renders elsewhere, and lets it go after each prompt when ComfyUI is on this PC (unless the person says otherwise).
// node test/writer-keep-loaded.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { keepAliveFor, localChat, setWriterKeepAlive, WRITER_KEEP, writerKeepAlive } from '../src/service/prompter.js'
import { readSettings, writeSettings } from '../src/service/paths.js'
let n = 0
const ok = async (name, fn) => (await fn(), n++, console.log('ok', name))
await ok('auto keeps it while ComfyUI is elsewhere and lets it go when ComfyUI is here', () => {
  assert.equal(keepAliveFor('auto', false), WRITER_KEEP)
  assert.equal(keepAliveFor('auto', true), 0)
  assert.equal(keepAliveFor(undefined, false), WRITER_KEEP)
  assert.equal(keepAliveFor(undefined, true), 0)
})
await ok('always and never ignore where ComfyUI is', () => {
  for (const here of [true, false]) {
    assert.equal(keepAliveFor('on', here), WRITER_KEEP)
    assert.equal(keepAliveFor('off', here), 0)
  }
})
await ok('without a source, or with a broken one, the writer lets its model go', () => {
  assert.equal(writerKeepAlive(), 0)
  setWriterKeepAlive(() => {
    throw new Error('no settings')
  })
  assert.equal(writerKeepAlive(), 0)
})
await ok('the setting is saved, and defaults to auto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-keep-'))
  assert.equal(readSettings(dir).writerStayLoaded, 'auto')
  writeSettings({ writerStayLoaded: 'on' }, dir)
  assert.equal(readSettings(dir).writerStayLoaded, 'on')
})
await ok('the writer sends Ollama the keep_alive the settings ask for', async () => {
  const sent = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).endsWith('/api/chat')) {
      sent.push(JSON.parse(opts.body).keep_alive)
      return new Response(JSON.stringify({ message: { content: '{"a":1}' } }))
    }
    return new Response(JSON.stringify({ version: '1', models: [] }))
  }
  try {
    for (const v of [WRITER_KEEP, 0]) {
      setWriterKeepAlive(() => v)
      await localChat({ system: 's', messages: [{ role: 'user', content: 'u' }], schema: { type: 'object' } })
    }
  } finally {
    globalThis.fetch = real
  }
  assert.deepEqual(sent, [WRITER_KEEP, 0])
})
console.log(`writer-keep-loaded: ${n}/${n}`)
