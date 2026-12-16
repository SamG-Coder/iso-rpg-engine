// Sizes that the engine and its shaders have to agree on, written once.
import { DIRECTORY_STEP } from './bricks.js'
import { CELL, CELLS, CHUNK, TEXELS, WINDOW_CHUNKS } from './chunk.js'
import { BLOCK } from './voxelize.js'

export const CACHE_CELL = 1.5 // metres
export const CACHE_SIDE = 128 // cells, a power of two
export const CACHE_LAYERS = 24
export const CACHE_SLICES = 8 // frames needed to refresh the whole cache

// Put in front of every shader that knows the world.
export const SIZES = `
const CHUNK = ${CHUNK.toFixed(1)}; // metres
const WINDOW = ${(CHUNK * WINDOW_CHUNKS).toFixed(1)}; // metres
const WINDOW_CHUNKS = ${WINDOW_CHUNKS}u;
const CHUNK_TEXELS = ${TEXELS}u; // of the terrain, along one side
const CELL = ${CELL.toFixed(1)}; // metres
const WINDOW_CELLS = ${CELLS * WINDOW_CHUNKS}; // a power of two, so that wrapping is a single mask
const CACHE_CELL = ${CACHE_CELL.toFixed(1)};
const CACHE_SIDE = ${CACHE_SIDE};
const CACHE_LAYERS = ${CACHE_LAYERS};
const CACHE_SLICES = ${CACHE_SLICES}u;
const BLOCK = ${BLOCK};
const DIRECTORY_STEP = ${DIRECTORY_STEP}u;
`
