// All the water of the map. Every lake has its own height, and a brook or river carries it downhill
// to the sea. Streams start from a lake or a spring pool, never from nothing.
import { Course } from './course.js'
import { clamp, mix, noise } from './noise.js'

export const SEA_LEVEL = 0
export const DRY = -1000 // the water level where there is none
export const SHORE = 24 // metres from the water at which its level still matters
const REACH = 420 // metres around a stream that its valley may shape

// The original woodland demo's lake, moved beside the highway east of the garden.
export const FOREST_LAKE = {
  title: 'Forest Lake', x: -480, z: 132, level: 9.5, radius: 10, stretch: 4 / 3, turn: -Math.PI / 4,
}

// Uneven ovals: middle, surface height, size, how long they are and which way they point.
export const LAKES = [
  FOREST_LAKE,
  { title: 'Cloudmirror Tarn', x: -270, z: -1560, level: 33, radius: 62, stretch: 1.9, turn: 1.2 },
  { title: 'Stillmere', x: -640, z: 60, level: 8, radius: 66, stretch: 1.5, turn: 0.5 },
  { title: 'Black Eye', x: -1130, z: -1080, level: 29, radius: 27, stretch: 1.2, turn: 1 },
  { title: 'Hagwater', x: 1560, z: -1010, level: 27, radius: 30, stretch: 1.3, turn: 2.2 },
  { title: 'Moorpool', x: 1500, z: -120, level: 24, radius: 26, stretch: 1.7, turn: 0.2 },
  { title: 'Dewpond', x: -420, z: 930, level: 7, radius: 17, stretch: 1.3, turn: 0.7 },
  { title: 'Bell Spring', x: -1400, z: 676, level: 20, radius: 9, stretch: 1.2, turn: 0 },
]

// The Greywater, from the tarn through Emberwood, Goldacre and the fen to the sea. Like all
// streams it lists x, z, the height of the water and its width.
const GREYWATER = [
  [-262, -1500, 33, 5],
  [-236, -1420, 32.9, 5],
  [-190, -1260, 27, 5],
  [60, -1060, 18.5, 6],
  [130, -820, 14, 7],
  [-20, -560, 10.5, 8],
  [-90, -330, 8, 9],
  [60, -120, 6.4, 10],
  [150, 80, 5.4, 11],
  [70, 300, 4.4, 12],
  [120, 520, 3.2, 13],
  [300, 700, 2, 14],
  [260, 900, 1.3, 15],
  [130, 1080, 1.2, 15],
  [240, 1330, 1, 16],
  [330, 1580, 0, 24],
  [340, 1900, 0, 30],
]

export const STREAMS = [
  GREYWATER,
  // Out of Stillmere into the Greywater.
  [
    [-560, 40, 8, 4],
    [-480, -10, 7.9, 4],
    [-330, 40, 7.4, 4],
    [-190, -30, 6.9, 4],
    [-30, -60, 6.5, 4],
    [70, -110, 6.35, 4],
  ],
  // Out of the Black Eye, along the Elderwood into Stillmere.
  [
    [-1130, -1080, 29, 3],
    [-1250, -900, 26, 3],
    [-1330, -690, 21, 3],
    [-1300, -480, 17, 3],
    [-1120, -330, 13, 4],
    [-980, -160, 10, 4],
    [-840, -90, 8.6, 4],
    [-700, 40, 8, 4],
  ],
  // From Hagwater over the heath to Moorpool, then past the fields into the fen.
  [
    [1560, -1010, 27, 3],
    [1538, -950, 26.95, 3],
    [1500, -800, 26.4, 3],
    [1580, -560, 25.6, 3],
    [1540, -320, 24.6, 3],
    [1500, -120, 24, 3],
    [1350, 60, 18, 3],
    [1180, 300, 8.8, 4],
    [1010, 560, 6, 4],
    [880, 720, 4, 4],
    [700, 800, 2.4, 5],
    [520, 780, 1.85, 5],
    [285, 770, 1.75, 5],
  ],
  // Out of the Dewpond into the fen.
  [
    [-420, 930, 7, 2.5],
    [-398, 962, 6.9, 2.5],
    [-330, 1060, 3.6, 2.5],
    [-200, 1170, 1.4, 3],
    [-60, 1190, 1.2, 3],
    [125, 1090, 1.2, 3],
  ],
  // From Bell Spring down to the western sea.
  [
    [-1400, 676, 20, 2.5],
    [-1560, 770, 15, 3],
    [-1740, 730, 10, 3],
    [-1880, 800, 6, 3],
    [-2040, 830, 0, 4],
  ],
].map((points) => new Course(points, REACH))

// The land ends at the sea in the south, over a beach, and in the west, below cliffs.
const southernShore = (x) =>
  1660 +
  110 * Math.sin(x * 0.0027 + 0.8) +
  46 * Math.sin(x * 0.0083) -
  60 * Math.exp(-(((x - 330) / 150) ** 2)) +
  90 * noise(x / 190, 0, 72)
const westernShore = (z) => -1950 + 34 * noise(z / 170, 0, 73) + 12 * noise(z / 45, 0, 74)

function lakeEdge({ x, z, radius, stretch, turn }, px, pz) {
  const [dx, dz] = [px - x, pz - z]
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
  const far = Math.hypot((dx * cos + dz * sin) / stretch, dz * cos - dx * sin)
  return (far - radius) * mix(1, stretch, 0.4)
}

// Keep the old rippled outline in its original local coordinates.
function forestEdge(x, z) {
  const u = (x - FOREST_LAKE.x - 3) * 1.1
  const v = (z - FOREST_LAKE.z + 21) * 1.1
  const ripple = Math.sin(u * 0.31 + Math.sin(v * 0.17) * 1.7) + Math.sin(v * 0.37 - u * 0.13 + 2)
  return lakeEdge(FOREST_LAKE, x, z) + 0.55 * ripple
}

// How high the land may rise near water, relative to its surface. Shores start flat and steepen
// with distance, which cuts valleys wherever a stream meets high ground.
const beach = (edge, gentle, deepest) =>
  edge < 0 ? Math.max(0.3 + edge * gentle * 1.6, deepest) : 0.3 + edge * gentle * 0.5 + (edge * edge * gentle) / 110
const CLIFF = 2.4 // rise per metre

// How low it may lie: a bank holds the water in, then falls away.
const bank = (edge) =>
  edge < 0 ? 0.25 + edge * 1.5 : 0.25 + Math.min(edge * 0.06, 0.45) - Math.max(0, edge - SHORE) * 0.2

// What lakes, streams and the sea make of a spot. `edge` is the distance to the nearest shore in
// metres, negative in the water, and `level` the height of that water. Pools in the fen are not
// counted, they lie wherever the ground dips below `fenLevel`. Land has to stay between `floor` and `roof`.
export function waterAt(x, z) {
  const wobble = 3.2 * noise(x / 17, z / 17, 70) + 1.3 * noise(x / 6, z / 6, 71)
  const found = { edge: Infinity, stream: Infinity, level: DRY, roof: Infinity, floor: -Infinity, sea: Infinity }
  const meet = (edge, level, roof) => {
    if (edge < found.edge) Object.assign(found, { edge, level })
    found.roof = Math.min(found.roof, level + roof)
    found.floor = Math.max(found.floor, level + bank(edge))
  }
  for (const course of STREAMS) {
    const {
      distance,
      values: [level, width],
    } = course.near(x, z)
    if (distance === Infinity) continue
    const edge = distance - width / 2 + wobble * Math.min(0.55, width / 14)
    found.stream = Math.min(found.stream, edge)
    meet(edge, level, beach(edge, 0.42, -0.32 * Math.sqrt(width)))
  }
  for (const lake of LAKES) {
    const edge = lake === FOREST_LAKE ? forestEdge(x, z) : lakeEdge(lake, x, z) + wobble * Math.min(1, lake.radius / 30)
    if (edge < REACH) meet(edge, lake.level, beach(edge, 0.34, -2.1))
  }
  const south = southernShore(x) - z + wobble * 3
  meet(south, SEA_LEVEL, beach(south, 0.055, -6))
  const west = x - westernShore(z) + wobble
  meet(west, SEA_LEVEL, west * CLIFF - 1)
  found.sea = south
  return found
}

// Height of the ground water in the fen, level with the river that runs through it from north to
// south.
export const fenLevel = (z) => {
  const i = Math.max(
    1,
    GREYWATER.findIndex(([, south]) => south > z),
  )
  const [[, from, high], [, to, low]] = [GREYWATER[i - 1], GREYWATER[i]]
  return mix(high, low, clamp((z - from) / (to - from)))
}
