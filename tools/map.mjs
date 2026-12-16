// Draws the whole map from its formulas and checks that every place can be walked to.
// node tools/map.mjs [metres per pixel] [file]
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { LAYERS } from '../game/scene/ground.js'
import { HALF, PLACES, START, heightAt, opennessAt, regionsAt, soilAt, spotAt } from '../game/scene/map.js'
import { REGIONS, REGION_NAMES } from '../game/scene/regions.js'

const STEP = Number(process.argv[2] ?? 4)
const FILE = process.argv[3] ?? 'docs/map.png'
const WADE = 0.35
const STEEPEST = 0.95

const SOIL = { meadow: [92, 107, 47], litter: [100, 80, 46], dirt: [150, 112, 78], gravel: [145, 133, 116], sand: [206, 180, 135], mud: [72, 58, 45], dry: [160, 128, 76], alpine: [112, 114, 84] }
const CROWNS = {
  stillmere: [62, 92, 34], goldacre: [80, 110, 44], elderwood: [34, 62, 30], bluebells: [88, 118, 48], darkfir: [24, 50, 38], highlands: [44, 74, 48], heath: [120, 70, 96],
  fen: [72, 92, 50], coast: [66, 92, 50], sunward: [112, 122, 74], blight: [62, 50, 46], emberwood: [186, 76, 24], downs: [206, 168, 48],
}
const CROPS = { wheat: [214, 178, 92], barley: [196, 184, 112], rapeseed: [222, 204, 40], hay: [128, 140, 58], ploughed: [112, 80, 56], orchard: [92, 124, 52], sunflowers: [214, 160, 40], cabbages: [116, 146, 104], lavender: [130, 100, 168], olives: [132, 140, 92], vines: [104, 130, 56], fallow: [166, 138, 86] }

const side = Math.round((2 * HALF) / STEP)
const heights = new Float32Array(side * side)
const place = (index) => (index + 0.5) * STEP - HALF
for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) heights[j * side + i] = heightAt(place(i), place(j))

// --- Picture --------------------------------------------------------------

const pixels = Buffer.alloc(side * (side * 3 + 1))
const areas = {}
for (let j = 0; j < side; j++)
  for (let i = 0; i < side; i++) {
    const [x, z] = [place(i), place(j)]
    const h = heights[j * side + i]
    const east = heights[j * side + Math.min(side - 1, i + 1)] - h
    const south = heights[Math.min(side - 1, j + 1) * side + i] - h
    const spot = spotAt(x, z, h, Math.hypot(east, south) / STEP)
    const weights = soilAt(spot)
    let colour = [0, 1, 2].map((c) => LAYERS.reduce((sum, name, k) => sum + weights[k] * SOIL[name][c], 0))
    const towards = (target, share) => (colour = colour.map((value, c) => value + (target[c] - value) * share))
    const [[index]] = [...spot.regions].sort((a, b) => b[1] - a[1])
    const name = REGION_NAMES[index]
    areas[name] = (areas[name] ?? 0) + STEP * STEP
    if (spot.field && spot.field.border > 2) towards(CROPS[spot.field.crop], 0.8)
    else if (spot.road > 5 && h > 0.3) towards(CROWNS[name], (1 - spot.open) * 0.85)
    const light = 1 + (east * 0.55 + south * 0.55) / STEP * 1.4
    colour = colour.map((value) => value * Math.max(0.45, Math.min(1.5, light)))
    if (h < 0) towards(spot.sea < 60 ? [38, 92, 112] : [40, 66, 70], Math.min(0.92, 0.55 - h * 0.25))
    const start = j * (side * 3 + 1) + 1 + i * 3
    colour.forEach((value, c) => (pixels[start + c] = Math.max(0, Math.min(255, value))))
  }

function png(width, height, data) {
  const table = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
    return n
  })
  const crc = (bytes) => (bytes.reduce((c, b) => table[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length)
    out.writeUInt32BE(body.length)
    out.write(type, 4)
    body.copy(out, 8)
    out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(data, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
writeFileSync(FILE, png(side, side, pixels))

// --- Checks ---------------------------------------------------------------

const total = Object.values(areas).reduce((a, b) => a + b, 0)
for (const [name, area] of Object.entries(areas)) console.log(REGIONS[name].title.padEnd(24), `${((100 * area) / total).toFixed(1)} %`)
console.log('height', ...[Math.min, Math.max].map((pick) => heights.reduce((a, b) => pick(a, b)).toFixed(1)), 'm')

// Spreads out from the start over everything that can be walked on.
const cell = ([x, z]) => Math.floor((z + HALF) / STEP) * side + Math.floor((x + HALF) / STEP)
const reached = new Uint8Array(side * side)
const queue = [cell(START)]
reached[queue[0]] = 1
for (let head = 0; head < queue.length; head++) {
  const at = queue[head]
  for (const next of [at - 1, at + 1, at - side, at + side]) {
    if (next < 0 || next >= reached.length || reached[next] || heights[next] < -WADE) continue
    if (heights[next] - heights[at] > STEEPEST * STEP) continue
    reached[next] = 1
    queue.push(next)
  }
}
const dry = heights.reduce((sum, h) => sum + (h > 0), 0)
console.log('land', ((100 * dry) / heights.length).toFixed(0), '%, of which can be reached', ((100 * queue.length) / dry).toFixed(1), '%')
for (const { title, at } of Object.values(PLACES)) console.log(reached[cell(at)] ? 'ok     ' : 'CUT OFF', title, 'height', heightAt(...at).toFixed(1), 'open', opennessAt(...at).toFixed(2), regionsAt(...at).map(([i, w]) => `${REGION_NAMES[i]} ${w.toFixed(2)}`).join(', '))
