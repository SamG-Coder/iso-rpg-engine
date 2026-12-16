// One chunk of land, worked out once and then read many times. The formulas of map.js are sampled
// on a grid shared by all chunks, so neighbours agree along their border.
import { CHUNK, TEXELS } from '../../engine/chunk.js'
import { LAYERS } from './ground.js'
import { clearingAt } from './places.js'
import { cropAt, heightAt, soilAt, spotAt } from './map.js'

const NODES = CHUNK + 4 // heights, one per metre, from one metre before the chunk to two behind it
const BROAD = 2 // metres between samples of everything that changes slowly
const BROAD_NODES = CHUNK / BROAD + 1
const FAR = 1000 // metres, instead of infinity
const FIELDS = ['edge', 'sea', 'road', 'open', 'slope', 'level']

// Weights of a curve that passes through four values and bends smoothly.
const cubic = (t) => [
  ((2 - t) * t - 1) * t * 0.5,
  ((3 * t - 5) * t * t + 2) * 0.5,
  ((4 - 3 * t) * t + 1) * t * 0.5,
  (t - 1) * t * t * 0.5,
]

export class Patch {
  #heights = new Float32Array(NODES ** 2)
  #broad = {}
  #regions = new Map() // region index to its weight at every node
  #spot = { regions: [] }

  constructor(i, j) {
    this.corner = [i * CHUNK, j * CHUNK]
    const [x0, z0] = this.corner
    for (let k = 0; k < this.#heights.length; k++)
      this.#heights[k] = heightAt(x0 - 1 + (k % NODES), z0 - 1 + Math.floor(k / NODES))

    for (const name of FIELDS) this.#broad[name] = new Float32Array(BROAD_NODES ** 2)
    for (let k = 0; k < BROAD_NODES ** 2; k++) {
      const [dx, dz] = [(k % BROAD_NODES) * BROAD, Math.floor(k / BROAD_NODES) * BROAD]
      const spot = spotAt(x0 + dx, z0 + dz, this.#slope(dx + 1, dz + 1))
      for (const name of FIELDS) this.#broad[name][k] = Math.min(spot[name], FAR)
      for (const [index, weight] of spot.regions) {
        if (!this.#regions.has(index)) this.#regions.set(index, new Float32Array(BROAD_NODES ** 2))
        this.#regions.get(index)[k] = weight
      }
    }
  }

  get regions() {
    return [...this.#regions.keys()]
  }

  #slope(column, row) {
    const at = (c, r) => this.#heights[r * NODES + c]
    return Math.hypot(at(column + 1, row) - at(column - 1, row), at(column, row + 1) - at(column, row - 1)) / 2
  }

  heightAt(x, z) {
    const [u, v] = [x - this.corner[0] + 1, z - this.corner[1] + 1]
    const [i, j] = [Math.min(NODES - 3, Math.floor(u)), Math.min(NODES - 3, Math.floor(v))]
    const [across, along] = [cubic(u - i), cubic(v - j)]
    let sum = 0
    for (let b = 0; b < 4; b++) {
      const row = (j - 1 + b) * NODES + i - 1
      for (let a = 0; a < 4; a++) sum += this.#heights[row + a] * across[a] * along[b]
    }
    return sum
  }

  // What map.js says about a spot in this chunk. The same object is handed out every time.
  spotAt(x, z) {
    const spot = this.#spot
    const [u, v] = [(x - this.corner[0]) / BROAD, (z - this.corner[1]) / BROAD]
    const [i, j] = [Math.min(BROAD_NODES - 2, Math.floor(u)), Math.min(BROAD_NODES - 2, Math.floor(v))]
    const [s, t] = [u - i, v - j]
    const at = j * BROAD_NODES + i
    const read = (grid) =>
      (grid[at] * (1 - s) + grid[at + 1] * s) * (1 - t) +
      (grid[at + BROAD_NODES] * (1 - s) + grid[at + BROAD_NODES + 1] * s) * t
    for (const name of FIELDS) spot[name] = read(this.#broad[name])
    spot.regions.length = 0
    for (const [index, grid] of this.#regions) {
      const weight = read(grid)
      if (weight > 0) spot.regions.push([index, weight])
    }
    spot.x = x
    spot.z = z
    spot.height = this.heightAt(x, z)
    spot.above = spot.height - spot.level
    const farmed = spot.edge > 9 && spot.road > 5 && clearingAt(x, z) < 0.5
    spot.field = farmed ? cropAt(x, z, spot.regions, spot.open) : null
    return spot
  }

  // The texels of the terrain: heights of ground and water, and two images with four soils each.
  texels() {
    const count = TEXELS ** 2
    const heights = new Float32Array(count * 2)
    const soil = new Uint8Array(count * 4 * 2)
    const weights = new Float64Array(LAYERS.length)
    for (let k = 0; k < count; k++) {
      const [x, z] = [k % TEXELS, Math.floor(k / TEXELS)].map(
        (texel, axis) => this.corner[axis] + ((texel + 0.5) / TEXELS) * CHUNK,
      )
      const spot = this.spotAt(x, z)
      heights.set([spot.height, spot.level], k * 2)
      soilAt(spot, weights)
      for (let layer = 0; layer < weights.length; layer++)
        soil[(layer >> 2) * count * 4 + k * 4 + (layer & 3)] = Math.round(weights[layer] * 255)
    }
    return { heights, soil }
  }
}
