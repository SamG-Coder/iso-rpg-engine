// Terrain, placed instances and the flat grid that rays walk through.
// An isometric world is wide and low, so a 2D grid does the job of a BVH.
import { createBrickAtlas } from './bricks.js'
import { HEADINGS } from './camera.js'
import { storageBuffer, uniformBuffer } from './gpu.js'
import { uploadImage } from './impostor.js'
import { BLOCK } from './voxelize.js'

const CELL_SIZE = 4 // metres
const TERRAIN_TEXELS = 512
const INSTANCE_FLOATS = 8
const SPECIES_FLOATS = 8
const PART_WORDS = 8
const DRY = { level: -1000, absorption: [0, 0, 0], tint: [0, 0, 0], reflectivity: 0, ripple: 0 }

const toHalf = (value) => Math.round(value * 1024) / 1024

// `water` fills everything below its `level`. Leave it out for a dry world.
export function createWorld(device, { size, height, blend, ground, water, species, instances }) {
  const names = Object.keys(species)
  const solid = names.filter((name) => species[name].brick)
  const atlas = createBrickAtlas(device, solid.map((name) => species[name].brick))

  // Instances are sorted by species so that each one is a single draw call.
  const placed = instances
    .map((item) => ({ scale: 1, heading: 0, tint: 0.5, y: height(item.x, item.z) - (item.sink ?? 0), ...item }))
    .sort((a, b) => names.indexOf(a.species) - names.indexOf(b.species))
  const grid = buildGrid(placed, species, new Map(solid.map((name, i) => [name, atlas.offsets[i]])), size, height)

  const { level, absorption, tint, reflectivity, ripple } = water ?? DRY
  const land = terrainTexture(device, size, height, blend)
  const info = [size / 2, CELL_SIZE, size / CELL_SIZE, grid.top]
  info.push(...absorption, level, ...tint, reflectivity, ripple, land.steepest, 0, 0)

  return {
    size,
    placed,
    water: water && { level, patchSize: CELL_SIZE, patches: wetPatches(size, height, level) },
    species: names.map((name) => species[name]),
    speciesOf: ({ species: name }) => names.indexOf(name),
    terrain: land.texture,
    groundAlbedo: uploadImage(device, imageOf(ground[0]), 'rgba8unorm-srgb', ground.map(({ albedo }) => ({ data: albedo }))),
    groundNormal: uploadImage(device, imageOf(ground[0]), 'rgba8unorm', ground.map(({ normal }) => ({ data: normal }))),
    bricks: atlas.texture,
    info: uniformBuffer(device, new Float32Array(info)),
    instances: storageBuffer(device, packInstances(placed, names)),
    speciesTable: storageBuffer(device, packSpecies(names, species)),
    cells: storageBuffer(device, grid.cells),
    brickParts: storageBuffer(device, grid.parts),
  }
}

const imageOf = ({ size }) => ({ width: size, height: size })

// Centres of the grid cells that hold water.
function wetPatches(size, height, level) {
  const patches = new Map()
  for (let z = 0.5 - size / 2; z < size / 2; z++)
    for (let x = 0.5 - size / 2; x < size / 2; x++) {
      if (height(x, z) >= level) continue
      const centre = [x, z].map((metres) => (Math.floor(metres / CELL_SIZE) + 0.5) * CELL_SIZE)
      patches.set(String(centre), centre)
    }
  return [...patches.values()]
}

// Height in metres, then three blend weights for the ground layers. Also finds the steepest slope.
function terrainTexture(device, size, height, blend) {
  const data = new Float32Array(TERRAIN_TEXELS ** 2 * 4)
  for (let j = 0, i = 0; j < TERRAIN_TEXELS; j++)
    for (let k = 0; k < TERRAIN_TEXELS; k++, i += 4) {
      const [x, z] = [k, j].map((index) => ((index + 0.5) / TERRAIN_TEXELS - 0.5) * size)
      data.set([toHalf(height(x, z)), ...blend(x, z)], i)
    }
  let steepest = 0
  for (let i = 0; i < data.length - TERRAIN_TEXELS * 4; i += 4)
    if ((i / 4 + 1) % TERRAIN_TEXELS)
      steepest = Math.max(steepest, Math.abs(data[i + 4] - data[i]), Math.abs(data[i + TERRAIN_TEXELS * 4] - data[i]))
  steepest *= (Math.SQRT2 * TERRAIN_TEXELS) / size // both directions at once

  const texture = device.createTexture({
    size: [TERRAIN_TEXELS, TERRAIN_TEXELS],
    format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  device.queue.writeTexture({ texture }, new Float16Array(data), { bytesPerRow: TERRAIN_TEXELS * 8 }, [
    TERRAIN_TEXELS,
    TERRAIN_TEXELS,
  ])
  return { texture, steepest }
}

function packInstances(placed, names) {
  const data = new Float32Array(Math.max(1, placed.length) * INSTANCE_FLOATS)
  placed.forEach(({ x, y, z, scale, heading, species, tint }, i) =>
    data.set([x, y, z, scale, heading, names.indexOf(species), tint, 0], i * INSTANCE_FLOATS),
  )
  return data
}

function packSpecies(names, species) {
  const data = new Float32Array(names.length * SPECIES_FLOATS)
  names.forEach((name, i) => {
    const { card, followsGround } = species[name]
    const { rect, depthRadius, texelsPerMetre, mipLevelCount } = card
    data.set([...rect, depthRadius, texelsPerMetre, mipLevelCount, followsGround ? 1 : 0], i * SPECIES_FLOATS)
  })
  return data
}

// Each cell lists the plants above it, the height below which a ray has to look closer, and
// the tight bounds of every plant within the cell. Rays then skip what they cannot touch.
function buildGrid(placed, species, offsets, size, height) {
  const cellsPerSide = size / CELL_SIZE
  const lists = Array.from({ length: cellsPerSide ** 2 }, () => [])
  const toCell = (metres) => Math.min(cellsPerSide - 1, Math.max(0, Math.floor((metres + size / 2) / CELL_SIZE)))

  for (const item of placed) {
    if (!offsets.has(item.species)) continue
    const { brick } = species[item.species]
    const turn = brickTurn(item, brick)
    const parts = new Map()
    for (const block of brick.blocks) {
      const [x, z] = turn.toWorld(block[0] + 0.5, block[2] + 0.5)
      for (let cz = toCell(z - turn.reach); cz <= toCell(z + turn.reach); cz++)
        for (let cx = toCell(x - turn.reach); cx <= toCell(x + turn.reach); cx++) {
          const cell = cz * cellsPerSide + cx
          if (!parts.has(cell)) parts.set(cell, { ...turn, offset: offsets.get(item.species), low: [...block], high: [...block] })
          const { low, high } = parts.get(cell)
          for (let axis = 0; axis < 3; axis++) {
            low[axis] = Math.min(low[axis], block[axis])
            high[axis] = Math.max(high[axis], block[axis])
          }
        }
    }
    for (const [cell, part] of parts) lists[cell].push(part)
  }

  const roofOf = ({ corner, voxelMetres, high }) => corner[1] + (high[1] + 1) * BLOCK * voxelMetres
  const cells = new Float32Array(lists.length * 4)
  let start = 0
  let top = 0
  lists.forEach((list, i) => {
    const [x, z] = [i % cellsPerSide, Math.floor(i / cellsPerSide)].map((cell) => cell * CELL_SIZE - size / 2)
    let ground = -Infinity
    for (let dz = 0; dz <= CELL_SIZE; dz++)
      for (let dx = 0; dx <= CELL_SIZE; dx++) ground = Math.max(ground, height(x + dx, z + dz) + 0.1)
    // The tallest plants block the most light, so they are tested first.
    list.sort((a, b) => roofOf(b) - roofOf(a))
    const roof = Math.max(ground, ...list.map(roofOf))
    top = Math.max(top, roof)
    cells.set([start, list.length, roof, ground], i * 4)
    start += list.length
  })
  return { cells, parts: packParts(lists.flat()), top }
}

// How a plant's brick sits in the world: its corner, its turn and half the width of a turned block.
function brickTurn({ x, y, z, scale, heading }, { min, voxel }) {
  const angle = (heading / HEADINGS) * 2 * Math.PI
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)]
  const voxelMetres = voxel * scale
  const corner = [
    x + scale * (cos * min[0] + sin * min[2]),
    y + scale * min[1],
    z + scale * (cos * min[2] - sin * min[0]),
  ]
  const span = BLOCK * voxelMetres
  return {
    corner,
    voxelMetres,
    sine: sin / voxelMetres,
    cosine: cos / voxelMetres,
    reach: (span / 2) * (Math.abs(sin) + Math.abs(cos)),
    toWorld: (bx, bz) => [corner[0] + span * (cos * bx + sin * bz), corner[2] + span * (cos * bz - sin * bx)],
  }
}

function packParts(parts) {
  const floats = new Float32Array(Math.max(1, parts.length) * PART_WORDS)
  const words = new Uint32Array(floats.buffer)
  const pack = ([x, y, z], extra) => x | (y << 8) | (z << 16) | (extra << 24)
  parts.forEach(({ corner, cosine, sine, voxelMetres, low, high, offset }, i) => {
    floats.set([...corner, cosine, sine, voxelMetres], i * PART_WORDS)
    words[i * PART_WORDS + 6] = pack(low, offset / BLOCK)
    words[i * PART_WORDS + 7] = pack(high.map((block) => block + 1), 0)
  })
  return floats
}
