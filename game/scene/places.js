// The places that have a name. Each is known for something that grows or lies there and nowhere else
// in such a way: a giant tree, a circle of toadstools, a field of boulders. Nothing is made by hand.
//
// `features` are set before anything else is planted, in this order: `count` of a species between two distances
// from the middle, in metres. `scale` is the size range. With `ring` they stand at even spaces and
// nothing may take their place. With `spot` they grow in a clump around a point: so many metres to the
// right and away from the camera, in the view the game starts with.

import { FORUM } from './goldacre.js'
import { noise, smooth } from './noise.js'
import { FOREST_LAKE } from './water.js'

// One of great size, set up the screen from the middle so that it does not hide the hero.
const giant = (species, scale, behind = 8) => ({ species, count: 1, behind, scale: [scale, scale], ring: true })

// A clump of plants that belong together.
const clump = (species, count, spot, reach, scale) => ({ species, count, spot, reach, scale, ring: true })

export const PLACES = {
  // Where the game starts. The hero is seen from close by here, so it is worth a careful look.
  garden: {
    title: 'The Apple Garden',
    at: [-560, 135],
    features: [
      clump('appletree', 1, [1.9, 2.5], 0, [0.95, 0.95]),
      clump('boulder', 1, [-2.5, 2.3], 0, [0.85, 0.85]),
      clump('mossrock', 2, [-1.6, 1.5], 0.35, [0.4, 0.55]),
      clump('mossrock', 2, [3.1, 1.3], 0.5, [0.35, 0.6]),
      clump('riverstone', 9, [-1.9, 1.0], 0.9, [0.4, 1]),
      clump('riverstone', 7, [2.5, 0.8], 0.8, [0.4, 0.9]),
      clump('ladyfern', 4, [-3.1, 1.2], 0.6, [0.6, 0.9]),
      clump('ladyfern', 3, [3.2, 2.3], 0.5, [0.6, 0.9]),
      clump('lavender', 9, [-1.2, 2.3], 0.6, [0.9, 1.2]),
      clump('daisy', 11, [1.4, 1.2], 0.9, [0.65, 0.95]),
      clump('daisy', 7, [-2.7, -0.4], 0.9, [0.65, 0.95]),
      clump('cornflower', 8, [2.7, -0.5], 0.8, [0.6, 0.85]),
      clump('poppy', 6, [-2.1, -1.1], 0.9, [0.5, 0.7]),
      clump('hazel', 1, [-3.4, -0.35], 0, [0.65, 0.65]),
    ],
  },
  forest: {
    title: FOREST_LAKE.title,
    at: [FOREST_LAKE.x + 8, FOREST_LAKE.z + 8],
    features: [
      clump('boulder', 1, [-4, 0], 0, [0.9, 0.9]),
      clump('ladyfern', 4, [-3.5, 0.2], 0.6, [0.7, 1.1]),
      clump('hazel', 1, [4, -1], 0, [0.8, 0.8]),
      clump('birch', 3, [-14, 17], 4, [0.8, 1]),
      clump('oak', 1, [5, 25], 0, [1, 1]),
    ],
  },
  shore: {
    title: 'Stillmere Shore',
    at: [-556, 118],
    features: [
      { species: 'boulder', count: 7, from: 9, to: 20, scale: [0.9, 1.7] },
      { species: 'daisy', count: 130, from: 4, to: 24, scale: [0.8, 1.2] },
    ],
  },
  goldacre: { title: 'Goldacre Forum', at: FORUM, features: [] },
  green: {
    title: 'Goldacre Green',
    at: [470, 150],
    features: [
      giant('walnut', 1, 11),
      { species: 'poppy', count: 220, from: 6, to: 25, scale: [0.8, 1.2] },
      { species: 'cornflower', count: 160, from: 6, to: 25, scale: [0.8, 1.2] },
    ],
  },
  ford: {
    title: 'Millford',
    at: [158, 78],
    features: [
      { species: 'riverstone', count: 46, from: 5, to: 30, scale: [0.5, 1.5] },
      { species: 'hawthorn', count: 5, from: 14, to: 24, scale: [0.8, 1.1] },
    ],
  },
  hollow: {
    title: 'The Hollow Chestnut',
    at: [-1480, -230],
    features: [
      giant('chestnut', 1.4, 12),
      { species: 'mossylog', count: 5, from: 8, to: 20, scale: [1.2, 1.9] },
      { species: 'ostrichfern', count: 60, from: 8, to: 24, scale: [0.8, 1.2] },
    ],
  },
  dell: {
    title: 'Bluebell Dell',
    at: [-1394, 660],
    features: [
      { species: 'mossrock', count: 9, from: 12, to: 28, scale: [0.7, 1.5] },
      { species: 'bluebell', count: 2600, from: 3, to: 24, scale: [1.2, 1.9] },
    ],
  },
  burn: {
    title: 'Lightning Clearing',
    at: [-980, -860],
    features: [
      { species: 'burntspruce', count: 6, from: 9, to: 24, scale: [0.6, 1.1] },
      { species: 'fireweed', count: 420, from: 4, to: 26, scale: [0.8, 1.2] },
    ],
  },
  tarn: {
    title: 'Cloudmirror',
    at: [-213, -1459],
    features: [
      { species: 'cottongrass', count: 420, from: 5, to: 27, scale: [1, 1.6] },
      { species: 'granite', count: 6, from: 9, to: 24, scale: [1.2, 2.4] },
    ],
  },
  pass: {
    title: 'Greyback Pass',
    at: [520, -1500],
    features: [
      { species: 'granite', count: 2, from: 6, to: 7, scale: [3.4, 3.8], ring: true },
      { species: 'scree', count: 18, from: 8, to: 24, scale: [0.8, 1.6] },
    ],
  },
  stones: {
    title: 'The Waiting Stones',
    at: [1330, -374],
    features: [
      { species: 'standingstone', count: 11, from: 12.5, to: 14.5, scale: [0.8, 1.5], ring: true },
      { species: 'heather', count: 240, from: 4, to: 24, scale: [0.9, 1.4] },
    ],
  },
  hag: {
    title: 'Hagwater',
    at: [1580, -987],
    features: [
      { species: 'deadoak', count: 7, from: 12, to: 25, scale: [0.7, 1.1] },
      { species: 'obsidian', count: 34, from: 6, to: 28, scale: [0.5, 1.5] },
    ],
  },
  causeway: {
    title: 'Candle Causeway',
    at: [402, 1000],
    features: [
      { species: 'bulrush', count: 300, from: 5, to: 24, scale: [1.2, 1.8] },
      { species: 'marigold', count: 260, from: 4, to: 24, scale: [0.9, 1.4] },
    ],
  },
  beach: {
    title: 'Saltwind Strand',
    at: [-632, 1672],
    features: [
      { species: 'shells', count: 60, from: 4, to: 26, scale: [0.9, 1.6] },
      { species: 'seaholly', count: 90, from: 6, to: 26, scale: [0.9, 1.4] },
    ],
  },
  cove: {
    title: 'Driftwood Cove',
    at: [1176, 1488],
    features: [
      { species: 'driftwood', count: 44, from: 5, to: 19, scale: [1.8, 4.2] },
      { species: 'basalt', count: 5, from: 14, to: 26, scale: [1, 1.8] },
    ],
  },
  steps: {
    title: 'Sunward Steps',
    at: [1264, 937],
    features: [
      { species: 'limestone', count: 16, from: 8, to: 26, scale: [0.9, 2.2] },
      { species: 'lavender', count: 320, from: 5, to: 25, scale: [0.9, 1.3] },
    ],
  },
  glade: {
    title: 'Ember Glade',
    at: [600, -800],
    features: [
      { species: 'redmaple', count: 9, from: 15, to: 17, scale: [1, 1.25], ring: true },
      { species: 'leaflitter', count: 260, from: 3, to: 22, scale: [1, 1.8] },
    ],
  },
  down: {
    title: 'Lupin Down',
    at: [-560, 800],
    features: [{ species: 'lupin', count: 640, from: 4, to: 28, scale: [0.8, 1.2] }],
  },

  // Off the roads, for those who wander.
  fallen: {
    title: 'The Fallen Giant',
    at: [-1800, -20],
    features: [giant('hollowlog', 4.2), { species: 'royalfern', count: 46, from: 5, to: 22, scale: [0.7, 1.1] }],
  },
  throne: {
    title: 'The Moss Throne',
    at: [-1790, -835],
    features: [giant('rootfan', 3.4), { species: 'mossrock', count: 12, from: 6, to: 20, scale: [0.5, 1.3] }],
  },
  ring: {
    title: 'Toadstool Ring',
    at: [-1270, -290],
    features: [{ species: 'flyagaric', count: 44, from: 8.5, to: 9.5, scale: [1.6, 3.2], ring: true }],
  },
  tumble: {
    title: 'The Tumbledown',
    at: [-600, -1610],
    features: [{ species: 'granite', count: 34, from: 2, to: 26, scale: [0.8, 3] }],
  },
  widow: {
    title: 'Widow Rock',
    at: [-1430, -1310],
    features: [giant('granite', 5.5), { species: 'scree', count: 26, from: 7, to: 20, scale: [0.7, 1.5] }],
  },
  vein: {
    title: 'The White Vein',
    at: [1240, -1720],
    features: [{ species: 'quartzvein', count: 24, from: 1, to: 20, scale: [0.7, 2.4] }],
  },
  teeth: {
    title: 'The Black Teeth',
    at: [1740, -1380],
    features: [{ species: 'obsidian', count: 46, from: 2, to: 20, scale: [1, 3.6] }],
  },
  rowan: {
    title: 'The Lonely Rowan',
    at: [1400, 280],
    features: [giant('rowan', 1.7), { species: 'bellheather', count: 420, from: 4, to: 26, scale: [0.9, 1.4] }],
  },
  olive: {
    title: 'The Thousand-Year Olive',
    at: [1410, 1010],
    features: [giant('olive', 1.9), { species: 'rockrose', count: 22, from: 9, to: 24, scale: [0.5, 0.9] }],
  },
  crown: {
    title: 'Chalk Crown',
    at: [-640, 1040],
    features: [{ species: 'chalk', count: 13, from: 10, to: 12, scale: [0.9, 1.8], ring: true }],
  },
  pipes: {
    title: 'The Organ Pipes',
    at: [806, 1686],
    features: [{ species: 'basalt', count: 40, from: 1, to: 11, scale: [1, 2.8] }],
  },
  beeches: {
    title: 'The Seven Beeches',
    at: [-1640, 1150],
    features: [{ species: 'beech', count: 7, from: 12, to: 14, scale: [1.2, 1.35], ring: true }],
  },
  embers: {
    title: 'Red Hollow',
    at: [260, -560],
    features: [
      { species: 'redmaple', count: 5, from: 6, to: 20, scale: [0.9, 1.4] },
      { species: 'swordfern', count: 90, from: 4, to: 24, scale: [0.7, 1.1] },
    ],
  },
  birches: {
    title: 'White Birches',
    at: [-230, -330],
    features: [
      { species: 'birch', count: 12, from: 9, to: 18, scale: [0.9, 1.15] },
      { species: 'bracken', count: 140, from: 3, to: 26, scale: [0.7, 1.1] },
    ],
  },
}

export const FEATURE_REACH = 32 // metres from the middle that features may cover
const TOWARD_CAMERA = Math.SQRT1_2 // along x and along z, in the view the game starts with

// How much a spot belongs to the clearing of a place, from 0 to 1. Clearings reach further toward the
// camera, from where trees would cover the place.
export function clearingAt(x, z) {
  let most = 0
  for (const name in PLACES) {
    const [px, pz] = PLACES[name].at
    const distance = Math.hypot(x - px, z - pz)
    if (distance > 52) continue
    const toward = Math.max(0, (x - px + z - pz) * TOWARD_CAMERA)
    most = Math.max(most, smooth(31, 17, distance - toward * 0.35 + 5 * noise(x / 9, z / 9, 41)))
  }
  return most
}

// Whether something this tall would cover the middle of a place, or stand right on it.
export function hidesPlace([px, pz], x, z, height) {
  const toward = (x - px + z - pz) * TOWARD_CAMERA
  const aside = Math.abs(x - px - (z - pz)) * TOWARD_CAMERA
  return (toward > 0 && toward < height * 1.4 && aside < height * 0.35 + 2) || Math.hypot(x - px, z - pz) < 3
}

// The places whose features may reach into a square.
export const placesNear = ([x, z], size) =>
  Object.values(PLACES).filter(
    ({ at }) =>
      at[0] > x - FEATURE_REACH &&
      at[0] < x + size + FEATURE_REACH &&
      at[1] > z - FEATURE_REACH &&
      at[1] < z + size + FEATURE_REACH,
  )
