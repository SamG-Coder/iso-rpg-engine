// The design of the land, four kilometres on a side. Everything here is a formula of the position,
// so any spot can be worked out on its own.
import { GRADE, wallDistance } from './goldacre.js'
import { LAYERS } from './ground.js'
import { LANDFORMS } from './landforms.js'
import { clamp, hash, hills, mix, noise, smooth, softMax, softMin } from './noise.js'
import { openShare } from './openness.js'
import { PLACES, clearingAt } from './places.js'
import { REGIONS, REGION_NAMES } from './regions.js'
import { ROAD_WIDTH, roadDistance } from './roads.js'
import { DRY, SHORE, fenLevel, waterAt } from './water.js'

export const HALF = 2048 // metres from the centre of the map to its edge
export const START = PLACES.garden.at

const BORDER = 190 // metres over which the height of one region turns into that of the next
const BLEND = 60 // metres over which soil and the lie of the land do
const LIST = REGION_NAMES.map((name) => REGIONS[name])
const FEN = REGION_NAMES.indexOf('fen')

// --- Regions --------------------------------------------------------------

const SITES = LIST.flatMap(({ sites }, index) => sites.map(([x, z]) => ({ index, x, z })))

// Metres to every region, beyond the nearest one.
function regionDistances(x, z) {
  const bend = (salt) => 190 * hills(x / 390, z / 390, 3, salt) + 9 * noise(x / 24, z / 24, salt + 3)
  const [wx, wz] = [x + bend(60), z + bend(64)]
  const distances = new Float64Array(LIST.length).fill(Infinity)
  let nearest = Infinity
  for (const site of SITES) {
    const distance = Math.hypot(wx - site.x, wz - site.z)
    distances[site.index] = Math.min(distances[site.index], distance)
    nearest = Math.min(nearest, distance)
  }
  return distances.map((distance) => distance - nearest)
}

// How strongly each region holds a spot, as [index, weight] pairs that add up to one.
function shares(distances, border) {
  const found = []
  let total = 0
  distances.forEach((distance, index) => {
    const weight = smooth(border, 0, distance)
    if (weight <= 0) return
    found.push([index, weight])
    total += weight
  })
  for (const pair of found) pair[1] /= total
  return found
}

export const regionsAt = (x, z) => shares(regionDistances(x, z), BLEND)

const shareOf = (regions, wanted) => regions.find(([index]) => index === wanted)?.[1] ?? 0

// --- The land -------------------------------------------------------------

// Mountains too steep to climb close the map in the north and east. The sea does in the south and
// west.
const WALL = { width: 150, slope: 1.5, height: 45 } // metres, and rise per metre
function wallAt(x, z, sea) {
  const wobble = 75 * hills(x / 190, z / 190, 2, 90)
  const inside = Math.min(z, -x) + HALF + wobble
  return clamp((WALL.width - inside) * WALL.slope, 0, WALL.height) * smooth(0, 60, sea)
}

// Height of the ground, and the water that shapes it.
function landAt(x, z) {
  const distances = regionDistances(x, z)
  const road = roadDistance(x, z)
  let land = 0
  for (const [index, weight] of shares(distances, BORDER))
    land += weight * (LIST[index].height + (index === FEN ? fenLevel(z) : 0))
  // Roads pick the gentle ground. In the fen there is none, so they run between the pools.
  const calm = smooth(4, 22, road)
  const regions = shares(distances, BLEND)
  for (const [index, weight] of regions) land += weight * (index === FEN ? 1 : calm) * LANDFORMS[LIST[index].form](x, z)

  const water = waterAt(x, z)
  const fen = shareOf(regions, FEN)
  if (fen > 0.3 && water.edge > 5) water.level = fenLevel(z)
  else if (water.edge > SHORE) water.level = DRY
  land += wallAt(x, z, water.sea)
  let height = softMin(softMax(land, water.floor, 1), water.roof, 1.2)
  if (road < 12 && water.level > DRY) {
    const ford = mix(-0.2, 0.42, smooth(-0.5, 3.5, water.stream))
    height = Math.max(height, water.level + ford - Math.max(0, road - 2.2) * 0.35)
  }
  // One level terrace. Blend the foundations out into the existing fields.
  const distance = wallDistance(x, z)
  if (distance < 13) height = mix(GRADE, height, smooth(5, 13, distance))
  return { height, road, regions, water }
}

export const heightAt = (x, z) => landAt(x, z).height
export const levelAt = (x, z) => landAt(x, z).water.level

// --- Fields ---------------------------------------------------------------

const FIELD = { long: 62, wide: 44 } // metres
export const FIELD_TURN = 0.35 // radians, the direction of their rows

// The field a spot lies in: a number that belongs to it, and metres to its edge.
function fieldAt(x, z) {
  const [sin, cos] = [Math.sin(FIELD_TURN), Math.cos(FIELD_TURN)]
  const bend = 5 * noise(x / 90, z / 90, 50)
  const [u, v] = [x * cos + z * sin + bend, z * cos - x * sin + bend]
  const row = Math.floor(v / FIELD.wide)
  const shifted = u + hash(row, 0, 51) * FIELD.long
  const column = Math.floor(shifted / FIELD.long)
  const [a, b] = [shifted - column * FIELD.long, v - row * FIELD.wide]
  return { kind: Math.floor(hash(column, row, 52) * 1e6), border: Math.min(a, FIELD.long - a, b, FIELD.wide - b) }
}

// What grows in the field at a spot, or null where nobody farms.
export function cropAt(x, z, regions, open) {
  const [index, weight] = regions.reduce((best, pair) => (pair[1] > best[1] ? pair : best))
  const { fields } = LIST[index]
  if (!fields || weight < 0.8 || open < 0.99) return null
  const field = fieldAt(x, z)
  return { ...field, crop: fields[field.kind % fields.length] }
}

// --- What a spot is like --------------------------------------------------

// Open ground: none under the trees, one in a clearing, at a named place and by the water.
export function opennessAt(x, z, regions = regionsAt(x, z), edge = waterAt(x, z).edge) {
  let open = 0
  for (const [index, weight] of regions) open += weight * openShare(LIST[index], x, z)
  return Math.max(open, clearingAt(x, z), smooth(7, 2, edge))
}

// Everything planting and painting need to know. `slope` is the rise per metre, `above` the height
// over the nearest water, `edge` the distance to a lake, stream or sea, and `sea` that to the beach.
export function spotAt(x, z, slope = 0) {
  const { height, road, regions, water } = landAt(x, z)
  const { level, edge, sea } = water
  const open = opennessAt(x, z, regions, edge)
  const field = edge > 9 && road > 5 && clearingAt(x, z) < 0.5 ? cropAt(x, z, regions, open) : null
  return { x, z, height, level, above: height - level, slope, regions, edge, sea, road, open, field }
}

// The soil of fields. Others lie bare.
const FIELD_SOIL = {
  wheat: 'meadow',
  barley: 'meadow',
  hay: 'meadow',
  rapeseed: 'meadow',
  orchard: 'meadow',
  fallow: 'dry',
  olives: 'dry',
}

// Weights of the ground layers at a spot. They add up to one.
export function soilAt(spot, weights = new Float64Array(LAYERS.length)) {
  const { x, z, above, slope, regions, road, open, field, sea } = spot
  weights.fill(0)
  const add = (name, weight) => (weights[LAYERS.indexOf(name)] += weight)
  for (const [index, weight] of regions) {
    const [bare, shaded] = LIST[index].soil
    for (const name in bare) add(name, bare[name] * weight * open)
    for (const name in shaded) add(name, shaded[name] * weight * (1 - open))
  }
  // Lays one soil over the others.
  const cover = (name, share) => {
    if (share <= 0) return
    for (let i = 0; i < weights.length; i++) weights[i] *= 1 - share
    add(name, share)
  }
  const rough = noise(x / 2.1, z / 2.1, 91)
  if (field && field.border > 1.5) cover(FIELD_SOIL[field.crop] ?? 'dirt', smooth(1.5, 2.6, field.border))
  cover('gravel', smooth(0.5, 0.8, slope + 0.1 * rough))
  // Beds and banks: sand along the sea, mud in the fen, gravel everywhere else.
  const wet = smooth(0.3, 0.06, above + 0.08 * rough)
  cover('gravel', wet)
  cover('mud', wet * clamp(shareOf(regions, FEN)))
  cover('sand', wet * smooth(130, 60, sea))
  cover('dirt', smooth(ROAD_WIDTH + 0.7, ROAD_WIDTH - 0.5, road + 0.45 * rough) * smooth(-0.1, 0.25, above))
  return weights
}
