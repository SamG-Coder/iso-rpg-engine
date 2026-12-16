// The small waves that wind makes on all water. They are added up once per frame on two square tiles
// that repeat, instead of for every pixel, so there can be many of them. See waves.wgsl.
import { bindGroup, computePipeline, createBuffer } from './gpu.js'
import { WAVES, WAVE_TEXELS, WAVE_TILES, WAVE_SIZES } from './sizes.js'
import wavesCode from './shaders/waves.wgsl?raw'

const LENGTHS = [
  [0.55, 6.5],
  [0.1, 0.6],
] // metres from crest to crest
const SHARE = [0.45, 0.55] // of the steepness that each tile carries
const SPREAD = 1.25 // radians to either side of the wind
const CLOUD_LAYER = 2
const MIPS = Math.log2(WAVE_TEXELS) + 1

export class Waves {
  static async create(device) {
    const [add, shrink, clouds] = await Promise.all(
      ['addWaves', 'shrink', 'drawClouds'].map((entry) =>
        computePipeline(device, WAVE_SIZES + wavesCode, undefined, entry),
      ),
    )
    return new Waves(device, { add, shrink, clouds })
  }

  constructor(device, pipelines) {
    Object.assign(this, { device, pipelines })
    const { TEXTURE_BINDING, STORAGE_BINDING } = GPUTextureUsage
    this.texture = device.createTexture({
      size: [WAVE_TEXELS, WAVE_TEXELS, 3],
      mipLevelCount: MIPS,
      format: 'rgba16float',
      usage: TEXTURE_BINDING | STORAGE_BINDING,
    })
    this.time = createBuffer(device, new Float32Array(4), GPUBufferUsage.UNIFORM)
    const waves = createBuffer(device, spectrum(), GPUBufferUsage.STORAGE)
    const level = (mip, layers) =>
      this.texture.createView({ dimension: '2d-array', baseMipLevel: mip, mipLevelCount: 1, ...layers })
    this.addGroup = bindGroup(device, pipelines.add, [this.time, waves, level(0)])
    this.shrinkGroups = Array.from({ length: MIPS - 1 }, (_, mip) =>
      bindGroup(device, pipelines.shrink, [null, null, level(mip + 1), level(mip)]),
    )
    this.#drawClouds(level(0))
  }

  // The clouds only drift, so they are drawn once.
  #drawClouds(target) {
    const encoder = this.device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.pipelines.clouds)
    pass.setBindGroup(0, bindGroup(this.device, this.pipelines.clouds, [null, null, target]))
    pass.dispatchWorkgroups(WAVE_TEXELS / 8, WAVE_TEXELS / 8)
    this.#shrink(pass, 3)
    pass.end()
    this.device.queue.submit([encoder.finish()])
  }

  #shrink(pass, layers) {
    pass.setPipeline(this.pipelines.shrink)
    this.shrinkGroups.forEach((group, i) => {
      const side = Math.max(1, WAVE_TEXELS >> (i + 1))
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(Math.ceil(side / 8), Math.ceil(side / 8), layers)
    })
  }

  update(encoder, time) {
    this.device.queue.writeBuffer(this.time, 0, new Float32Array([time]))
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.pipelines.add)
    pass.setBindGroup(0, this.addGroup)
    pass.dispatchWorkgroups(WAVE_TEXELS / 8, WAVE_TEXELS / 8, CLOUD_LAYER)
    this.#shrink(pass, CLOUD_LAYER)
    pass.end()
  }
}

// Waves of every length carry about the same steepness. Directions and phases are drawn by lot, so no
// pattern can form, and every wave fits its tile a whole number of times. Each one takes four numbers:
// how often it fits the tile along both sides, its steepness, and how fast it runs. The steepness of
// all waves together is one.
function spectrum() {
  const random = randomiser(20261217)
  const data = new Float32Array(WAVE_TILES.length * WAVES * 4)
  WAVE_TILES.forEach((metres, tile) => {
    const [shortest, longest] = LENGTHS[tile]
    const rows = Array.from({ length: WAVES }, (_, i) => {
      const length = shortest * (longest / shortest) ** ((i + random()) / WAVES)
      const lean = random() + random() + random() - 1.5 // most run with the wind
      const turn = 0.64 + lean * SPREAD
      const [u, v] = [Math.cos(turn), Math.sin(turn)].map((way) => Math.round((way * metres) / length))
      const k = (2 * Math.PI * Math.hypot(u, v)) / metres
      return [u, v, k ? 0.4 + random() : 0, Math.sqrt(9.81 * k + 7.3e-5 * k ** 3)]
    })
    const total = Math.sqrt(rows.reduce((sum, [, , steepness]) => sum + steepness ** 2 / 2, 0))
    rows.forEach(([u, v, steepness, speed], i) =>
      data.set([u, v, (steepness / total) * Math.sqrt(SHARE[tile]), speed], (tile * WAVES + i) * 4),
    )
  })
  return data
}

function randomiser(seed) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
