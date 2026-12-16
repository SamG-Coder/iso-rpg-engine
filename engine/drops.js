// Drops of water in the air. Each one is a throw that the graphics card follows by itself, so they only
// cost something when a new one sets out. See drops.wgsl.
import { bindGroup } from './gpu.js'
import dropsCode from './shaders/drops.wgsl?raw'
import viewCode from './shaders/view.wgsl?raw'

const MOST = 384
const FLOATS = 8
const GRAVITY = 9.81

export class Drops {
  // `margin` is how many pixels wider the traced image is on each side than the one that is drawn to.
  static async create(device, format, margin) {
    const module = device.createShaderModule({ code: viewCode + dropsCode })
    const blend = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, constants: { MARGIN: margin } },
      fragment: { module, targets: [{ format, blend: { color: blend, alpha: blend } }], constants: { MARGIN: margin } },
      primitive: { topology: 'triangle-strip' },
    })
    return new Drops(device, pipeline)
  }

  #next = 0
  #falling = [] // those that will land, with the time when they do

  constructor(device, pipeline) {
    Object.assign(this, { device, pipeline })
    const { STORAGE, COPY_DST } = GPUBufferUsage
    this.buffer = device.createBuffer({ size: MOST * FLOATS * 4, usage: STORAGE | COPY_DST })
  }

  bind(view, depth) {
    this.group = bindGroup(this.device, this.pipeline, [view, this.buffer, depth])
  }

  // Lets a drop go at a place with a speed, both [x, y, z]. It lands at the height `floor`.
  throw(place, speed, floor, time, size = 0.006) {
    const fall = Math.max(0, place[1] - floor)
    const seconds = (speed[1] + Math.sqrt(speed[1] ** 2 + 2 * GRAVITY * fall)) / GRAVITY
    const data = new Float32Array([...place, time, ...speed, size])
    this.device.queue.writeBuffer(this.buffer, this.#next * FLOATS * 4, data)
    this.#next = (this.#next + 1) % MOST
    const landing = [place[0] + speed[0] * seconds, place[2] + speed[2] * seconds]
    this.#falling.push({ place: landing, size, until: time + seconds, speed: GRAVITY * seconds - speed[1] })
  }

  // Those that have landed since the last call.
  landed(time) {
    if (!this.#falling.some(({ until }) => until <= time)) return []
    const down = this.#falling.filter(({ until }) => until <= time)
    this.#falling = this.#falling.filter(({ until }) => until > time)
    return down
  }

  get isEmpty() {
    return !this.#falling.length
  }

  draw(pass) {
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.group)
    pass.draw(4, MOST)
  }
}
