// Measures one training picture with the bundled ffmpeg: its size, how sharp its sharpest parts are, how light it is,
// and a fingerprint that near copies share (resized, recompressed or lightly cropped). No AI and no download.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { probe } from './media.js'

const SIDE = 768
const TILE = 48

// The picture in grey, at most 768 px on its long side (never enlarged), with its width and height.
function grey(ffmpeg, file) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-vf', `scale='min(${SIDE},iw)':'min(${SIDE},ih)':force_original_aspect_ratio=decrease:flags=area,format=gray`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'pgm', '-'], { windowsHide: true })
    const parts = []
    p.stdout.on('data', (d) => parts.push(d))
    p.on('error', reject)
    p.on('close', () => {
      const buf = Buffer.concat(parts)
      const head = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(buf.subarray(0, 64).toString('latin1'))
      if (!head) return reject(new Error('That picture couldn’t be read.'))
      resolve({ w: Number(head[1]), h: Number(head[2]), px: buf.subarray(head[0].length) })
    })
  })
}

// How sharp the sharpest tenth of the picture is (the variance of its Laplacian, tile by tile), so a soft background
// behind a sharp face doesn't count against it.
export function sharpness({ w, h, px }) {
  const tiles = []
  for (let ty = 1; ty + TILE < h; ty += TILE)
    for (let tx = 1; tx + TILE < w; tx += TILE) {
      let sum = 0
      let sq = 0
      for (let y = ty; y < ty + TILE; y++)
        for (let x = tx; x < tx + TILE; x++) {
          const i = y * w + x
          const l = 4 * px[i] - px[i - 1] - px[i + 1] - px[i - w] - px[i + w]
          sum += l
          sq += l * l
        }
      const n = TILE * TILE
      tiles.push(sq / n - (sum / n) ** 2)
    }
  if (!tiles.length) return 0
  tiles.sort((a, b) => b - a)
  const top = tiles.slice(0, Math.max(1, Math.ceil(tiles.length / 10)))
  return top.reduce((a, b) => a + b, 0) / top.length
}

// 256 bits: whether each cell of a 17 x 16 grid is lighter than the one to its right.
export function fingerprint({ w, h, px }) {
  const cell = (cx, cy) => {
    const [x0, x1] = [Math.floor((cx * w) / 17), Math.max(Math.floor((cx * w) / 17) + 1, Math.floor(((cx + 1) * w) / 17))]
    const [y0, y1] = [Math.floor((cy * h) / 16), Math.max(Math.floor((cy * h) / 16) + 1, Math.floor(((cy + 1) * h) / 16))]
    let s = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += px[y * w + x]
    return s / ((x1 - x0) * (y1 - y0))
  }
  let hex = ''
  for (let cy = 0; cy < 16; cy++) {
    const row = Array.from({ length: 17 }, (_, cx) => cell(cx, cy))
    for (let k = 0; k < 16; k += 4) hex += [0, 1, 2, 3].reduce((n, b) => (n << 1) | (row[k + b] > row[k + b + 1] ? 1 : 0), 0).toString(16)
  }
  return hex
}

export async function photoFacts({ ffmpeg, ffprobe, file }) {
  const g = await grey(ffmpeg, file)
  const info = await probe(ffprobe, file)
  let light = 0
  for (const v of g.px) light += v
  return { w: info.width, h: info.height, sharp: +sharpness(g).toFixed(1), light: Math.round(light / g.px.length), hash: fingerprint(g), mtime: Math.round(fs.statSync(file).mtimeMs) }
}
