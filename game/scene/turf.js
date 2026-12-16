// The grasses of the map and where each of them grows.
//
// A sward is never one grass. Each species has its own green, its own flower heads and its own idea of a
// good spot: sheep's fescue stays fine and grey on dry banks, Yorkshire fog turns whole patches soft and
// pinkish, hair-grass and sedge sit in the damp hollows. Plants spread from their roots, so they stand
// in patches a few metres wide that run into each other.
import { clamp, noise, smooth } from './noise.js'

const turf = (preset, seed, more) => ({ kind: 'grass', recipe: { preset, seed, ...more } })

// `green` is the colour of the leaves, `tips` that of the flower heads, sizes are in metres.
export const TURF = {
  // Meadows
  ryegrass: turf('meadow', 734, { green: '#4f8432', tips: '#a3bd58' }),
  dogstail: turf('meadow', 211, {
    height: 0.2,
    width: 0.009,
    density: 150,
    dryness: 0.3,
    green: '#648a35',
    tips: '#b4b864',
  }),
  bent: turf('meadow', 305, { height: 0.26, width: 0.007, density: 165, bend: 0.4, green: '#5f853b', tips: '#ab8f66' }),
  yorkshirefog: turf('meadow', 419, {
    height: 0.33,
    width: 0.015,
    density: 96,
    bend: 0.46,
    dryness: 0.1,
    green: '#6f8f5c',
    tips: '#c9a3a0',
  }),
  redfescue: turf('meadow', 527, {
    height: 0.17,
    width: 0.005,
    density: 215,
    bend: 0.62,
    dryness: 0.24,
    green: '#587a51',
    tips: '#a9a883',
  }),
  vernal: turf('meadow', 640, {
    height: 0.24,
    width: 0.01,
    density: 118,
    dryness: 0.42,
    green: '#688a39',
    tips: '#cfc070',
  }),
  cocksfoot: turf('tussock', 88, {
    height: 0.46,
    width: 0.021,
    density: 46,
    bend: 0.6,
    dryness: 0.12,
    green: '#557f42',
    tips: '#a6b878',
  }),
  hairgrass: turf('tussock', 93, {
    height: 0.5,
    width: 0.011,
    density: 70,
    bend: 0.82,
    dryness: 0.22,
    green: '#3f6c33',
    tips: '#a89b62',
  }),
  trodden: turf('lawn', 17, {
    height: 0.055,
    density: 120,
    patchiness: 0.6,
    dryness: 0.3,
    green: '#5c8236',
    tips: '#97a955',
  }),
  // Short turf
  lawn: turf('lawn', 12),
  clover: turf('lawn', 29, { height: 0.07, width: 0.024, density: 190, bend: 0.75, green: '#3d7a3a', tips: '#7fa86a' }),
  // Woods
  falsebrome: turf('woodland', 91, {
    height: 0.27,
    width: 0.015,
    density: 78,
    dryness: 0.1,
    green: '#6f9a38',
    tips: '#b3c65c',
  }),
  woodmelick: turf('woodland', 132, {
    height: 0.2,
    width: 0.01,
    density: 92,
    dryness: 0.2,
    green: '#4f7a37',
    tips: '#8f9d4e',
  }),
  woodsedge: turf('woodland', 155, {
    height: 0.3,
    width: 0.019,
    density: 52,
    bend: 0.85,
    dryness: 0.18,
    green: '#375f30',
    tips: '#7f9a48',
  }),
  // High ground and heath
  sheepsfescue: turf('alpine', 33, { height: 0.11, width: 0.005, density: 190, green: '#61795c', tips: '#a9a98a' }),
  matgrass: turf('alpine', 46, {
    height: 0.15,
    width: 0.006,
    density: 120,
    bend: 0.2,
    dryness: 0.75,
    green: '#8a8a58',
    tips: '#cfc193',
  }),
  wavyhairgrass: turf('alpine', 59, {
    height: 0.24,
    width: 0.005,
    density: 120,
    dryness: 0.4,
    green: '#5f7a3c',
    tips: '#b98f7c',
  }),
  bluemoorgrass: turf('alpine', 72, {
    height: 0.17,
    width: 0.011,
    density: 92,
    dryness: 0.15,
    green: '#4c7364',
    tips: '#8d8fa6',
  }),
  // Wet ground
  sedge: turf('sedge', 47, { green: '#55783f', tips: '#a0b361' }),
  foxtail: turf('sedge', 61, { height: 0.34, width: 0.014, density: 96, bend: 0.5, green: '#5d8560', tips: '#a2a594' }),
  reedgrass: turf('sedge', 77, {
    height: 0.62,
    width: 0.023,
    density: 52,
    bend: 0.24,
    dryness: 0.2,
    green: '#5a8a3f',
    tips: '#b7a070',
  }),
  // Dunes and dry terraces
  tussock: turf('tussock', 58),
  sandfescue: turf('tussock', 67, { height: 0.2, width: 0.005, density: 130, green: '#6f8f7c', tips: '#b9bf9a' }),
  pasture: turf('pasture', 64),
  oatgrass: turf('pasture', 81, {
    height: 0.46,
    density: 70,
    bend: 0.5,
    dryness: 0.66,
    green: '#8d8a42',
    tips: '#d9b27e',
  }),
  thatch: turf('pasture', 97, {
    height: 0.24,
    width: 0.008,
    density: 120,
    dryness: 0.5,
    green: '#6d7f3c',
    tips: '#c3b36a',
  }),
  // Downs
  prairie: turf('prairie', 71),
  brome: turf('prairie', 103, {
    height: 0.5,
    width: 0.011,
    density: 110,
    dryness: 0.3,
    green: '#6c8a44',
    tips: '#c79f86',
  }),
  quaking: turf('prairie', 118, {
    height: 0.34,
    width: 0.007,
    density: 130,
    bend: 0.6,
    dryness: 0.35,
    green: '#7c9440',
    tips: '#b28fa0',
  }),
  // Fields
  wheat: turf('prairie', 82, {
    height: 0.82,
    density: 190,
    bend: 0.2,
    patchiness: 0.08,
    dryness: 0.9,
    green: '#a98a3c',
    tips: '#e3c06a',
  }),
  barley: turf('prairie', 83, {
    height: 0.66,
    density: 200,
    bend: 0.5,
    patchiness: 0.08,
    dryness: 0.7,
    green: '#9a9650',
    tips: '#ded08c',
  }),
}

// What grows together: how damp each grass likes the ground, from 0 on a dry bank to 1 in a wet hollow,
// and how much of it there is.
const SWARDS = {
  meadow: {
    ryegrass: [0.5, 1.3],
    dogstail: [0.35, 0.7],
    bent: [0.3, 0.7],
    yorkshirefog: [0.65, 0.8],
    redfescue: [0.12, 1.1],
    vernal: [0.45, 0.45],
    cocksfoot: [0.6, 0.35],
    hairgrass: [0.95, 1],
  },
  lawn: { lawn: [0.5, 1], clover: [0.6, 0.7], dogstail: [0.35, 0.6], redfescue: [0.15, 0.6] },
  woodland: { falsebrome: [0.4, 1], woodmelick: [0.3, 1], woodsedge: [0.75, 0.9] },
  alpine: { sheepsfescue: [0.2, 1], matgrass: [0.35, 0.8], wavyhairgrass: [0.5, 0.8], bluemoorgrass: [0.75, 0.6] },
  sedge: { sedge: [0.9, 1], foxtail: [0.7, 0.9], reedgrass: [1, 0.45], yorkshirefog: [0.5, 0.5] },
  tussock: { tussock: [0.4, 1], sandfescue: [0.15, 1], redfescue: [0.5, 0.5] },
  pasture: { pasture: [0.2, 1], oatgrass: [0.4, 0.7], thatch: [0.6, 0.8] },
  prairie: { prairie: [0.4, 1], brome: [0.3, 0.9], quaking: [0.2, 0.8], yorkshirefog: [0.75, 0.6] },
  wheat: { wheat: [0.5, 1] },
  barley: { barley: [0.5, 1] },
}

export const TRODDEN = 'trodden' // what is left along a path
const PICKY = 0.28 // how far from its favourite ground a grass still does well
const PATCH = 4.6 // metres from one patch to the next
const CLANNISH = 3.4 // how strongly a grass keeps to its patches

export const grassesOf = (sward) => Object.keys(SWARDS[sward])

// How damp a spot is: low along the water and in the shade, drained where it slopes.
export function dampnessAt({ x, z, above, slope, open }) {
  const ground = 0.42 + 0.3 * noise(x / 31, z / 31, 301) + 0.18 * noise(x / 9, z / 9, 302)
  return clamp(ground + 0.5 * smooth(2.2, 0.2, above) + 0.16 * (1 - open) - 0.9 * smooth(0.05, 0.45, slope))
}

// The grass that has won a spot. `luck` from 0 to 1 decides where several would do.
export function grassAt(sward, { x, z }, damp, luck) {
  const grasses = Object.entries(SWARDS[sward])
  const weights = grasses.map(([name, [likes, share]], index) => {
    const suits = Math.exp(-(((damp - likes) / PICKY) ** 2))
    const salt = 320 + index * 7 + name.length
    const spread = noise(x / PATCH, z / PATCH, salt) + 0.5 * noise(x / (PATCH * 0.37), z / (PATCH * 0.37), salt + 3)
    return share * (0.04 + suits) * Math.exp(CLANNISH * spread)
  })
  let rest = luck * weights.reduce((sum, weight) => sum + weight, 0)
  const won = weights.findIndex((weight) => (rest -= weight) <= 0)
  return grasses[Math.max(0, won)][0]
}
