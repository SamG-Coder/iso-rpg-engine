// Keeps the voxel bricks of all species in one 3D texture, so a ray needs a single binding.
// The floor of the texture is a grid of squares. A brick takes as many squares as it is wide and
// stands at any height above them. Species come and go, so there are gaps between bricks.
import { BLOCK } from './voxelize.js'

const SQUARE = 84 // voxels. Two make the widest brick. Keep in step with rays.wgsl
const SIDE = 4 // squares

export class BrickAtlas {
  #taken = Array.from({ length: SIDE ** 2 }, () => []) // { start, end } of the bricks over a square

  constructor(device, depth) {
    this.device = device
    this.depth = depth
    this.texture = device.createTexture({
      size: [SQUARE * SIDE, SQUARE * SIDE, depth],
      dimension: '3d',
      format: 'rgba8uint',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
  }

  // Returns where the brick went: its square and its first block from the bottom. Returns null if
  // there is no room for it.
  add({ dims, texels }) {
    const [wide, deep] = [dims[0], dims[1]].map((voxels) => Math.ceil(voxels / SQUARE))
    let best = null
    for (let v = 0; v + deep <= SIDE; v += deep)
      for (let u = 0; u + wide <= SIDE; u += wide) {
        const squares = Array.from({ length: wide * deep }, (_, k) => (v + Math.floor(k / wide)) * SIDE + u + (k % wide))
        const start = this.#lowestGap(squares, dims[2])
        if (!best || start < best.start) best = { start, squares }
      }
    if (best.start + dims[2] > this.depth) return null
    const taken = { start: best.start, end: best.start + dims[2] }
    for (const square of best.squares) this.#taken[square].push(taken)
    const [square] = best.squares
    const origin = [(square % SIDE) * SQUARE, Math.floor(square / SIDE) * SQUARE, best.start]
    const layout = { bytesPerRow: dims[0] * 4, rowsPerImage: dims[1] }
    this.device.queue.writeTexture({ texture: this.texture, origin }, texels, layout, dims)
    return { square, block: best.start / BLOCK }
  }

  #lowestGap(squares, height) {
    const taken = squares.flatMap((square) => this.#taken[square]).sort((a, b) => a.start - b.start)
    let start = 0
    for (const brick of taken) {
      if (brick.start - start >= height) break
      start = Math.max(start, brick.end)
    }
    return start
  }

  remove({ square, block }) {
    const gone = this.#taken[square].find(({ start }) => start === block * BLOCK)
    this.#taken = this.#taken.map((bricks) => bricks.filter((brick) => brick !== gone))
  }
}
