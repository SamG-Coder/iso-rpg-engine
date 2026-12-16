// Keeps the voxel bricks of all species in one 3D texture, so a ray needs a single binding.
// Bricks stand on top of each other in four columns. Species come and go, so columns have gaps.
import { BLOCK } from './voxelize.js'

const COLUMN = 168 // voxels, the widest brick. Keep in step with rays.wgsl
const COLUMNS = 4

export class BrickAtlas {
  #taken = Array.from({ length: COLUMNS }, () => []) // { start, end } of every brick, in order

  constructor(device, depth) {
    this.device = device
    this.depth = depth
    this.texture = device.createTexture({
      size: [COLUMN * 2, COLUMN * 2, depth],
      dimension: '3d',
      format: 'rgba8uint',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
  }

  // Returns where the brick went: its column and its first block from the bottom.
  add({ dims, texels }) {
    for (let column = 0; column < COLUMNS; column++) {
      const taken = this.#taken[column]
      let start = 0
      let slot = 0
      while (slot < taken.length && taken[slot].start - start < dims[2]) start = taken[slot++].end
      if (start + dims[2] > this.depth) continue
      taken.splice(slot, 0, { start, end: start + dims[2] })
      const origin = [(column & 1) * COLUMN, (column >> 1) * COLUMN, start]
      this.device.queue.writeTexture({ texture: this.texture, origin }, texels, { bytesPerRow: dims[0] * 4, rowsPerImage: dims[1] }, dims)
      return { column, block: start / BLOCK }
    }
    throw Error('No room for another voxel brick')
  }

  remove({ column, block }) {
    this.#taken[column] = this.#taken[column].filter(({ start }) => start !== block * BLOCK)
  }
}
