// The test scene: a lake, a clearing and a footpath in mixed woodland.
import { growGrass, growPlant, growTree, makeGround } from '../../content/treegen.js'
import { Land } from './land.js'

const SIZE = 192 // metres

// Brown woodland water: red and blue fade first. Tint is the colour of what floats in it.
const WATER = {
  level: 1,
  absorption: [1, 0.7, 1.05],
  tint: [0.012, 0.02, 0.01],
  reflectivity: 4, // 1 is physical. From this high up that looks too dim
  ripple: 0.05,
}

// `spacing` is the clear radius around each plant, `scale` its random size range.
// `place` sinks a plant into the ground or floats it at a fixed height.
const PLANTS = {
  oak: { grow: growTree, recipe: { species: 'English Oak', seed: 334, height: 13 }, spacing: 10, scale: [0.85, 1.15] },
  beech: { grow: growTree, recipe: { species: 'European Beech', seed: 21 }, spacing: 10, scale: [0.75, 1] },
  birch: { grow: growTree, recipe: { species: 'Silver Birch', seed: 8 }, spacing: 4.5, scale: [0.75, 1.1] },
  pine: { grow: growTree, recipe: { species: 'Scots Pine', seed: 5 }, spacing: 7, scale: [0.85, 1.1] },
  spruce: { grow: growTree, recipe: { species: 'Norway Spruce', seed: 12 }, spacing: 7, scale: [0.5, 0.85] },
  hazel: { grow: growPlant, recipe: { species: 'Common Hazel', seed: 3 }, spacing: 1.8, scale: [0.5, 0.9] },
  bracken: { grow: growPlant, recipe: { species: 'Bracken', seed: 4 }, spacing: 0.7, scale: [0.6, 1.1] },
  fern: { grow: growPlant, recipe: { species: 'Lady Fern', seed: 9 }, spacing: 0.6, scale: [0.7, 1.2] },
  hairgrass: { grow: growPlant, recipe: { species: 'Tufted Hairgrass', seed: 2 }, spacing: 0.6, scale: [0.6, 1.1] },
  boulder: { grow: growPlant, recipe: { species: 'Granite Boulder', seed: 7 }, spacing: 1.4, scale: [0.4, 1.3], place: { sink: 0.2 } },
  erratic: { grow: growPlant, recipe: { species: 'Glacial Erratic', seed: 6 }, spacing: 1.6, scale: [0.4, 1], place: { sink: 0.25 } },
  reed: { grow: growPlant, recipe: { species: 'Common Reed', seed: 3 }, spacing: 0.5, scale: [0.55, 0.85] },
  cattail: { grow: growPlant, recipe: { species: 'Broadleaf Cattail', seed: 2 }, spacing: 0.4, scale: [0.6, 0.95] },
  iris: { grow: growPlant, recipe: { species: 'Yellow Flag Iris', seed: 6 }, spacing: 0.5, scale: [0.8, 1.1] },
  lily: { grow: growPlant, recipe: { species: 'White Water Lily', seed: 5 }, spacing: 0.75, scale: [0.5, 0.85], place: { y: WATER.level } },
  log: { grow: growPlant, recipe: { species: 'Mossy Fallen Timber', seed: 5 }, spacing: 1.6, scale: [1, 1.7], place: { sink: 0.05 } },
}

// Metres around the middle of a plant that nobody can walk through, at full size.
const TRUNKS = { oak: 0.55, beech: 0.5, birch: 0.2, pine: 0.35, spruce: 0.35, hazel: 0.3, boulder: 0.75, erratic: 0.85 }

const GRASSES = {
  meadow: { preset: 'meadow', seed: 734 },
  woodland: { preset: 'woodland', seed: 91 },
}

// Layer order matches the weights returned by `blend`.
const GROUND = [{ preset: 'meadow' }, { preset: 'woodland' }, { preset: 'dirt' }, { preset: 'dirt', soil: 'gravel', seed: 12 }]

// --- Shape of the land ----------------------------------------------------

const smooth = (low, high, x) => {
  const t = Math.min(1, Math.max(0, (x - low) / (high - low)))
  return t * t * (3 - 2 * t)
}

const ripple = (x, z) =>
  Math.sin(x * 0.31 + Math.sin(z * 0.17) * 1.7) * 0.5 + Math.sin(z * 0.37 - x * 0.13 + 2) * 0.5

// Metres from the middle of the lake, stretched into an uneven oval.
const LAKE = { x: -3, z: 21 }
function lakeDistance(x, z) {
  const [dx, dz] = [x - LAKE.x, z - LAKE.z]
  const [across, along] = [(dx - dz) * Math.SQRT1_2, (dx + dz) * Math.SQRT1_2]
  return Math.hypot(across * 0.75, along) + 1.1 * ripple(x * 1.1, z * 1.1)
}

const land = (x, z) =>
  2.6 +
  1.1 * Math.sin(x * 0.045 + 0.6) * Math.cos(z * 0.052) +
  0.4 * Math.sin(x * 0.11 - z * 0.09) +
  0.07 * ripple(x * 2, z * 2)

function height(x, z) {
  const bowl = 1 - smooth(3, 17, lakeDistance(x, z))
  return land(x, z) * (1 - bowl) + (WATER.level - 1.9) * bowl
}

const aboveWater = (x, z) => height(x, z) - WATER.level

const pathDistance = (x, z) => Math.abs(z - 7 * Math.sin(x * 0.07) - 3 * Math.sin(x * 0.023 + 1)) / 1.1
const meadow = (x, z) => 1 - smooth(15, 24, Math.hypot(x - 2, (z + 3) * 1.15) + 3 * ripple(x, z))
// The near bank of the lake stays open, so trees do not hide the water.
const shore = (x, z) => 1 - smooth(20, 25, Math.hypot(x - LAKE.x - 9, z - LAKE.z - 9) + 2 * ripple(x, z))
const clearing = (x, z) => Math.max(meadow(x, z), shore(x, z))

// Weights of meadow, woodland and dirt. Gravel takes the rest.
function blend(x, z) {
  const grown = smooth(0.06, 0.24, aboveWater(x, z) + 0.06 * ripple(x * 4, z * 4))
  const path = 1 - smooth(0.7, 1.9, pathDistance(x, z) + 0.35 * ripple(x * 4, z * 4))
  const open = Math.min(1, clearing(x, z) + 0.35 * smooth(0.3, 0.9, ripple(x * 0.7, z * 0.6)))
  return [(1 - path) * open, (1 - path) * (1 - open), path].map((weight) => weight * grown)
}

// --- Planting -------------------------------------------------------------

function randomiser(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Throws darts and keeps those that clear everything planted before.
function createPlanter(random) {
  const taken = []
  const instances = []
  const fits = (x, z, radius) => taken.every((spot) => Math.hypot(spot.x - x, spot.z - z) > spot.radius + radius)

  return {
    instances,
    scatter(names, attempts, suits) {
      for (let i = 0; i < attempts; i++) {
        const [x, z] = [random(), random()].map((value) => (value - 0.5) * (SIZE - 4))
        const species = names[Math.floor(random() * names.length)]
        const { spacing, scale: [low, high], place } = PLANTS[species]
        const scale = low + (high - low) * random()
        const radius = (spacing * scale) / 2
        if (random() > suits(x, z) || !fits(x, z, radius)) continue
        taken.push({ x, z, radius })
        instances.push({ species, x, z, scale, ...place, heading: Math.floor(random() * 8), tint: random() })
      }
    },
  }
}

function plantForest() {
  const random = randomiser(2026)
  const planter = createPlanter(random)
  const offPath = (x, z, margin) => (pathDistance(x, z) > margin && aboveWater(x, z) > 0.25 ? 1 : 0)
  // Full between two heights above the water, and in patches along the shore.
  const along = (low, high, patch) => (x, z) => {
    const above = aboveWater(x, z)
    return above > low && above < high ? smooth(-0.1, 0.5, ripple(x * 0.9 + patch, z * 0.9)) : 0
  }
  const inForest = (x, z) => offPath(x, z, 2.6) * (1 - clearing(x, z))
  const atEdge = (x, z) => offPath(x, z, 1.8) * (0.25 + 3 * clearing(x, z) * (1 - clearing(x, z)))

  // One old oak holds the clearing.
  planter.instances.push({ species: 'oak', x: 3, z: -7, scale: 1.15, heading: 2, tint: 0.4 })
  planter.scatter(['oak', 'beech', 'pine', 'spruce'], 2600, inForest)
  planter.scatter(['birch'], 900, (x, z) => offPath(x, z, 2.2) * (1 - shore(x, z)) * (0.3 * (1 - clearing(x, z)) + atEdge(x, z) * 0.5))
  planter.scatter(['hazel'], 700, atEdge)
  planter.scatter(['boulder', 'erratic', 'log'], 420, (x, z) => offPath(x, z, 1.6) * 0.7)
  planter.scatter(['reed', 'cattail'], 60000, along(-0.4, 0.1, 0))
  planter.scatter(['iris'], 16000, along(-0.15, 0.25, 3))
  planter.scatter(['lily'], 26000, along(-1.1, -0.35, 5))
  planter.scatter(['bracken', 'fern'], 5200, (x, z) => offPath(x, z, 1.6) * (1 - 0.92 * clearing(x, z)))
  planter.scatter(['hairgrass'], 1800, (x, z) => offPath(x, z, 1.5) * 0.6)
  return [...planter.instances, ...layGrass(random)]
}

// Overlapping turned tiles hide the seams. Tiles shrink toward the path.
function layGrass(random) {
  const tiles = []
  const step = 1.45
  for (let z = -SIZE / 2 + 1; z < SIZE / 2 - 1; z += step)
    for (let x = -SIZE / 2 + 1; x < SIZE / 2 - 1; x += step) {
      const [px, pz] = [x + (random() - 0.5) * 0.6, z + (random() - 0.5) * 0.6]
      const [meadow, woodland] = blend(px, pz)
      const cover = meadow + woodland
      if (cover < 0.6 || random() > meadow + woodland * 0.55) continue
      tiles.push({
        species: random() * cover < meadow ? 'meadow' : 'woodland',
        x: px,
        z: pz,
        scale: (0.45 + 0.55 * cover) * (0.8 + 0.3 * random()),
        heading: Math.floor(random() * 8),
        tint: 0.35 + 0.3 * random(),
      })
    }
  return tiles
}

// --- Loading --------------------------------------------------------------

export async function loadForest(engine, onProgress) {
  const total = Object.keys(PLANTS).length + Object.keys(GRASSES).length + GROUND.length
  let done = 0
  const track = async (label, job) => {
    const result = await job
    onProgress(++done / total, label)
    return result
  }
  // Trees take longest to grow, so they start first and nobody waits for them at the end.
  const plants = Object.entries(PLANTS).map(async ([name, { grow, recipe }]) =>
    engine.addSpecies(name, await track(name, grow(recipe))),
  )
  const grasses = Object.entries(GRASSES).map(async ([name, recipe]) =>
    engine.addSpecies(name, await track(name, growGrass(recipe)), { followsGround: true }),
  )
  const ground = await Promise.all(GROUND.map((recipe) => track('ground', makeGround(recipe))))
  await Promise.all([...plants, ...grasses])
  const instances = plantForest()
  engine.setWorld({ size: SIZE, height, blend, ground, water: WATER, instances })
  const obstacles = instances
    .filter(({ species }) => TRUNKS[species])
    .map(({ species, x, z, scale }) => ({ x, z, radius: TRUNKS[species] * scale }))
  return { start: [LAKE.x + 9, LAKE.z - 12], land: new Land({ height, waterLevel: WATER.level, reach: SIZE * 0.36, obstacles }) }
}
