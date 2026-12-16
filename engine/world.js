// The part of the world that is in memory: a window of chunks around the camera. Everything on the
// GPU has a fixed size and wraps around, so moving on replaces chunks and never allocates.
import { BrickAtlas } from './bricks.js'
import {
  CELLS, CHUNK, INSTANCE_FLOATS, MAX_INSTANCES, MAX_PARTS, PART_WORDS, TEXELS, WINDOW_CHUNKS,
} from './chunk.js'
import { uploadImage } from './impostor.js'

const WINDOW = CHUNK * WINDOW_CHUNKS // metres
const SLOTS = WINDOW_CHUNKS ** 2
const SIDE_TEXELS = TEXELS * WINDOW_CHUNKS
const SIDE_CELLS = CELLS * WINDOW_CHUNKS
const MAX_SPECIES = 256
const SPECIES_FLOATS = 8
const INFO_FLOATS = 16
const TALL = 2.2 // metres of card that can hide a person
const DRY = { absorption: [0, 0, 0], tint: [0, 0, 0], reflectivity: 0, ripple: 0 }

const wrap = (value) => ((value % WINDOW_CHUNKS) + WINDOW_CHUNKS) % WINDOW_CHUNKS
const slotOf = (i, j) => wrap(j) * WINDOW_CHUNKS + wrap(i)

export class World {
  species = [] // by the index that instances carry. Entries stay reserved when a species leaves
  chunks = new Array(SLOTS).fill(null)
  origin = [0, 0] // the first chunk of the window, counted in chunks
  version = 0 // goes up with every change to what stands in the world
  #names = new Map()
  #heights = new Float32Array(SIDE_TEXELS ** 2 * 2) // of the ground and of the water
  #cells = new Float32Array(SIDE_CELLS ** 2 * 4)

  // `ground` lists up to eight soils, `water` says how all water looks. Where it is and how high it
  // stands comes with the chunks.
  constructor(device, { ground, water, brickDepth = 640 }) {
    this.device = device
    this.water = water
    const { STORAGE, UNIFORM, COPY_DST } = GPUBufferUsage
    const buffer = (bytes, usage = STORAGE) => device.createBuffer({ size: bytes, usage: usage | COPY_DST })
    this.info = buffer(INFO_FLOATS * 4, UNIFORM)
    this.instances = buffer(SLOTS * MAX_INSTANCES * INSTANCE_FLOATS * 4)
    this.speciesTable = buffer(MAX_SPECIES * SPECIES_FLOATS * 4)
    this.cells = buffer(this.#cells.byteLength)
    this.brickParts = buffer(SLOTS * MAX_PARTS * PART_WORDS * 4)
    this.bricks = new BrickAtlas(device, brickDepth)

    const texture = (format, layers) =>
      device.createTexture({
        size: [SIDE_TEXELS, SIDE_TEXELS, layers],
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      })
    // Without filtering of full floats, high ground loses a little precision.
    this.fullHeights = device.features.has('float32-filterable')
    this.heights = texture(this.fullHeights ? 'rg32float' : 'rg16float', 1)
    this.soil = texture('rgba8unorm', 2)
    const { size } = ground[0]
    const image = { width: size, height: size }
    this.groundAlbedo = uploadImage(device, image, 'rgba8unorm-srgb', ground.map(({ albedo, albedoMips }) => ({ data: albedo, mips: albedoMips })))
    this.groundNormal = uploadImage(device, image, 'rgba8unorm', ground.map(({ normal, normalMips }) => ({ data: normal, mips: normalMips })))
  }

  // --- Species ------------------------------------------------------------

  // Returns what chunk.js has to know about a species in order to plant it. `place` is where its
  // brick stands in the atlas.
  addSpecies(name, { card, brick, place, followsGround }) {
    if (!this.#names.has(name)) this.#names.set(name, this.#names.size)
    const index = this.#names.get(name)
    this.species[index] = { name, card, place, solid: !!brick }
    const { rect, depthRadius, texelsPerMetre, mipLevelCount } = card
    const row = new Float32Array([...rect, depthRadius, texelsPerMetre, mipLevelCount, followsGround ? 1 : 0])
    this.device.queue.writeBuffer(this.speciesTable, index * row.byteLength, row)
    return { index, brick: brick && { min: brick.min, voxel: brick.voxel, blocks: brick.blocks, place } }
  }

  removeSpecies(name) {
    const index = this.#names.get(name)
    const { card, place } = this.species[index]
    if (place) this.bricks.remove(place)
    card.colour.destroy()
    card.surface.destroy()
    this.species[index] = null
  }

  // --- Chunks -------------------------------------------------------------

  // Whether a chunk is in the window and loaded.
  holds(i, j) {
    const chunk = this.chunks[slotOf(i, j)]
    return chunk?.i === i && chunk.j === j
  }

  covers(x, z) {
    return this.holds(Math.floor(x / CHUNK), Math.floor(z / CHUNK))
  }

  // Moves the window in one go. `arrivals` lists { i, j, ...what chunk.js packed } for every chunk
  // that it did not cover before.
  show(origin, arrivals) {
    this.origin = origin
    for (const chunk of arrivals) this.#store(chunk)
    this.#writeCells()
    const loaded = this.chunks.filter(Boolean)
    const most = (key) => loaded.reduce((found, chunk) => Math.max(found, chunk[key]), 0)
    const { absorption, tint, reflectivity, ripple } = this.water ?? DRY
    const info = new Float32Array(INFO_FLOATS)
    info.set([origin[0] * CHUNK, origin[1] * CHUNK, most('top'), most('steepest')])
    info.set([...absorption, ripple, ...tint, reflectivity], 4)
    this.device.queue.writeBuffer(this.info, 0, info)
    this.version++
  }

  #store(chunk) {
    const { i, j, heights, soil, instances, parts } = chunk
    const { queue } = this.device
    const slot = slotOf(i, j)
    const [column, row] = [wrap(i) * TEXELS, wrap(j) * TEXELS]
    const size = [TEXELS, TEXELS]
    for (let line = 0; line < TEXELS; line++)
      this.#heights.set(heights.subarray(line * TEXELS * 2, (line + 1) * TEXELS * 2), ((row + line) * SIDE_TEXELS + column) * 2)
    const texels = this.fullHeights ? heights : new Float16Array(heights)
    queue.writeTexture({ texture: this.heights, origin: [column, row] }, texels, { bytesPerRow: TEXELS * 2 * texels.BYTES_PER_ELEMENT }, size)
    queue.writeTexture({ texture: this.soil, origin: [column, row] }, soil, { bytesPerRow: TEXELS * 4, rowsPerImage: TEXELS }, [...size, 2])
    queue.writeBuffer(this.instances, slot * MAX_INSTANCES * INSTANCE_FLOATS * 4, instances)
    queue.writeBuffer(this.brickParts, slot * MAX_PARTS * PART_WORDS * 4, parts)
    this.#storeCells(chunk, slot)
    this.chunks[slot] = { ...chunk, slot, tall: this.#tallPlants(chunk), heights: null, soil: null, parts: null }
  }

  // Lists of parts start at the chunk's own stretch of the buffer.
  #storeCells({ i, j, cells }, slot) {
    for (let line = 0; line < CELLS; line++) {
      const to = ((wrap(j) * CELLS + line) * SIDE_CELLS + wrap(i) * CELLS) * 4
      this.#cells.set(cells.subarray(line * CELLS * 4, (line + 1) * CELLS * 4), to)
      for (let k = 0; k < CELLS; k++) this.#cells[to + k * 4] += slot * MAX_PARTS
    }
  }

  #writeCells() {
    this.device.queue.writeBuffer(this.cells, 0, this.#cells)
  }

  #tallPlants({ draws, instances }) {
    const found = []
    for (const { species: index, first, count } of draws) {
      const { card, solid } = this.species[index]
      if (!solid) continue
      for (let i = first; i < first + count; i++) {
        const [x, y, z, scale] = instances.subarray(i * INSTANCE_FLOATS)
        if ((card.rect[3] - card.rect[1]) * scale > TALL) found.push({ x, y, z, scale, rect: card.rect })
      }
    }
    return found
  }

  // --- Questions ----------------------------------------------------------

  // Height of the solid ground, just as the GPU sees it.
  groundHeight(x, z) {
    return this.#read(x, z, 0)
  }

  // The same, or the water above it.
  height(x, z) {
    return Math.max(this.#read(x, z, 1), this.#read(x, z, 0))
  }

  #read(x, z, channel) {
    const [u, v] = [(x / WINDOW) * SIDE_TEXELS - 0.5, (z / WINDOW) * SIDE_TEXELS - 0.5]
    const [i, j] = [Math.floor(u), Math.floor(v)]
    const [s, t] = [u - i, v - j]
    const at = (a, b) => {
      const [column, row] = [a, b].map((index) => ((index % SIDE_TEXELS) + SIDE_TEXELS) % SIDE_TEXELS)
      return this.#heights[(row * SIDE_TEXELS + column) * 2 + channel]
    }
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t
  }

  // Tall plants within about a chunk of a spot.
  *tallNear(x, z) {
    const [ci, cj] = [Math.floor(x / CHUNK), Math.floor(z / CHUNK)]
    for (let j = cj - 1; j <= cj + 1; j++)
      for (let i = ci - 1; i <= ci + 1; i++) if (this.holds(i, j)) yield* this.chunks[slotOf(i, j)].tall
  }
}

export { CHUNK, WINDOW }
