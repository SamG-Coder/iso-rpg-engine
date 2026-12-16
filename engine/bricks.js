// Keeps the voxel bricks of all species: a 3D texture with the filled blocks of all of them, and a
// buffer with their directories, see voxelize.js. Species are only ever added. All those of a large
// map fit into a hundred megabytes or so.
import { GrowingBuffer } from './gpu.js'
import { BLOCK, PLANK } from './voxelize.js'

const FILLED = 2 ** 31
const SIDE = PLANK * BLOCK // voxels. The texture is one plank wide and as many planks high
const PLANK_WORDS = SIDE * BLOCK ** 2
const DIRECTORY_STEP = 8 // entries. Directories start at multiples of it, see rays.wgsl

export class BrickStore {
  #planks = 0

  constructor(device) {
    this.device = device
    this.voxels = this.#createTexture(8)
    this.directories = new GrowingBuffer(device, 2 ** 19)
  }

  #createTexture(layers) {
    const { TEXTURE_BINDING, COPY_SRC, COPY_DST } = GPUTextureUsage
    return this.device.createTexture({
      size: [SIDE, SIDE, layers * BLOCK],
      dimension: '3d',
      format: 'r32uint',
      usage: TEXTURE_BINDING | COPY_SRC | COPY_DST,
    })
  }

  get bytes() {
    return (this.#planks * PLANK_WORDS + this.directories.words) * 4
  }

  // Returns where the directory starts, in steps. Afterwards `voxels` may be another texture.
  add({ voxels, directory }) {
    const first = this.#planks
    this.#planks += voxels.length / PLANK_WORDS
    this.#makeRoom()
    for (let plank = first; plank < this.#planks; plank++)
      this.device.queue.writeTexture(
        { texture: this.voxels, origin: [0, (plank % PLANK) * BLOCK, Math.floor(plank / PLANK) * BLOCK] },
        voxels,
        { offset: (plank - first) * PLANK_WORDS * 4, bytesPerRow: SIDE * 4, rowsPerImage: BLOCK },
        [SIDE, BLOCK, BLOCK],
      )
    const entries = new Uint32Array(Math.ceil(directory.length / DIRECTORY_STEP) * DIRECTORY_STEP)
    entries.set(directory.map((entry) => (entry >= FILLED ? entry + first * PLANK : entry)))
    return this.directories.append(entries) / DIRECTORY_STEP
  }

  #makeRoom() {
    const old = this.voxels
    const layers = Math.ceil(this.#planks / PLANK)
    if (layers * BLOCK <= old.depthOrArrayLayers) return
    this.voxels = this.#createTexture(Math.max(layers, (old.depthOrArrayLayers / BLOCK) * 2))
    const encoder = this.device.createCommandEncoder()
    encoder.copyTextureToTexture({ texture: old }, { texture: this.voxels }, [SIDE, SIDE, old.depthOrArrayLayers])
    this.device.queue.submit([encoder.finish()])
    old.destroy()
  }
}
