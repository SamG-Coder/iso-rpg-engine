// Packs one square of the world into the tables that rays walk through. An isometric world is wide
// and low, so a flat 2D grid does the job of a BVH. Runs in a worker and knows nothing of the GPU.
import { HEADINGS } from './camera.js'
import { BLOCK } from './voxelize.js'

// The shaders get these through sizes.js.
export const CHUNK = 32 // metres
export const WINDOW_CHUNKS = 8 // per side of what is in memory
export const CELL = 4 // metres
export const CELLS = CHUNK / CELL // per side of a chunk
export const TEXELS = 96 // of the terrain, per side of a chunk

export const INSTANCE_FLOATS = 8
export const PART_WORDS = 8
export const MAX_INSTANCES = 4096 // per chunk
export const MAX_PARTS = 6144 // per chunk

// `corner` is the low corner in metres and `heightAt` the ground within the chunk.
// `heights` and `soil` hold the texels of the terrain: height of the ground and of the water, and the
// shares of eight soils.
// `plants` stand in this chunk, `around` in its neighbours, from where their crowns may reach over.
// Both list { species, x, y, z, scale, heading, tint }, where `species` is a record of its brick and
// its place on the GPU.
export function packChunk({ corner, heightAt, heights, soil, plants, around }) {
  const { instances, draws } = packInstances(plants)
  const grid = buildGrid(corner, heightAt, [...plants, ...around])
  let lowest = Infinity
  let wet = false
  for (let i = 0; i < heights.length; i += 2) {
    lowest = Math.min(lowest, heights[i])
    wet ||= heights[i] < heights[i + 1]
  }
  return { heights, soil, instances, draws, ...grid, lowest, wet, steepest: steepestSlope(heights) }
}

// Sorted by species, so that each one is a single run.
function packInstances(plants) {
  const sorted = [...plants].sort((a, b) => a.species.index - b.species.index).slice(0, MAX_INSTANCES)
  if (sorted.length < plants.length) console.warn(`${plants.length - sorted.length} plants do not fit into a chunk`)
  const instances = new Float32Array(sorted.length * INSTANCE_FLOATS)
  const draws = []
  sorted.forEach(({ species, x, y, z, scale, heading, tint }, i) => {
    instances.set([x, y, z, scale, heading, species.index, tint, 0], i * INSTANCE_FLOATS)
    if (draws.at(-1)?.species !== species.index) draws.push({ species: species.index, first: i, count: 0 })
    draws.at(-1).count++
  })
  return { instances, draws }
}

// Rise per metre, in both directions at once.
function steepestSlope(heights) {
  let most = 0
  for (let j = 0, i = 0; j < TEXELS; j++)
    for (let k = 0; k < TEXELS; k++, i++) {
      if (k) most = Math.max(most, Math.abs(heights[i * 2] - heights[i * 2 - 2]))
      if (j) most = Math.max(most, Math.abs(heights[i * 2] - heights[(i - TEXELS) * 2]))
    }
  return (most * Math.SQRT2 * TEXELS) / CHUNK
}

// Each cell lists the plants above it, the height below which a ray has to look closer, and
// the tight bounds of every plant within the cell. Rays then skip what they cannot touch.
function buildGrid([x0, z0], heightAt, plants) {
  const lists = Array.from({ length: CELLS ** 2 }, () => [])
  for (const item of plants) {
    const { brick } = item.species
    if (!brick) continue
    const turn = brickTurn(item, brick)
    const parts = new Map()
    for (let b = 0; b < brick.filled.length; b += 3) {
      const block = brick.filled.subarray(b, b + 3)
      const [x, z] = turn.toWorld(block[0] + 0.5, block[2] + 0.5)
      const range = (metres) => [
        Math.max(0, Math.floor((metres - turn.reach) / CELL)),
        Math.min(CELLS - 1, Math.floor((metres + turn.reach) / CELL)),
      ]
      const [[left, right], [back, front]] = [range(x - x0), range(z - z0)]
      for (let j = back; j <= front; j++)
        for (let i = left; i <= right; i++) {
          const cell = j * CELLS + i
          if (!parts.has(cell)) parts.set(cell, { ...turn, brick, low: [...block], high: [...block] })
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
  let top = -Infinity
  lists.forEach((list, i) => {
    const [x, z] = [x0 + (i % CELLS) * CELL, z0 + Math.floor(i / CELLS) * CELL]
    let ground = -Infinity
    for (let dz = 0; dz <= CELL; dz++)
      for (let dx = 0; dx <= CELL; dx++) ground = Math.max(ground, heightAt(x + dx, z + dz) + 0.1)
    // The tallest plants block the most light, so they are tested first.
    list.sort((a, b) => roofOf(b) - roofOf(a))
    list.length = Math.min(list.length, MAX_PARTS - start)
    const roof = Math.max(ground, ...list.map(roofOf))
    top = Math.max(top, roof)
    cells.set([start, list.length, roof, ground], i * 4)
    start += list.length
  })
  if (start === MAX_PARTS) console.warn('The ray grid of a chunk is full')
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

// A moving tree can cross any number of cells. Trace its entire brick
// separately until the worker replaces the standing one.
export function wholeBrick(item, brick) {
  const high = brick.size.map((size) => size - 1)
  return packParts([{ ...brickTurn(item, brick), brick, low: [0, 0, 0], high }])
}

function packParts(parts) {
  const floats = new Float32Array(parts.length * PART_WORDS)
  const words = new Uint32Array(floats.buffer)
  const pack = ([x, y, z], extra) => x | (y << 5) | (z << 10) | (extra << 15)
  parts.forEach(({ corner, cosine, sine, voxelMetres, low, high, brick }, i) => {
    floats.set([...corner, cosine, sine, voxelMetres], i * PART_WORDS)
    words[i * PART_WORDS + 6] = pack(low, brick.directory)
    words[i * PART_WORDS + 7] = pack(
      high.map((block) => block + 1),
      brick.size[0] | (brick.size[1] << 5),
    )
  })
  return floats
}
