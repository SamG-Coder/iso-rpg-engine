// Sizes that the engine and its shaders have to agree on, written once.
import { DIRECTORY_STEP } from './bricks.js'
import { CELL, CELLS, CHUNK, TEXELS, WINDOW_CHUNKS } from './chunk.js'
import { BLOCK } from './voxelize.js'

export const CACHE_CELL = 1.5 // metres
export const CACHE_SIDE = 128 // cells, a power of two
export const CACHE_LAYERS = 24
export const CACHE_SLICES = 8 // frames needed to refresh the whole cache
export const MAX_FIRES = 8

export const WAKE_CELL = 0.04 // metres, of the water and ground around the hero, see wake.js
export const WAKE_CELLS = 512 // per side, a power of two
export const WAKE_MARKS = 32 // things that can happen to them per frame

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
const WAKE_CELL = ${WAKE_CELL};
const WAKE_CELLS = ${WAKE_CELLS};
const WAKE_MARKS = ${WAKE_MARKS};
const BLOCK = ${BLOCK};
const DIRECTORY_STEP = ${DIRECTORY_STEP}u;
`

export const WAVE_TEXELS = 256 // per side of a tile of waves, see waves.js
export const WAVE_TILES = [21, 5.3] // metres. They share no common size, so the repeat does not show
export const WAVES = 56 // per tile

export const WAVE_SIZES = `
const WAVE_TEXELS = ${WAVE_TEXELS}u;
const WAVE_TILES = array(${WAVE_TILES.map((metres) => metres.toFixed(2)).join(', ')});
const WAVES = ${WAVES}u;
`
