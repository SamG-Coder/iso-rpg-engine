// A character by itself on a canvas of its own: large, seen from the front and lit like in a
// painting. Uses the same passes as characters in the world, with a camera close to the ground.
import { ActorLayer, TILE_METRES } from './actors.js'
import { viewBasis } from './camera.js'
import { bindGroup } from './gpu.js'
import portraitCode from './shaders/portrait.wgsl?raw'
import tonemapCode from './shaders/tonemap.wgsl?raw'
import viewCode from './shaders/view.wgsl?raw'

const MOST_PIXELS = 1280 // across the tile of three metres
const METRES = 2.3 // shown from top to bottom
const CAMERA = viewBasis(0, 0.13) // radians above the ground
const STAGE = [0, 1000, 0] // far above the world, where nothing is in the way of the light
const MIDDLE = 1.02 // metres above the feet that the camera looks at

// A broad, soft key light from the upper left, the last of the day behind it, and a fire by the feet.
const LIGHT = {
  sun: { direction: [-0.52, 0.5, 0.69], radius: 0.3, colour: [8.4, 6.9, 5.2] },
  zenith: [0.32, 0.37, 0.5],
  horizon: [0.46, 0.35, 0.27],
  exposure: 1.05,
  fire: { offset: [1.05, 0.35, 0.9], radius: 0.16, colour: [1.5, 0.62, 0.2] },
}

export class Portrait {
  // `actor` is the one to show. Whatever it wears is shared, its place and motion are not.
  static async create(renderer, canvas, actor) {
    const { device, format } = renderer
    const module = device.createShaderModule({ code: viewCode + tonemapCode + portraitCode })
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format }] },
    })
    return new Portrait(renderer, canvas, actor, pipeline)
  }

  constructor(renderer, canvas, actor, pipeline) {
    const { device } = renderer
    Object.assign(this, { renderer, device, canvas })
    this.figure = Object.create(actor, {
      position: { value: STAGE },
      heading: { value: 0, writable: true },
      motion: { value: actor.motion, writable: true },
      cloth: { value: null, writable: true },
    })
    this.layer = new ActorLayer(device, renderer.actors.pipelines, { seats: 1, pixels: MOST_PIXELS })
    this.layer.actors.push(this.figure)
    this.viewData = new Float32Array(60)
    this.view = device.createBuffer({
      size: this.viewData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    this.context = canvas.getContext('webgpu')
    this.context.configure({ device, format: renderer.format, alphaMode: 'premultiplied' })
    this.pipeline = pipeline
    const figure = this.layer.colour.createView({ dimension: '2d-array' })
    this.group = bindGroup(device, this.pipeline, [this.view, figure])
    this.tiles = bindGroup(device, this.layer.pipelines.light, this.layer.lightBindings(), 1)
  }

  render(time = performance.now() / 1000) {
    const { device, canvas, layer } = this
    const most = Math.floor((MOST_PIXELS / TILE_METRES) * METRES)
    const height = Math.max(2, Math.min(most, Math.round(canvas.clientHeight * devicePixelRatio)))
    const width = Math.max(2, Math.round((height * canvas.clientWidth) / Math.max(1, canvas.clientHeight)))
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
    const pixelsPerMetre = height / METRES
    layer.update({ pixelsPerMetre }, time)
    this.#writeView(pixelsPerMetre, layer.tilePixels, width, height)

    const encoder = device.createCommandEncoder()
    layer.draw(encoder, this.view)
    const compute = encoder.beginComputePass()
    layer.light(compute, this.renderer.raysFor(layer.pipelines.light, false, true, this.view), this.tiles)
    compute.end()
    const view = this.context.getCurrentTexture().createView()
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] })
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.group)
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
  }

  // Laid out like `View` in view.wgsl. The image is the tile itself, with the figure in its middle.
  #writeView(pixelsPerMetre, side, width, height) {
    const { right, up, toEye } = CAMERA
    const { sun, zenith, horizon, exposure, fire } = LIGHT
    const focus = [STAGE[0], STAGE[1] + MIDDLE, STAGE[2]]
    this.viewData.set([
      ...[...right, pixelsPerMetre, ...up, pixelsPerMetre, ...toEye, 0],
      ...[...focus, 0],
      ...[(side - width) / 2, (side - height) / 2, 0, 0],
      ...[side, side, 0, 0],
      ...[...sun.direction, sun.radius, ...sun.colour, 1],
      ...[...zenith, 0, ...horizon, exposure],
      ...[...fire.offset.map((metres, i) => STAGE[i] + metres), fire.radius, ...fire.colour, 0],
    ])
    this.device.queue.writeBuffer(this.view, 0, this.viewData)
  }

  destroy() {
    this.layer.destroy()
    this.view.destroy()
    this.context.unconfigure()
  }
}
