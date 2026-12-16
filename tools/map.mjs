// Draws the whole map from its formulas and checks it. Ends with an error if a place cannot be
// walked to, or if the hero could get somewhere he cannot leave.
// node tools/map.mjs [metres per pixel] [file]
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { LAYERS } from '../game/scene/ground.js'
import { HALF, START, soilAt, spotAt } from '../game/scene/map.js'
import { PLACES } from '../game/scene/places.js'
import { REGIONS, REGION_NAMES } from '../game/scene/regions.js'
import { STEEPEST, WADE } from '../game/scene/walking.js'

const STEP = Number(process.argv[2] ?? 4)
const FILE = process.argv[3] ?? 'docs/map.png'

const SOIL = {
  meadow: [92, 107, 47],
  litter: [100, 80, 46],
  dirt: [150, 112, 78],
  gravel: [145, 133, 116],
  sand: [206, 180, 135],
  mud: [72, 58, 45],
  dry: [160, 128, 76],
  alpine: [112, 114, 84],
}
const CROWNS = {
  stillmere: [62, 92, 34],
  goldacre: [80, 110, 44],
  elderwood: [34, 62, 30],
  bluebells: [88, 118, 48],
  darkfir: [24, 50, 38],
  highlands: [44, 74, 48],
  heath: [120, 70, 60],
  fen: [72, 92, 50],
  coast: [66, 92, 50],
  sunward: [70, 92, 60],
  blight: [62, 50, 46],
  emberwood: [186, 76, 24],
  downs: [130, 150, 70],
}
const CROPS = {
  wheat: [214, 178, 92],
  barley: [196, 184, 112],
  rapeseed: [222, 204, 40],
  hay: [128, 140, 58],
  ploughed: [112, 80, 56],
  orchard: [92, 124, 52],
  sunflowers: [214, 160, 40],
  cabbages: [116, 146, 104],
  lavender: [130, 100, 168],
  olives: [132, 140, 92],
  vines: [104, 130, 56],
  fallow: [166, 138, 86],
}

const side = Math.round((2 * HALF) / STEP)
const place = (index) => (index + 0.5) * STEP - HALF
const spots = Array.from({ length: side ** 2 }, (_, k) => spotAt(place(k % side), place(Math.floor(k / side))))
const heightOf = (i, j) => spots[Math.min(side - 1, j) * side + Math.min(side - 1, i)].height

// --- Picture --------------------------------------------------------------

const pixels = Buffer.alloc(side * (side * 3 + 1))
const areas = {}
spots.forEach((spot, k) => {
  const [i, j] = [k % side, Math.floor(k / side)]
  const [east, south] = [heightOf(i + 1, j) - spot.height, heightOf(i, j + 1) - spot.height]
  spot.slope = Math.hypot(east, south) / STEP
  const weights = soilAt(spot)
  let colour = [0, 1, 2].map((c) => LAYERS.reduce((sum, name, layer) => sum + weights[layer] * SOIL[name][c], 0))
  const towards = (target, share) => (colour = colour.map((value, c) => value + (target[c] - value) * share))
  const [[index]] = [...spot.regions].sort((a, b) => b[1] - a[1])
  const name = REGION_NAMES[index]
  areas[name] = (areas[name] ?? 0) + STEP * STEP
  if (spot.field?.border > 2) towards(CROPS[spot.field.crop], 0.8)
  else if (spot.road > 5 && spot.above > 0.3) towards(CROWNS[name], (1 - spot.open) * 0.85)
  const light = 1 + ((east + south) * 0.8) / STEP
  colour = colour.map((value) => value * Math.max(0.4, Math.min(1.5, light)))
  if (spot.above < 0) towards(spot.level === 0 ? [38, 92, 112] : [34, 62, 74], Math.min(0.95, 0.7 - spot.above * 0.25))
  const start = j * (side * 3 + 1) + 1 + i * 3
  colour.forEach((value, c) => (pixels[start + c] = Math.max(0, Math.min(255, value))))
})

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
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const body = chunk('IDAT', deflateSync(data, { level: 9 }))
  return Buffer.concat([signature, chunk('IHDR', head), body, chunk('IEND', Buffer.alloc(0))])
}
writeFileSync(FILE, png(side, side, pixels))

// --- Checks ---------------------------------------------------------------

const total = spots.length * STEP * STEP
for (const [name, area] of Object.entries(areas))
  console.log(REGIONS[name].title.padEnd(24), `${((100 * area) / total).toFixed(1)} %`)

// Spreads out from the start over everything that can be walked on. Steps that are too steep stop
// the hero both ways, so whatever he reaches he can also leave.
const cell = ([x, z]) => Math.floor((z + HALF) / STEP) * side + Math.floor((x + HALF) / STEP)
const stands = ({ above }) => above > -WADE
const reached = new Uint8Array(spots.length)
const queue = [cell(START)]
reached[queue[0]] = 1
for (let head = 0; head < queue.length; head++) {
  const at = queue[head]
  const column = at % side
  for (const next of [column > 0 && at - 1, column < side - 1 && at + 1, at - side, at + side]) {
    if (next === false || next < 0 || next >= spots.length || reached[next] || !stands(spots[next])) continue
    if (Math.abs(spots[next].height - spots[at].height) > STEEPEST * STEP) continue
    reached[next] = 1
    queue.push(next)
  }
}
const firm = spots.filter(stands).length
console.log(
  `ground to stand on: ${((100 * firm) / spots.length).toFixed(0)} % of the map, ${((100 * queue.length) / firm).toFixed(1)} % of it reached`,
)
let failed = 0
for (const { title, at } of Object.values(PLACES)) {
  const { height, above } = spotAt(...at)
  const fine = reached[cell(at)] && above > -WADE
  if (!fine) failed++
  console.log(fine ? 'ok     ' : 'CUT OFF', title.padEnd(20), `${height.toFixed(1)} m above the sea`)
}
if (failed) process.exitCode = 1
