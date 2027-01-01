// One local Library file, independent of Delete shot, Delete sequence and Select.
// Only main resolves the path. Bind the question to the exact file shown, even
// if a sync, a second window or a set reindex changes the key before confirmation.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const changed = () => new Error('This file changed or is no longer in your Library. Reopen it and try again.')
const image = /\.(?:png|jpe?g|webp|gif|bmp|avif|tiff?|heic|jxl)$/i
const video = /\.(?:mp4|webm|mov|mkv|avi|m4v|mpg|mpeg|gif|webp)$/i

export function libraryFileDelete({ libraryItems, studio, images, edits, clipfx, providerLib }) {
  let pending
  function resolve(key, expected) {
    const matches = libraryItems().filter(x => x.key === key && x.file?.path === expected)
    if (matches.length !== 1) throw changed()
    const item = matches[0]
    const file = item.file?.path
    const ext = item.type === 'image' ? image : item.type === 'video' ? video : null
    if (item.remote || !file || !path.isAbsolute(file) || !ext?.test(file)) throw new Error('Only local Library pictures and videos can be deleted here.')
    const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
    if (!stat?.isFile()) throw changed()
    const fingerprint = [item.set, item.type, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('|')
    return { item, file, fingerprint }
  }
  return {
    prepare({ key, expected }) {
      pending = null
      const { fingerprint } = resolve(key, expected)
      pending = { key, expected, fingerprint, token: randomUUID() }
      return pending.token
    },
    async finish({ token, confirmed }) {
      if (!pending || token !== pending.token) throw changed()
      const request = pending
      pending = null
      if (confirmed !== true) return
      const { item, file, fingerprint } = resolve(request.key, request.expected)
      if (fingerprint !== request.fingerprint) throw changed()
      const [kind, id] = item.set.split(':')
      if (kind === 'provider' && item.provider?.status === 'saved') providerLib.hide(item.provider.key)
      else if (kind === 'image') await images.deleteFile(id, file)
      else if (kind === 'edit' && item.key.startsWith('export:')) edits.removeExport(id, file)
      else if (kind === 'clipfx') clipfx.deleteVideo(id, file)
      else if (kind === 'project' || kind === 'sequence') studio.deleteLibraryVideo(kind, id, file)
      else throw new Error('This file can’t be deleted from the Library.')
      return { deleted: item.key }
    }
  }
}
