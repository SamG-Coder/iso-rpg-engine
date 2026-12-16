// Finds the chunks and plants on screen. Runs every frame while the camera moves and looks at
// thousands of plants, so it works with plain numbers and lists that are used again and again.
import { CHUNK, INSTANCE_FLOATS, MAX_INSTANCES, WINDOW_CHUNKS } from './chunk.js'
import { MAX_SPECIES } from './world.js'

const OVERHANG = 12 // metres a plant may reach beyond its chunk
const SPARE = 1 // metres, for cards that bend along the slope
const MOST_PLANTS = WINDOW_CHUNKS ** 2 * MAX_INSTANCES

export class Culling {
  chunks = [] // that show any ground
  ids = new Uint32Array(MOST_PLANTS) // of the plants on screen, all of one species after another
  total = 0
  first = new Uint32Array(MAX_SPECIES) // where the ids of each species begin
  count = new Uint32Array(MAX_SPECIES)
  #picked = new Uint32Array(MOST_PLANTS) // the same ids in the order they were found
  #species = new Uint16Array(MOST_PLANTS)
  #next = new Uint32Array(MAX_SPECIES)

  // `wide` and `high` are half the size of the image in metres.
  update(world, camera, wide, high) {
    this.chunks.length = 0
    this.count.fill(0)
    this.total = 0
    for (const chunk of world.chunks) {
      if (!chunk || !isInView(chunk, camera, wide, high, OVERHANG)) continue
      if (isInView(chunk, camera, wide, high, 0)) this.chunks.push(chunk)
      for (const draw of chunk.draws)
        this.#pick(chunk, draw, world.species[draw.species].card.rect, camera, wide + SPARE, high + SPARE)
    }
    this.#sort(world.species.length)
  }

  #pick({ instances, slot }, { species, first, count }, rect, { focus, right, up }, wide, high) {
    for (let id = first, at = first * INSTANCE_FLOATS; id < first + count; id++, at += INSTANCE_FLOATS) {
      const x = instances[at] - focus[0]
      const y = instances[at + 1] - focus[1]
      const z = instances[at + 2] - focus[2]
      const scale = instances[at + 3]
      const across = x * right[0] + y * right[1] + z * right[2]
      if (across + rect[2] * scale < -wide || across + rect[0] * scale > wide) continue
      const rise = x * up[0] + y * up[1] + z * up[2]
      if (rise + rect[3] * scale < -high || rise + rect[1] * scale > high) continue
      this.#picked[this.total] = slot * MAX_INSTANCES + id
      this.#species[this.total++] = species
      this.count[species]++
    }
  }

  // Puts plants of one species next to each other, so that each species is a single draw.
  #sort(species) {
    for (let i = 0, start = 0; i < species; i++) {
      this.first[i] = this.#next[i] = start
      start += this.count[i]
    }
    for (let i = 0; i < this.total; i++) this.ids[this.#next[this.#species[i]]++] = this.#picked[i]
  }
}

// Whether any part of a chunk, grown by a margin, may be on screen.
function isInView({ i, j, lowest, top }, { right, up, focus }, wide, high, margin) {
  const x = (i + 0.5) * CHUNK - focus[0]
  const y = (lowest + top) / 2 - focus[1]
  const z = (j + 0.5) * CHUNK - focus[2]
  const side = CHUNK / 2 + margin
  const tall = (top - lowest) / 2
  const reachOf = (axis) => (Math.abs(axis[0]) + Math.abs(axis[2])) * side + Math.abs(axis[1]) * tall
  return (
    Math.abs(x * right[0] + y * right[1] + z * right[2]) < wide + reachOf(right) &&
    Math.abs(x * up[0] + y * up[1] + z * up[2]) < high + reachOf(up)
  )
}
