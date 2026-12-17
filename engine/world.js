// The part of the world that is in memory: a window of chunks around the camera. Its tables on the
// GPU have a fixed size and wrap around, so moving on only replaces chunks. Only a species that is
// met for the first time takes more memory.
import { BrickStore } from './bricks.js'
import { CELLS, CHUNK, INSTANCE_FLOATS, MAX_INSTANCES, MAX_PARTS, PART_WORDS, TEXELS, WINDOW_CHUNKS, wholeBrick } from './chunk.js'
import { TEXELS_PER_METRE, uploadImage } from './impostor.js'
import { BLOCK } from './voxelize.js'

const WINDOW = CHUNK * WINDOW_CHUNKS // metres
const SLOTS = WINDOW_CHUNKS ** 2
const SIDE_TEXELS = TEXELS * WINDOW_CHUNKS
const SIDE_CELLS = CELLS * WINDOW_CHUNKS
export const MAX_SPECIES = 256
const SPECIES_FLOATS = 8
const INFO_FLOATS = 16
const TALL = 2.2 // metres of card that can hide a person
const CLOSE = 1.4 // screen pixels per texel of a usual card, from where on finer ones are used
const DRY = { absorption: [0, 0, 0], tint: [0, 0, 0], reflectivity: 0, ripple: 0 }

const wrap = (value) => ((value % WINDOW_CHUNKS) + WINDOW_CHUNKS) % WINDOW_CHUNKS
const slotOf = (i, j) => wrap(j) * WINDOW_CHUNKS + wrap(i)
const along = (axis, x, y, z) => x * axis[0] + y * axis[1] + z * axis[2]

export class World {
  species = [] // by the index that instances carry
  chunks = new Array(SLOTS).fill(null)
  origin = [0, 0] // the first chunk of the window, counted in chunks
  version = 0 // goes up with every change to what stands in the world
  tree = null // the tree the hero is working on
  motion = 0
  changes = []
  #heights = new Float32Array(SIDE_TEXELS ** 2 * 2) // of the ground and of the water
  #cells = new Float32Array(SIDE_CELLS ** 2 * 4)
  #isClose = false

  // The path tracer must forget both the old and new silhouette.
  invalidate(position, radius, shadows = false) {
    this.changes.push({ position, radius, shadows })
    this.motion++
  }

  // The mesh replaces exactly one instance. Keep a felled tree in its
  // landing pose until the replacement chunks arrive together.
  tilt(chunk, index, heading, pose) {
    if (this.chunks[chunk.slot] !== chunk) return
    const id = chunk.slot * MAX_INSTANCES + index
    if (!pose) {
      if (this.tree?.id === id) this.#releaseTree()
      return
    }
    if (this.tree?.id !== id) {
      if (this.tree) this.#releaseTree()
      this.tree = this.#movingTree(chunk, index, id, heading)
    }
    this.tree.pose = pose
    this.invalidate(this.tree.position, this.tree.radius)
  }

  #movingTree(chunk, index, id, heading) {
    const start = index * INSTANCE_FLOATS
    const [x, y, z, scale, turn, species] = chunk.instances.subarray(start, start + 6)
    const { moving, brick } = this.species[species]
    const bounds = brick.size.map((n, i) => Math.max(-brick.min[i], brick.min[i] + n * BLOCK * brick.voxel) * scale)
    return {
      id, chunk, moving, scale, position: [x, y, z], height: bounds[1],
      radius: Math.hypot(...bounds), direction: [Math.sin(heading), Math.cos(heading)],
      part: wholeBrick({ x, y, z, scale, heading: turn }, brick),
    }
  }

  #releaseTree() {
    const { position, radius, pose } = this.tree
    this.invalidate(position, radius, pose.fall > 0)
    this.tree = null
  }

  // `ground` lists up to eight soils, `water` says how all water looks. Where it is and how high it
  // stands comes with the chunks.
  constructor(device, { ground, water }) {
    this.device = device
    this.water = water
    const { STORAGE, UNIFORM, COPY_DST } = GPUBufferUsage
    const buffer = (bytes, usage = STORAGE) => device.createBuffer({ size: bytes, usage: usage | COPY_DST })
    this.info = buffer(INFO_FLOATS * 4, UNIFORM)
    this.instances = buffer(SLOTS * MAX_INSTANCES * INSTANCE_FLOATS * 4)
    this.speciesTable = buffer(MAX_SPECIES * SPECIES_FLOATS * 4)
    this.cells = buffer(this.#cells.byteLength)
    this.brickParts = buffer(SLOTS * MAX_PARTS * PART_WORDS * 4)
    this.bricks = new BrickStore(device)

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
    this.groundAlbedo = uploadImage(
      device,
      image,
      'rgba8unorm-srgb',
      ground.map(({ albedo, albedoMips }) => ({ data: albedo, mips: albedoMips })),
    )
    this.groundNormal = uploadImage(
      device,
      image,
      'rgba8unorm',
      ground.map(({ normal, normalMips }) => ({ data: normal, mips: normalMips })),
    )
  }

  // --- Species ------------------------------------------------------------

  // Returns what chunk.js has to know about a species in order to plant it. `closeCard` is a finer
  // picture of it for when the camera is near.
  addSpecies(name, { card, closeCard, brick, followsGround, moving }) {
    const index = this.species.push({ name, card, closeCard, followsGround, solid: !!brick, moving }) - 1
    this.#describe(index)
    if (!brick) return { index }
    const { min, voxel, size, filled } = brick
    const stored = { min, voxel, size, directory: this.bricks.add(brick) }
    this.species[index].brick = stored
    return { index, brick: { ...stored, filled } }
  }

  // The card that a species shows at the present zoom.
  cardOf(index) {
    const { card, closeCard } = this.species[index]
    return (this.#isClose && closeCard) || card
  }

  useCardsFor(pixelsPerMetre) {
    const isClose = pixelsPerMetre > CLOSE * TEXELS_PER_METRE
    if (isClose === this.#isClose) return
    this.#isClose = isClose
    this.species.forEach(({ closeCard }, index) => closeCard && this.#describe(index))
  }

  #describe(index) {
    const { rect, depthRadius, texelsPerMetre } = this.cardOf(index)
    const { followsGround } = this.species[index]
    const row = new Float32Array([...rect, depthRadius, texelsPerMetre, followsGround ? 1 : 0, 0])
    this.device.queue.writeBuffer(this.speciesTable, index * row.byteLength, row)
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
      this.#heights.set(
        heights.subarray(line * TEXELS * 2, (line + 1) * TEXELS * 2),
        ((row + line) * SIDE_TEXELS + column) * 2,
      )
    const texels = this.fullHeights ? heights : new Float16Array(heights)
    queue.writeTexture(
      { texture: this.heights, origin: [column, row] },
      texels,
      { bytesPerRow: TEXELS * 2 * texels.BYTES_PER_ELEMENT },
      size,
    )
    queue.writeTexture(
      { texture: this.soil, origin: [column, row] },
      soil,
      { bytesPerRow: TEXELS * 4, rowsPerImage: TEXELS },
      [...size, 2],
    )
    queue.writeBuffer(this.instances, slot * MAX_INSTANCES * INSTANCE_FLOATS * 4, instances)
    queue.writeBuffer(this.brickParts, slot * MAX_PARTS * PART_WORDS * 4, parts)
    this.#storeCells(chunk, slot)
    if (this.tree?.chunk.slot === slot) this.#releaseTree()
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

  // Whether the card of a tall plant near a spot lies over it, seen along `toEye`.
  isCovered([px, py, pz], { right, up, toEye }) {
    const [ci, cj] = [Math.floor(px / CHUNK), Math.floor(pz / CHUNK)]
    for (let j = cj - 1; j <= cj + 1; j++)
      for (let i = ci - 1; i <= ci + 1; i++) {
        if (!this.holds(i, j)) continue
        for (const { x, y, z, scale, rect } of this.chunks[slotOf(i, j)].tall) {
          if (along(toEye, px - x, py - y, pz - z) > 0) continue
          const across = along(right, px - x, py - y, pz - z) / scale
          const rise = along(up, px - x, py - y, pz - z) / scale
          const inset = 0.12 * (rect[2] - rect[0]) // the corners of a card are mostly empty
          const beside = across < rect[0] + inset || across > rect[2] - inset
          if (!beside && rise > rect[1] && rise < rect[3] - inset) return true
        }
      }
    return false
  }
}
