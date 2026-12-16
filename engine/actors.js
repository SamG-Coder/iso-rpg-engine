// Characters as live impostors. Every frame each one is drawn into a small tile of its own, lit
// there, and laid over the finished world. The world never has to relight because someone moves.
import { VERTEX_BYTES, compose } from './model.js'
import { Cloth } from './cloth.js'
import { bindGroup, createBuffer } from './gpu.js'

export const MAX_ACTORS = 8
export const TILE_METRES = 3 // shown by a tile in each direction
const SUPERSAMPLE = 2
const TILE_PIXELS = 448 // screen pixels a tile can cover, unless asked for otherwise
const SUN_PIXELS = 1024
const MAX_JOINTS = 32 // keep these in step with actors.wgsl
const MIDDLE = 0.95 // metres above the feet
const ACTOR_FLOATS = 16 // ActorTile in actors.wgsl
const MATERIAL = { skin: 1, cloth: 2, leather: 3 } // two spare bits in the normal tile

const VERTEX_LAYOUT = {
  arrayStride: VERTEX_BYTES,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'snorm8x4' },
    { shaderLocation: 2, offset: 16, format: 'unorm16x4' },
    { shaderLocation: 3, offset: 24, format: 'float32x2' },
    { shaderLocation: 4, offset: 32, format: 'uint8x4' },
    { shaderLocation: 5, offset: 36, format: 'unorm8x4' },
  ],
}

// Something with a skeleton that stands in the world. Set its place and motion, then render.
export class Actor {
  position = [0, 0, 0]
  heading = 0 // radians, 0 faces south (positive z)
  motion = [{ clip: 'idle', phase: 0, weight: 1 }]
  parts = [] // from ActorLayer.createPart
  sizes = undefined // from Skeleton.sizesFor, or the usual ones
  constructor(skeleton) {
    this.skeleton = skeleton
  }
}

export class ActorLayer {
  actors = []

  // `seats` is how many characters can be shown at once, `pixels` how large their tiles may get.
  constructor(device, pipelines, { seats = MAX_ACTORS, pixels = TILE_PIXELS } = {}) {
    this.device = device
    this.seats = seats
    this.mostPixels = pixels
    this.joints = createBuffer(device, new Float32Array(MAX_ACTORS * MAX_JOINTS * 16), GPUBufferUsage.STORAGE)
    this.infoData = new Float32Array(4 + MAX_ACTORS * ACTOR_FLOATS)
    this.info = createBuffer(device, this.infoData, GPUBufferUsage.STORAGE)
    this.place = new Float32Array(16) // matrix and turn of the actor being posed
    this.turn = new Float32Array(4)
    const { TEXTURE_BINDING, RENDER_ATTACHMENT, STORAGE_BINDING } = GPUTextureUsage
    const layers = (size, format, usage) =>
      device.createTexture({ size: [size, size, seats], format, usage: usage | TEXTURE_BINDING })
    const fine = pixels * SUPERSAMPLE
    this.albedo = layers(fine, 'rgba8unorm', RENDER_ATTACHMENT) // square-root encoded, roughness in alpha
    this.normal = layers(fine, 'rgb10a2unorm', RENDER_ATTACHMENT)
    this.depth = layers(fine, 'depth32float', RENDER_ATTACHMENT)
    this.sunDepth = layers(SUN_PIXELS, 'depth32float', RENDER_ATTACHMENT)
    this.colour = layers(pixels, 'rgba16float', STORAGE_BINDING) // covered share in alpha
    this.height = layers(pixels, 'r32float', STORAGE_BINDING)
    this.pipelines = pipelines
    this.shown = []
  }

  // Uploads a mesh. `tint` multiplies its colours, `hair` draws single hairs on its cards.
  createPart({ vertices, indices }, { tint = [1, 1, 1], hair = false, drape, material, hood } = {}) {
    const { device } = this
    const part = {
      count: indices.length,
      drape,
      setTint: (colour) => device.queue.writeBuffer(part.look, 0, new Float32Array(colour)),
      destroy() {
        for (const buffer of [this.look, this.vertices, this.indices]) buffer?.destroy()
      },
    }
    try {
      const fit = drape ? [drape.pin, 1 / (drape.pin - drape.edge), drape.train ? 1 : 0] : [0, 0, 0]
      const hairMode = hair ? (hood ? 2 : 1) : 0
      const look = new Float32Array([...tint, hairMode, ...fit, MATERIAL[material] ?? 0])
      part.look = createBuffer(device, look, GPUBufferUsage.UNIFORM)
      part.vertices = createBuffer(device, new Uint8Array(vertices), GPUBufferUsage.VERTEX)
      part.indices = createBuffer(device, indices, GPUBufferUsage.INDEX)
      return part
    } catch (error) {
      part.destroy()
      throw error
    }
  }

  // Poses everyone and tells the GPU where their tiles lie.
  update(camera, time) {
    this.shown = this.actors.slice(0, this.seats)
    const { infoData: info, place } = this
    new Uint32Array(info.buffer, 0, 1)[0] = this.shown.length
    this.tilePixels = Math.min(this.mostPixels, 2 * Math.ceil((TILE_METRES * camera.pixelsPerMetre) / 2))
    info[1] = this.tilePixels
    this.shown.forEach((actor, i) => {
      const { position, heading, skeleton, motion, sizes } = actor
      const start = 4 + i * ACTOR_FLOATS
      info.fill(0, start, start + ACTOR_FLOATS)
      info.set(position, start)
      info[start + 1] += MIDDLE
      info[start + 3] = i
      this.turn[1] = Math.sin(heading / 2)
      this.turn[3] = Math.cos(heading / 2)
      compose(place, 0, position, 0, this.turn, 0)
      const pose = skeleton.pose(motion, place, sizes)
      if (actor.parts.some((part) => part.drape)) {
        actor.cloth ??= new Cloth()
        actor.cloth.update(actor, time, pose)
        actor.cloth.write(info, start + 4)
      } else {
        actor.cloth = null
      }
      this.device.queue.writeBuffer(this.joints, i * MAX_JOINTS * 64, pose)
    })
    this.device.queue.writeBuffer(this.info, 0, info)
  }

  // Draws each actor twice: as the camera sees it, and as the sun does for its shadow.
  draw(encoder, view, timestampWrites) {
    const { device, pipelines } = this
    this.shown.forEach((actor, layer) => {
      const face = (texture) => texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 })
      const depth = (texture) => ({
        view: face(texture),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      })
      const colour = (texture) => ({ view: face(texture), loadOp: 'clear', storeOp: 'store' })
      const passes = [
        [
          pipelines.view,
          { colorAttachments: [colour(this.albedo), colour(this.normal)], depthStencilAttachment: depth(this.depth) },
        ],
        [pipelines.sun, { colorAttachments: [], depthStencilAttachment: depth(this.sunDepth) }],
      ]
      for (const [pipeline, target] of passes) {
        const pass = encoder.beginRenderPass({
          ...target,
          timestampWrites: layer === 0 && pipeline === pipelines.view ? timestampWrites : undefined,
        })
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, bindGroup(device, pipeline, [view, this.info, this.joints]))
        if (pipeline === pipelines.view) {
          const side = this.tilePixels * SUPERSAMPLE
          pass.setViewport(0, 0, side, side, 0, 1)
        }
        for (const part of actor.parts) {
          part.groups ??= new Map()
          if (!part.groups.has(pipeline)) part.groups.set(pipeline, bindGroup(device, pipeline, [part.look], 1))
          pass.setBindGroup(1, part.groups.get(pipeline))
          pass.setVertexBuffer(0, part.vertices)
          pass.setIndexBuffer(part.indices, 'uint32')
          pass.drawIndexed(part.count, 1, 0, 0, layer)
        }
        pass.end()
      }
    })
  }

  // Lights everyone who was drawn. `rays` binds the world, `tiles` what lightBindings() lists.
  light(compute, rays, tiles) {
    compute.setPipeline(this.pipelines.light)
    compute.setBindGroup(0, rays)
    compute.setBindGroup(1, tiles)
    const across = Math.ceil(this.tilePixels / 8)
    compute.dispatchWorkgroups(across, across, this.shown.length)
  }

  lightBindings() {
    const tiles = [this.albedo, this.normal, this.depth, this.sunDepth, this.colour, this.height]
    return [this.info, ...tiles.map((texture) => texture.createView({ dimension: '2d-array' }))]
  }

  destroy() {
    const { joints, info, albedo, normal, depth, sunDepth, colour, height } = this
    for (const resource of [joints, info, albedo, normal, depth, sunDepth, colour, height]) resource.destroy()
  }
}

// `light` is the pipeline that lights the tiles, or a promise of it.
export async function createActorPipelines(device, code, light) {
  const module = device.createShaderModule({ code })
  const draw = (entryPoint, targets) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint, buffers: [VERTEX_LAYOUT] },
      fragment: { module, entryPoint: targets ? 'drawActor' : 'castShadow', targets: targets ?? [] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    })
  const seenByCamera = draw('seenByCamera', [{ format: 'rgba8unorm' }, { format: 'rgb10a2unorm' }])
  const [view, sun, lit] = await Promise.all([seenByCamera, draw('seenBySun'), light])
  return { view, sun, light: lit }
}
