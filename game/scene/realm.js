// Keeps the world around the hero loaded: first the species that grow there, then the chunks.
import { CHUNK, WINDOW_CHUNKS } from '../../engine/chunk.js'
import { makeGround } from '../../content/treegen.js'
import { Daylight } from './daylight.js'
import { Flora, SEEN_CLOSE } from './flora.js'
import { loadCity } from './city.js'
import { nearCity } from './goldacre.js'
import { GROUND } from './ground.js'
import { Land } from './land.js'
import { regionsAt } from './map.js'
import { placesNear } from './places.js'
import { REGIONS, REGION_NAMES } from './regions.js'
import { FIELD_TURF, SPECIES } from './species.js'
import { TRODDEN, grassesOf } from './turf.js'

const WORKERS = Math.max(1, Math.min(3, navigator.hardwareConcurrency - 2))
const SLACK = 20 // metres the hero may stray from the middle of the window
const RETRY = 1000 // milliseconds before a failed move is tried again
const GROW_AHEAD = 110 // metres beyond the window at which species start to grow

const WATER = {
  // Clear water over a light bed: red fades within a metre, green reaches deepest. Tint is the colour of
  // what floats in it, which takes over where the bed can no longer be seen.
  absorption: [1.25, 0.46, 0.5],
  tint: [0.0022, 0.0105, 0.0125],
  reflectivity: 2.2, // 1 is physical. From this high up that looks too dim
  ripple: 0.105, // steepness of the waves in a fresh breeze
}

const SPECIES_OF = REGION_NAMES.map((name) => {
  const { plants, grass, fields = [] } = REGIONS[name]
  const swards = [grass.open, grass.wood, ...fields.map((crop) => FIELD_TURF[crop])].filter(Boolean)
  return [...plants.map(({ species }) => species), ...swards.flatMap(grassesOf), TRODDEN]
})

export class Realm {
  daylight = new Daylight()
  #regions = new Map() // the regions that touch a chunk, by chunk
  #workers = []
  #city = null
  #turn = 0
  #awaited = new Map() // chunk key to the functions that take it, or the news that it failed
  #pausedUntil = 0
  #moving = null
  #lastChunk = ''
  #dirty = new Set()

  constructor(engine) {
    this.engine = engine
    this.land = new Land(() => engine.world)
    for (let i = 0; i < WORKERS; i++) {
      const worker = new Worker(new URL('./chunk.worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => this.#receive(data)
      worker.onerror = ({ message }) => this.#abandon(message ?? 'a worker did not start')
      this.#workers.push(worker)
    }
    this.flora = new Flora(engine, (species) => this.#workers.forEach((worker) => worker.postMessage({ species })))
  }

  // Makes the soils and an empty world for a place that will be entered next. What grows there starts
  // to grow meanwhile, trees first because they take longest.
  async prepare([x, z]) {
    const names = [...this.#speciesOf(fourAround(x, z))].filter((name) => SEEN_CLOSE.has(name))
    const isTree = (name) => SPECIES[name]?.kind === 'tree'
    this.flora.sow(names.filter(isTree))
    const ground = Promise.all(Object.values(GROUND).map((recipe) => makeGround(recipe)))
    this.flora.sow(names)
    await this.engine.setWorld({ ground: await ground, water: WATER })
  }

  // Loads everything around a place from nothing and leaves the screen free to draw meanwhile. With
  // `onGlimpse`, what grows right there comes first, and the place can be shown long before the rest.
  async enter([x, z], onProgress, onGlimpse) {
    const origin = originFor(x, z)
    this.engine.pace.isHurried = true
    const names = [...this.#speciesOf(windowAt(origin, 1))]
    const first = onGlimpse ? names.filter((name) => SEEN_CLOSE.has(name)) : []
    first.sort((a, b) => (SPECIES[a]?.kind === 'tree') - (SPECIES[b]?.kind === 'tree')) // they take longest
    const steps = names.length + WINDOW_CHUNKS ** 2
    let done = 0
    const advance = () => onProgress(++done / steps)
    const grow = (list) => Promise.all(list.map((name) => this.flora.need([name]).then(advance)))
    const [near, rest] = [first, names.filter((name) => !first.includes(name))].map(grow)
    if (onGlimpse) {
      await near
      await this.#bring(origin, fourAround(x, z))
      onGlimpse()
    }
    await Promise.all([near, rest])
    await this.#bring(origin, windowAt(origin, 0), advance)
    this.engine.pace.isHurried = false
  }

  // Neighbouring chunks can contain parts of the same crown. Rebuild
  // those too, in the same queue as streaming so an old reply cannot win.
  fell({ key, chunk }) {
    for (const worker of this.#workers) worker.postMessage({ remove: key })
    for (const cell of windowAround(chunk.i, chunk.j)) this.#dirty.add(String(cell))
  }

  // Call this every frame with the place of the hero.
  follow([x, z]) {
    const chunk = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`
    if (chunk !== this.#lastChunk) this.#lookAhead(x, z)
    this.#lastChunk = chunk
    if (this.#moving || performance.now() < this.#pausedUntil) return
    const { origin } = this.engine.world
    const strayed = [x, z].some((metres, axis) => Math.abs(metres - (origin[axis] + WINDOW_CHUNKS / 2) * CHUNK) > SLACK)
    if (!strayed && !this.#dirty.size) return
    const dirty = this.#dirty
    this.#dirty = new Set()
    this.#moving = this.#moveTo(strayed ? originFor(x, z) : origin, dirty)
      .catch((error) => {
        for (const cell of dirty) this.#dirty.add(cell)
        console.error(`The world could not move on: ${error.message}`)
        this.#pausedUntil = performance.now() + RETRY // then follow() tries again
      })
      .finally(() => (this.#moving = null))
  }

  // Grows what lies ahead, long before it comes into view.
  #lookAhead(x, z) {
    const ahead = this.#speciesOf(windowAt(originFor(x, z), Math.ceil(GROW_AHEAD / CHUNK)))
    this.flora.need(ahead).catch(() => {}) // already reported
  }

  // The window moves only once all its new chunks are there, so nothing half-built is ever seen.
  async #moveTo(origin, dirty) {
    const missing = windowAt(origin, 0).filter(([i, j]) => dirty.has(`${i},${j}`) || !this.engine.world.holds(i, j))
    await this.flora.need(this.#speciesOf(missing.flatMap(([i, j]) => windowAround(i, j))))
    await this.#bring(origin, missing)
  }

  async #bring(origin, chunks, onChunk = () => {}) {
    if (chunks.some(([i, j]) => nearCity(i, j))) {
      this.#city ??= loadCity(this.engine, this.#workers).catch((error) => {
        this.#city = null
        throw error
      })
      await this.#city
    }
    const arrivals = await Promise.all(
      chunks.map(async ([i, j]) => {
        const chunk = await this.#build(i, j)
        onChunk()
        return chunk
      }),
    )
    this.land.forget(origin)
    for (const { i, j, obstacles } of arrivals) this.land.add(i, j, obstacles)
    this.engine.world.show(origin, arrivals)
  }

  // Neighbours go to the same worker, because they share much of their planting.
  #build(i, j) {
    const worker = this.#workers[Math.floor(this.#turn++ / 4) % WORKERS]
    return new Promise((resolve, reject) => {
      this.#awaited.set(`${i},${j}`, { resolve, reject })
      worker.postMessage({ i, j })
    })
  }

  #receive({ i, j, error, ...chunk }) {
    const key = `${i},${j}`
    const waiting = this.#awaited.get(key)
    this.#awaited.delete(key)
    if (error) waiting?.reject(Error(`chunk ${key}: ${error}`))
    else waiting?.resolve({ i, j, ...chunk })
  }

  // Nobody may wait forever for a worker that is gone.
  #abandon(reason) {
    for (const { reject } of this.#awaited.values()) reject(Error(reason))
    this.#awaited.clear()
  }

  #speciesOf(chunks) {
    const regions = new Set(chunks.flatMap(([i, j]) => this.#regionsOf(i, j)))
    const places = new Set(chunks.flatMap(([i, j]) => placesNear([i * CHUNK, j * CHUNK], CHUNK)))
    const features = [...places].flatMap((place) => place.features.map(({ species }) => species))
    if (chunks.some(([i, j]) => nearCity(i, j))) features.push('olive', 'cypress')
    return new Set([...[...regions].flatMap((index) => SPECIES_OF[index]), ...features])
  }

  #regionsOf(i, j) {
    const key = i * 4096 + j
    if (!this.#regions.has(key)) {
      const found = new Set()
      for (let dz = 0; dz <= CHUNK; dz += 8)
        for (let dx = 0; dx <= CHUNK; dx += 8)
          for (const [index] of regionsAt(i * CHUNK + dx, j * CHUNK + dz)) found.add(index)
      this.#regions.set(key, [...found])
    }
    return this.#regions.get(key)
  }
}

const originFor = (...place) => place.map((metres) => Math.round(metres / CHUNK) - WINDOW_CHUNKS / 2)

// All chunks of a window, with a border of so many more around it.
function windowAt([left, back], border) {
  const side = WINDOW_CHUNKS + 2 * border
  return Array.from({ length: side ** 2 }, (_, k) => [left - border + (k % side), back - border + Math.floor(k / side)])
}

// The four chunks that meet closest to a place.
const fourAround = (...place) => {
  const [i, j] = place.map((metres) => Math.round(metres / CHUNK))
  return [i - 1, i].flatMap((column) => [j - 1, j].map((row) => [column, row]))
}

const windowAround = (i, j) => Array.from({ length: 9 }, (_, k) => [i - 1 + (k % 3), j - 1 + Math.floor(k / 3)])
