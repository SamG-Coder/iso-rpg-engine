// Decides what grows where. Every chunk is planted on its own and always in the same way, yet
// plants keep their distance across the borders: chunks take turns in a pattern of two by two, and
// each one makes room for the neighbours whose turn came before.
import { CHUNK } from '../../engine/chunk.js'
import { gardens, nearCity, wallDistance } from './goldacre.js'
import { FIELD_TURN } from './map.js'
import { clamp, hash, noise, randomiser, smooth } from './noise.js'
import { Patch } from './patch.js'
import { roadDistance } from './roads.js'
import { hidesPlace, placesNear } from './places.js'
import { REGIONS, REGION_NAMES } from './regions.js'
import { FIELD_TURF, SPECIES } from './species.js'
import { TRODDEN, dampnessAt, grassAt } from './turf.js'

const REMEMBERED = 160 // chunks
const ROADSIDE = 2.4 // metres from the middle of a road that plants leave free
const TURF_STEP = 1.45 // metres between tufts, which are three metres wide
const DRY = 0.25 // metres above the water
const SHRUB = 1.6 // metres, for plants whose recipe does not say how tall they are

const between = (value, low, high) => (value > low && value < high ? 1 : 0)
const dry = (spot) => (spot.above > DRY && !spot.field ? 1 : 0)

// The chance that a spot suits a plant. Names of crops are handled below.
const WHERE = {
  wood: (spot) => dry(spot) * (1 - spot.open),
  edge: (spot) => dry(spot) * 4 * spot.open * (1 - spot.open),
  open: (spot) => dry(spot) * spot.open,
  anywhere: dry,
  damp: (spot) => dry(spot) * smooth(0.5, 0.75, dampnessAt(spot)),
  crag: (spot) => dry(spot) * smooth(0.4, 0.6, spot.slope),
  roadside: (spot) => (spot.above > DRY ? between(spot.road, 2.9, 4.3) : 0),
  hedge: (spot) => (spot.field ? between(spot.field.border, 0, 1.2) : 0),
  shallows: (spot) => between(spot.above, -0.4, 0.1),
  waterside: (spot) => between(spot.above, -0.15, 0.28),
  deep: (spot) => between(spot.above, -1.1, -0.35),
  beach: (spot) => dry(spot) * between(spot.sea, 4, 48),
  dune: (spot) => dry(spot) * smooth(30, 55, spot.sea) * spot.open,
}
const suits = (where, spot) =>
  WHERE[where] ? WHERE[where](spot) : spot.field?.crop === where && spot.field.border > 1.7 ? 1 : 0

const reachOf = (spot, region) => spot.regions.find(([index]) => index === region)?.[1] ?? 0

// Circles that must not overlap.
class Room {
  #cells = new Map()

  take(circle) {
    for (const cell of this.#cellsOf(circle)) {
      if (!this.#cells.has(cell)) this.#cells.set(cell, [])
      this.#cells.get(cell).push(circle)
    }
  }

  fits(circle) {
    for (const cell of this.#cellsOf(circle))
      for (const other of this.#cells.get(cell) ?? [])
        if (Math.hypot(other.x - circle.x, other.z - circle.z) < other.radius + circle.radius) return false
    return true
  }

  *#cellsOf({ x, z, radius }) {
    const range = (middle) => [Math.floor((middle - radius) / 4), Math.floor((middle + radius) / 4)]
    const [[i0, i1], [j0, j1]] = [range(x), range(z)]
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) yield i * 4096 + j
  }
}

export class Planter {
  #patches = new Map()
  #plants = new Map()

  #remember(map, i, j, make) {
    const key = i * 4096 + j
    if (!map.has(key)) map.set(key, make())
    if (map.size > REMEMBERED) map.delete(map.keys().next().value)
    return map.get(key)
  }

  patch(i, j) {
    return this.#remember(this.#patches, i, j, () => new Patch(i, j))
  }

  // All plants that stand in a chunk: { species, x, y, z, scale, heading, tint }.
  plants(i, j) {
    return this.#remember(this.#plants, i, j, () => this.#plant(i, j))
  }

  // Those of the eight chunks around it.
  around(i, j) {
    const found = []
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) if (di || dj) found.push(...this.plants(i + di, j + dj))
    return found
  }

  #plant(i, j) {
    const patch = this.patch(i, j)
    const random = randomiser(Math.floor(hash(i, j, 7) * 2 ** 31))
    const crowns = new Room() // trees keep their distance from each other
    const floor = new Room() // everything else only from trunks and from its own kind
    const plants = []
    const occupy = ({ species, x, z, scale }) => {
      const { kind, spacing, trunk = 0 } = SPECIES[species]
      if (kind === 'tree') crowns.take({ x, z, radius: (spacing * scale) / 2 })
      floor.take({ x, z, radius: kind === 'tree' ? trunk * scale * 1.2 : (spacing * scale) / 2 })
    }
    const turn = (a, b) => (a & 1) + 2 * (b & 1)
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++)
        if (turn(i + di, j + dj) < turn(i, j))
          for (const plant of this.plants(i + di, j + dj)) if (SPECIES[plant.species]) occupy(plant)

    const place = (species, x, z, [low, high] = SPECIES[species].scale, luck = random, forced = false) => {
      const { kind, spacing, trunk = 0, sink = 0, floats } = SPECIES[species]
      const scale = low + (high - low) * luck()
      const radius = (spacing * scale) / 2
      const isTree = kind === 'tree'
      const fits = isTree
        ? crowns.fits({ x, z, radius }) && floor.fits({ x, z, radius: trunk * scale })
        : floor.fits({ x, z, radius })
      if (!fits && !forced) return
      const y = floats ? patch.spotAt(x, z).level : patch.heightAt(x, z) - sink * scale
      const plant = { species, x, y, z, scale, heading: Math.floor(luck() * 8), tint: luck() }
      plants.push(plant)
      occupy(plant)
    }

    const [x0, z0] = patch.corner
    this.#setFeatures(patch, place)
    const rules = patch.regions.flatMap((region) =>
      REGIONS[REGION_NAMES[region]].plants.map((rule) => ({ ...rule, region })),
    )
    // Trees choose their places first.
    rules.sort((a, b) => (SPECIES[a.species].kind === 'tree' ? 0 : 1) - (SPECIES[b.species].kind === 'tree' ? 0 : 1))
    const places = placesNear(patch.corner, CHUNK)
    for (const { species, where, each, patch: width, rows, region } of rules) {
      const { light, recipe } = SPECIES[species]
      const salt = region * 31 + species.length * 7 + species.charCodeAt(0)
      const consider = (x, z) => {
        const spot = patch.spotAt(x, z)
        const margin = ROADSIDE + (SPECIES[species].trunk ?? 0)
        if (where !== 'roadside' && spot.road < margin) return
        if (!light && places.some(({ at }) => hidesPlace(at, x, z, recipe.height ?? SHRUB))) return
        let chance = suits(where, spot) * reachOf(spot, region)
        if (chance > 0 && width) chance *= smooth(-0.05, 0.4, noise(x / width, z / width, salt))
        if (chance > 0 && random() < chance) place(species, x, z)
      }
      if (rows) for (const [x, z] of rowsAcross(patch.corner, rows)) consider(x, z)
      else
        for (let tries = CHUNK ** 2 / each; tries > random(); tries--)
          consider(x0 + random() * CHUNK, z0 + random() * CHUNK)
    }
    this.#layTurf(patch, plants)
    if (!nearCity(i, j)) return plants
    const outside = plants.filter(({ x, z, species }) =>
      wallDistance(x, z) > (SPECIES[species]?.kind === 'tree' ? 6 : 2.6))
    const inside = gardens.filter(({ x, z }) => Math.floor(x / CHUNK) === i && Math.floor(z / CHUNK) === j)
    return outside.concat(inside)
  }

  // What a named place is known for comes before everything else. All chunks that it touches draw
  // the same spots and keep their own.
  #setFeatures(patch, place) {
    const [x0, z0] = patch.corner
    for (const { at, features } of placesNear(patch.corner, CHUNK)) {
      features.forEach(({ species, scale, ring, ...where }, index) => {
        const { count } = where
        const margin = ROADSIDE + (SPECIES[species].trunk ?? 0)
        const luck = randomiser(Math.floor(hash(at[0], at[1], 200 + index) * 2 ** 31))
        for (let k = 0; k < count; k++) {
          const [x, z] = where.spot
            ? inClump(at, where, k, luck)
            : where.behind
              ? behind(at, where.behind, margin)
              : around(at, where, ring ? k / count : luck(), luck)
          const own = randomiser(Math.floor(luck() * 2 ** 31))
          if (x < x0 || z < z0 || x >= x0 + CHUNK || z >= z0 + CHUNK) continue
          const { road, above } = patch.spotAt(x, z)
          if (above > -0.1 && road > margin) place(species, x, z, scale, own, ring)
        }
      })
    }
  }

  // Overlapping turned tiles hide the seams. Tiles shrink toward bare ground.
  #layTurf(patch, plants) {
    const [x0, z0] = patch.corner
    const range = (start) => [Math.floor(start / TURF_STEP) - 1, Math.ceil((start + CHUNK) / TURF_STEP) + 1]
    const [[i0, i1], [j0, j1]] = [range(x0), range(z0)]
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const luck = (salt) => hash(i, j, 100 + salt)
        const [x, z] = [(i + 0.4 * luck(1)) * TURF_STEP, (j + 0.4 * luck(2)) * TURF_STEP]
        if (x < x0 || z < z0 || x >= x0 + CHUNK || z >= z0 + CHUNK) continue
        const spot = patch.spotAt(x, z)
        const sward = this.#swardAt(spot, luck(3), luck(4))
        if (!sward) continue
        const room = smooth(1.25, 2.9, spot.road) * smooth(0.06, 0.24, spot.above) * smooth(0.75, 0.5, spot.slope)
        if (room < 0.1) continue
        const damp = dampnessAt(spot)
        // Along a path only short grass is left, in small tufts.
        const isTrodden = room < 0.3 + 0.25 * luck(8)
        const lush = 0.5 + 0.5 * noise(x / 7.5, z / 7.5, 311)
        plants.push({
          species: isTrodden ? TRODDEN : grassAt(sward, spot, damp, luck(9)),
          x,
          y: patch.heightAt(x, z),
          z,
          scale: (0.3 + 0.7 * room) * (0.78 + 0.22 * luck(5) + 0.2 * lush),
          heading: Math.floor(luck(6) * 8),
          // Dry ground turns yellow, and no two patches have quite the same green.
          tint: clamp(0.52 - 0.4 * damp + 0.3 * noise(x / 13, z / 13, 312) + 0.16 * luck(7)),
        })
      }
  }

  // What kind of sward covers a spot, or null where the ground is bare.
  #swardAt(spot, pick, luck) {
    let rest = pick
    let index = spot.regions[0][0]
    for (const [candidate, weight] of spot.regions) {
      index = candidate
      rest -= weight
      if (rest < 0) break
    }
    const { grass, cover = 1 } = REGIONS[REGION_NAMES[index]]
    if (spot.field)
      return spot.field.border < 1.6
        ? grass.open
        : spot.field.border > 2.3
          ? (FIELD_TURF[spot.field.crop] ?? null)
          : null
    const shaded = luck > spot.open
    if (clamp((luck * 1.7) % 1) > cover * (shaded ? 0.55 : 1)) return null
    return shaded ? grass.wood : grass.open
  }
}

// A spot between two distances from a place, in a direction given as a share of a full turn.
function around([x, z], { from, to }, direction, luck) {
  const turn = 2 * Math.PI * direction
  const far = Math.sqrt(from ** 2 + (to ** 2 - from ** 2) * luck())
  return [x + Math.sin(turn) * far, z + Math.cos(turn) * far]
}

// Plants of a clump fill its circle evenly, a little shaken.
function inClump([x, z], { spot: [right, back], reach, count }, index, luck) {
  const turn = 2.4 * index + luck()
  const far = reach * Math.sqrt((index + luck()) / count)
  const [u, v] = [right + Math.sin(turn) * far, back + Math.cos(turn) * far]
  return [x + (u - v) * Math.SQRT1_2, z - (u + v) * Math.SQRT1_2]
}

// The nearest to straight up the screen that no road runs through.
function behind([x, z], far, margin) {
  for (const aside of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
    const spot = [x - Math.sin(Math.PI / 4 + aside) * far, z - Math.cos(Math.PI / 4 + aside) * far]
    if (roadDistance(...spot) > margin) return spot
  }
  return [x, z]
}

// Points on straight rows through a chunk. The rows run on into the next one.
function* rowsAcross([x0, z0], [apart, along]) {
  const [sin, cos] = [Math.sin(FIELD_TURN), Math.cos(FIELD_TURN)]
  const corners = [
    [x0, z0],
    [x0 + CHUNK, z0],
    [x0, z0 + CHUNK],
    [x0 + CHUNK, z0 + CHUNK],
  ]
  const range = (turn, step) => {
    const places = corners.map(turn)
    return [Math.floor(Math.min(...places) / step), Math.ceil(Math.max(...places) / step)]
  }
  const [u0, u1] = range(([x, z]) => x * cos + z * sin, along)
  const [v0, v1] = range(([x, z]) => z * cos - x * sin, apart)
  for (let row = v0; row <= v1; row++)
    for (let k = u0; k <= u1; k++) {
      const [u, v] = [(k + 0.3 * (hash(k, row, 90) - 0.5)) * along, row * apart + 0.12 * (hash(k, row, 91) - 0.5)]
      const [x, z] = [u * cos - v * sin, u * sin + v * cos]
      if (x >= x0 && z >= z0 && x < x0 + CHUNK && z < z0 + CHUNK) yield [x, z]
    }
}
