// The design of the land, four kilometres on a side: where each region lies, how the river runs
// from the mountains to the sea, and which roads join it all. Everything here is a formula of the
// position, so any spot can be worked out on its own.
import { Course } from './course.js'
import { LAYERS } from './ground.js'
import { clamp, hash, hills, mix, noise, ridges, smooth, softMin } from './noise.js'
import { REGIONS, REGION_NAMES } from './regions.js'

export const HALF = 2048 // metres from the centre of the map to its edge
export const START = [-552, 138] // on the open bank of Stillmere
export const WATER_LEVEL = 0

const BORDER = 190 // metres over which the land of one region turns into that of the next
const BLEND = 60 // metres over which the soil does

// --- Water ----------------------------------------------------------------

const RIVER = new Course(
  [
    [-260, -1500], [-190, -1260], [60, -1060], [130, -820], [-20, -560], [-90, -330],
    [60, -120], [150, 80], [70, 300], [120, 520], [300, 700], [260, 900], [130, 1080], [240, 1330], [330, 1620],
  ],
  420,
)
const riverWidth = (along) => mix(5, 17, along)

const BROOKS = [
  [[-600, 50], [-480, -10], [-330, 40], [-190, -30], [-30, -60], [70, -110]],
  [[-1340, -560], [-1250, -420], [-1080, -330], [-980, -160], [-840, -90], [-700, 40]],
  [[1180, 420], [1010, 560], [880, 720], [700, 800], [520, 780], [290, 760]],
].map((points) => new Course(points, 420))
const BROOK_WIDTH = 4

// Uneven ovals: middle, size, how long they are and which way they point.
const LAKES = [
  { title: 'Stillmere', x: -640, z: 60, radius: 66, stretch: 1.5, turn: 0.5 },
  { title: 'Cloudmirror Tarn', x: -270, z: -1560, radius: 62, stretch: 1.9, turn: 1.2 },
  { title: 'Hagwater', x: 1560, z: -1010, radius: 24, stretch: 1.3, turn: 2.2 },
  { title: 'Moorpool', x: 1500, z: -120, radius: 20, stretch: 1.7, turn: 0.2 },
  { title: 'Black Eye', x: -1130, z: -1080, radius: 27, stretch: 1.2, turn: 1 },
  { title: 'Dewpond', x: -420, z: 930, radius: 15, stretch: 1.3, turn: 0.7 },
]

function lakeEdge({ x, z, radius, stretch, turn }, px, pz) {
  const [dx, dz] = [px - x, pz - z]
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
  const far = Math.hypot((dx * cos + dz * sin) / stretch, dz * cos - dx * sin)
  return (far - radius) * mix(1, stretch, 0.4)
}

const coastline = (x) =>
  1660 + 110 * Math.sin(x * 0.0027 + 0.8) + 46 * Math.sin(x * 0.0083) - 150 * Math.exp(-(((x - 330) / 150) ** 2)) + 90 * noise(x / 190, 0, 72)

// How high the land may rise near water. Every shore starts flat and steepens with distance, which
// cuts valleys wherever the river meets high ground.
function ceiling(edge, deepest, gentle) {
  if (edge < 0) return Math.max(0.3 + edge * gentle * 1.6, deepest)
  return 0.3 + edge * gentle * 0.5 + (edge * edge * gentle) / 110
}

// Metres to the nearest water, negative inside it, and the highest the land may be there.
function shores(x, z) {
  const wobble = 3.2 * noise(x / 17, z / 17, 70) + 1.3 * noise(x / 6, z / 6, 71)
  const river = RIVER.near(x, z)
  let stream = river.distance - riverWidth(river.along) / 2
  for (const brook of BROOKS) stream = Math.min(stream, brook.near(x, z).distance - BROOK_WIDTH / 2)
  stream += wobble * 0.55
  let lake = Infinity
  for (const item of LAKES) lake = Math.min(lake, lakeEdge(item, x, z))
  lake += wobble
  const sea = coastline(x) - z + wobble * 3
  const roof = Math.min(ceiling(stream, -1.5, 0.42), ceiling(lake, -2.1, 0.34), ceiling(sea, -6, 0.055))
  return { edge: Math.min(stream, lake, sea), roof, sea }
}

// --- Roads ----------------------------------------------------------------

export const PLACES = {
  landing: { title: 'Stillmere Landing', at: [-552, 138] },
  green: { title: 'Goldacre Green', at: [470, 150] },
  ford: { title: 'Millford', at: [146, 66] },
  elder: { title: 'The Hollow Oak', at: [-1480, -230] },
  dell: { title: 'Bluebell Dell', at: [-1360, 640] },
  clearcut: { title: 'Charcoal Clearing', at: [-980, -860] },
  tarn: { title: 'Cloudmirror', at: [-196, -1400] },
  pass: { title: 'Greyback Pass', at: [520, -1500] },
  stones: { title: 'The Waiting Stones', at: [1330, -330] },
  hag: { title: 'Hagwater', at: [1490, -1060] },
  causeway: { title: 'Candle Causeway', at: [330, 1010] },
  beach: { title: 'Saltwind Strand', at: [-560, 1500] },
  cove: { title: 'Driftwood Cove', at: [1180, 1500] },
  terraces: { title: 'Sunward Steps', at: [1290, 960] },
  glade: { title: 'Ember Glade', at: [600, -800] },
  down: { title: 'Larkspur Down', at: [-560, 800] },
}
const at = (name) => PLACES[name].at

const ROADS = [
  [at('landing'), [-430, 110], [-220, 130], [0, 60], at('ford'), [300, 110], at('green')],
  [at('green'), [760, 60], [1050, -160], at('stones'), [1460, -620], [1390, -880], at('hag')],
  [at('landing'), [-760, 160], [-980, 20], [-1230, -120], at('elder'), [-1400, -480], [-1180, -700], at('clearcut')],
  [at('clearcut'), [-820, -1060], [-640, -1220], [-400, -1260], at('tarn')],
  [[-760, 160], [-900, 330], [-1120, 480], at('dell'), [-1280, 900], [-1030, 1230], [-780, 1480], at('beach')],
  [at('landing'), [-500, 300], [-480, 520], at('down'), [-520, 1100], [-480, 1380], at('beach')],
  [at('green'), [520, 420], [430, 660], [480, 850], at('causeway'), [560, 1130], [860, 1090], at('terraces')],
  [at('terraces'), [1420, 1220], [1280, 1430], at('cove')],
  [at('green'), [560, -130], [500, -420], at('glade'), [700, -1090], [600, -1330], at('pass')],
].map((points) => new Course(points, 60))
const ROAD_WIDTH = 1.5 // metres to either side

export function roadDistance(x, z) {
  const [wx, wz] = [x + 7 * noise(x / 60, z / 60, 80), z + 7 * noise(x / 60, z / 60, 81)]
  let nearest = Infinity
  for (const road of ROADS) nearest = Math.min(nearest, road.near(wx, wz).distance)
  return nearest
}

// --- Regions --------------------------------------------------------------

const SITES = REGION_NAMES.flatMap((name, index) => REGIONS[name].sites.map(([x, z]) => ({ index, x, z })))
const distances = new Float64Array(REGION_NAMES.length)

// How strongly each region holds a spot, as [index, weight] pairs that add up to one.
export function regionsAt(x, z, border = BLEND) {
  const bend = (salt) => 190 * hills(x / 390, z / 390, 3, salt) + 9 * noise(x / 24, z / 24, salt + 3)
  const [wx, wz] = [x + bend(60), z + bend(64)]
  distances.fill(Infinity)
  let nearest = Infinity
  for (const site of SITES) {
    const distance = Math.hypot(wx - site.x, wz - site.z)
    if (distance < distances[site.index]) distances[site.index] = distance
    if (distance < nearest) nearest = distance
  }
  const found = []
  let total = 0
  for (let i = 0; i < distances.length; i++) {
    const weight = smooth(border, 0, distances[i] - nearest)
    if (weight <= 0) continue
    found.push([i, weight])
    total += weight
  }
  for (const pair of found) pair[1] /= total
  return found
}

const SHAPES = {
  hills: ({ base, relief, width }, x, z) => base + relief * 1.5 * hills(x / width, z / width, 3, 10),
  ridges: ({ base, relief, width }, x, z) => base + relief * ridges(x / width, z / width, 3, 14) * 0.8,
  // Long crests along the shore, steeper on the side away from the wind.
  dunes: ({ base, relief, width }, x, z) => {
    const phase = z / width + 2.6 * hills(x / 170, z / 170, 3, 18)
    const saw = phase - Math.floor(phase)
    const crest = smooth(0, 0.64, saw) * smooth(1, 0.64, saw)
    return base + relief * ((crest - 0.4) * smooth(-0.5, 0.4, noise(x / 75, z / 75, 20)) + 0.8 * hills(x / 110, z / 110, 2, 21))
  },
  terraces: (land, x, z) => {
    const step = 1.5
    const level = SHAPES.hills(land, x, z) / step
    return step * (Math.floor(level) + smooth(0.66, 1, level - Math.floor(level)))
  },
}

// --- The land -------------------------------------------------------------

export function heightAt(x, z) {
  let land = 0
  for (const [index, weight] of regionsAt(x, z, BORDER)) {
    const { land: shape } = REGIONS[REGION_NAMES[index]]
    land += weight * SHAPES[shape.shape ?? 'hills'](shape, x, z)
  }
  land += 0.16 * noise(x / 7, z / 7, 30) + 0.05 * noise(x / 2.3, z / 2.3, 31)
  const { roof } = shores(x, z)
  let height = softMin(land, roof, 1.6)
  // Roads stay dry on a low bank, and cross the river where it runs shallow over gravel.
  const road = roadDistance(x, z)
  if (road < 12) {
    const bank = height > -0.6 && land < 1.4 ? 0.42 : -0.2
    height = Math.max(height, mix(bank, height, smooth(2.4, 11, road)))
  }
  return height
}

// Open ground: none under the trees, one in a clearing.
export function opennessAt(x, z, regions = regionsAt(x, z)) {
  let share = 0
  for (const [index, weight] of regions) share += weight * REGIONS[REGION_NAMES[index]].open
  // Noise is spread like a bell, so this turns a share of the land into a threshold.
  const field = 0.5 + 0.62 * hills(x / 74, z / 74, 2, 40)
  let open = smooth(-0.09, 0.09, share * 1.06 - 0.03 - field)
  for (const { at: [px, pz] } of Object.values(PLACES)) {
    const distance = Math.hypot(x - px, z - pz)
    if (distance < 40) open = Math.max(open, smooth(31, 17, distance + 5 * noise(x / 9, z / 9, 41)))
  }
  const { edge } = shores(x, z)
  return Math.max(open, smooth(7, 2, edge))
}

// --- Fields ---------------------------------------------------------------

const FIELD = { long: 62, wide: 44, turn: 0.35 } // metres

// The field a spot lies in: its number, metres to its edge, and directions along and across rows.
export function fieldAt(x, z) {
  const [sin, cos] = [Math.sin(FIELD.turn), Math.cos(FIELD.turn)]
  const bend = 5 * noise(x / 90, z / 90, 50)
  const [u, v] = [x * cos + z * sin + bend, z * cos - x * sin + bend]
  const row = Math.floor(v / FIELD.wide)
  const shifted = u + hash(row, 0, 51) * FIELD.long
  const column = Math.floor(shifted / FIELD.long)
  const inside = [shifted - column * FIELD.long, v - row * FIELD.wide]
  const border = Math.min(inside[0], FIELD.long - inside[0], inside[1], FIELD.wide - inside[1])
  return { kind: Math.floor(hash(column, row, 52) * 1e6), border, along: [cos, sin], across: [-sin, cos], place: [u, v] }
}

// What grows in the field at a spot, or null where nobody farms. Commons and copses lie between.
export function cropAt(x, z, regions = regionsAt(x, z)) {
  const [index, weight] = regions.reduce((best, pair) => (pair[1] > best[1] ? pair : best))
  const { fields } = REGIONS[REGION_NAMES[index]]
  if (!fields || weight < 0.8 || hills(x / 210, z / 210, 2, 53) < -0.12) return null
  const field = fieldAt(x, z)
  return { ...field, crop: fields[field.kind % fields.length] }
}

// --- What a spot is like --------------------------------------------------

const BARE = { wheat: 'meadow', barley: 'meadow', hay: 'meadow', rapeseed: 'meadow', orchard: 'meadow', fallow: 'dry', olives: 'dry' }

// Everything planting and painting need to know. `slope` is the rise per metre.
export function spotAt(x, z, height = heightAt(x, z), slope = 0) {
  const regions = regionsAt(x, z)
  const { edge, sea } = shores(x, z)
  const road = roadDistance(x, z)
  const open = opennessAt(x, z, regions)
  const field = edge > 9 && road > 5 ? cropAt(x, z, regions) : null
  return { x, z, height, slope, above: height - WATER_LEVEL, regions, edge, sea, road, open, field }
}

// Weights of the ground layers at a spot. They add up to one.
export function soilAt(spot, weights = new Float64Array(LAYERS.length)) {
  const { x, z, above, slope, regions, road, open, field, edge, sea } = spot
  weights.fill(0)
  const add = (name, weight) => (weights[LAYERS.indexOf(name)] += weight)
  for (const [index, weight] of regions) {
    const [bare, shaded] = REGIONS[REGION_NAMES[index]].soil
    for (const name in bare) add(name, bare[name] * weight * open)
    for (const name in shaded) add(name, shaded[name] * weight * (1 - open))
  }
  const cover = (name, share) => {
    if (share <= 0) return
    for (let i = 0; i < weights.length; i++) weights[i] *= 1 - share
    add(name, share)
  }
  const rough = noise(x / 2.1, z / 2.1, 90)
  if (field && field.border > 1.5) cover(BARE[field.crop] ?? 'dirt', smooth(1.5, 2.6, field.border))
  cover('gravel', smooth(0.5, 0.75, slope + 0.1 * rough))
  // Beds and banks: sand along the sea, gravel in the hills, mud in the lowlands.
  const wet = smooth(0.3, 0.06, above + 0.08 * rough)
  const salty = smooth(130, 60, sea)
  cover('sand', wet * salty)
  cover(regions.some(([index]) => REGION_NAMES[index] === 'fen') ? 'mud' : 'gravel', wet * (1 - salty))
  cover('dirt', smooth(ROAD_WIDTH + 0.7, ROAD_WIDTH - 0.5, road + 0.45 * rough) * smooth(-0.1, 0.25, above) * clamp(edge + 2))
  return weights
}
