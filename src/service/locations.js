import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

// Project records keep their own snapshots. Archiving or editing an entry never
// removes a picture from an existing project.
export class Locations {
  constructor(dataDir) {
    this.root = path.join(dataDir, 'locations')
  }
  list() {
    if (!fs.existsSync(this.root)) return []
    const rows = []
    for (const id of fs.readdirSync(this.root)) {
      if (!/^[a-f0-9-]{36}$/.test(id)) continue
      try {
        const item = JSON.parse(fs.readFileSync(path.join(this.root, id, 'location.json'), 'utf8'))
        if (item.id === id && Array.isArray(item.pictures)) rows.push(item)
      } catch { /* interrupted import */ }
    }
    return rows.sort((a,b) => a.name.localeCompare(b.name))
  }
  save({id, name, description, files = [], archived, cover} = {}) {
    const all = this.list()
    const item = id ? all.find(l => l.id === id) : { id: randomUUID(), pictures: [] }
    if (!item) throw new Error('Location no longer exists.')
    item.name = String(name ?? item.name ?? '').trim().slice(0,80)
    if (!item.name) throw new Error('Name this location first.')
    if (all.some(l => l.id !== item.id && l.name.toLowerCase() === item.name.toLowerCase() && !l.archived)) throw new Error('This name is already in the location library.')
    item.description = String(description ?? item.description ?? '').trim().slice(0,500)
    if (typeof archived === 'boolean') item.archived = archived
    if (!Array.isArray(files) || files.length + item.pictures.length > 24) throw new Error('Each location holds up to 24 photos.')
    if (!files.length && !item.pictures.length) throw new Error('Choose at least one picture.')
    for (const f of files) if (!/\.(png|jpe?g|webp|bmp)$/i.test(f) || !fs.lstatSync(f).isFile()) throw new Error('Choose local PNG, JPEG, WebP or BMP pictures.')
    const dir = path.join(this.root, item.id)
    fs.mkdirSync(dir,{recursive:true})
    for (const file of files) {
      const dest = path.join(dir,randomUUID()+path.extname(file))
      fs.copyFileSync(file,dest)
      item.pictures.push(dest)
    }
    if (item.pictures.includes(cover)) item.pictures = [cover,...item.pictures.filter(p => p !== cover)]
    const tmp = path.join(dir, 'location.tmp')
    fs.writeFileSync(tmp, JSON.stringify(item,null,2))
    fs.renameSync(tmp, path.join(dir, 'location.json'))
    return item
  }
}
