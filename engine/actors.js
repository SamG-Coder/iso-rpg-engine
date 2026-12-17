// Characters as live impostors. Every frame each one is drawn into a small tile of its own, lit
// there, and laid over the finished world. The world never has to relight because someone moves.
import { VERTEX_BYTES, compose } from './model.js'
import { Cloth } from './cloth.js'
import { bindGroup, createBuffer } from './gpu.js'

export const MAX_ACTORS = 8
export const TILE_METRES = 3 // shown by a tile in each direction
const SUPERSAMPLE = 2
// How many screen pixels a tile can cover. The closer the camera, the larger the tiles and the fewer
// characters fit on screen, so all sizes share about the same memory.
const TILE_PIXELS = [448, 896, 1264]
const ALL_PIXELS = MAX_ACTORS * TILE_PIXELS[0] ** 2
const SUN_PIXELS = 1024
const MAX_JOINTS = 32 // keep these in step with actors.wgsl
// Leave room for raised attachments without increasing the tile budget.
// Match centreHeight in actors.wgsl, including the ground item case.
const MIDDLE = 1.12
const LOWER = MIDDLE - 0.45
const ACTOR_FLOATS = 32 // ActorTile in actors.wgsl, rounded to vec4 alignment
const MATERIAL = { skin: 1, cloth: 2, leather: 3, wood: 4 } // wood shares the ordinary lighting model

export const VERTEX_LAYOUT = {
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
  groundSlope = null // [dy/dx, dy/dz] for poses in contact with the ground
  afloat = 0 // share of the transition from a supported stance to swimming
  bedOffset = 0 // bed height relative to the floating origin
  bankSlope = null // bed gradient under a wading or launching actor
  rig = null // optional pose adjustment for attachments
  attachments = []
  constructor(skeleton) {
    this.skeleton = skeleton
  }
}

export class ActorLayer {
  actors = []
  ground = new Set() // rigid parts left in world space
  version = 0 // goes up when the tiles are replaced by others

  // The renderer can shrink the tiles down to the smallest size on drop.
  get groundFull() {
    return this.actors.length + this.ground.size >= MAX_ACTORS
  }

  constructor(device, pipelines, compact = false) {
    this.device = device
    // Reserve the hero and one companion on phones. Grow for other actors
    // and drops, keeping the layers for reuse until the tile size changes.
    this.initialSeats = compact ? 2 : MAX_ACTORS
    this.joints = createBuffer(device, new Float32Array(MAX_ACTORS * MAX_JOINTS * 16), GPUBufferUsage.STORAGE)
    this.infoData = new Float32Array(4 + MAX_ACTORS * ACTOR_FLOATS)
    this.info = createBuffer(device, this.infoData, GPUBufferUsage.STORAGE)
    this.place = new Float32Array(16) // matrix and turn of the actor being posed
    this.turn = new Float32Array(4)
    this.pipelines = pipelines
    this.shown = []
    this.#makeTiles(TILE_PIXELS[0])
  }

  #makeTiles(pixels, count = 0) {
    for (const texture of Object.values(this.tiles ?? {})) texture.destroy()
    this.mostPixels = pixels
    const capacity = Math.max(1, Math.floor(ALL_PIXELS / pixels ** 2))
    this.seats = Math.min(capacity, Math.max(this.initialSeats, count))
    const { TEXTURE_BINDING, RENDER_ATTACHMENT, STORAGE_BINDING } = GPUTextureUsage
    const layers = (size, format, usage) =>
      this.device.createTexture({ size: [size, size, this.seats], format, usage: usage | TEXTURE_BINDING })
    const fine = pixels * SUPERSAMPLE
    this.tiles = {
      albedo: layers(fine, 'rgba8unorm', RENDER_ATTACHMENT), // square-root encoded, roughness in alpha
      normal: layers(fine, 'rgb10a2unorm', RENDER_ATTACHMENT),
      depth: layers(fine, 'depth32float', RENDER_ATTACHMENT),
      sunDepth: layers(SUN_PIXELS, 'depth32float', RENDER_ATTACHMENT),
      colour: layers(pixels, 'rgba16float', STORAGE_BINDING), // covered share in alpha
      height: layers(pixels, 'r32float', STORAGE_BINDING),
    }
    this.version++
  }

  // Uploads a mesh. `tint` multiplies its colours, `hair` draws single hairs on its cards.
  createPart({ vertices, indices }, { tint = [1, 1, 1], hair = false, drape, material, hood, mount } = {}) {
    const { device } = this
    const part = {
      count: indices.length,
      mount,
      drape,
      setTint: (colour) => device.queue.writeBuffer(part.look, 0, new Float32Array(colour)),
      destroy() {
        for (const buffer of [this.look, this.vertices, this.indices]) buffer?.destroy()
      },
    }
    try {
      const fit = drape ? [drape.pin, 1 / (drape.pin - drape.edge), drape.train ? 1 : 0] : [0, 0, 0]
      const hairMode = hair ? (hood ? 2 : 1) : 0
      const look = new Float32Array(24)
      look.set([...tint, hairMode, ...fit, MATERIAL[material] ?? 0])
      part.look = createBuffer(device, look, GPUBufferUsage.UNIFORM)
      part.vertices = createBuffer(device, new Uint8Array(vertices), GPUBufferUsage.VERTEX)
      part.indices = createBuffer(device, indices, GPUBufferUsage.INDEX)
      return part
    } catch (error) {
      part.destroy()
      throw error
    }
  }

  // Poses everyone and tells the GPU where their tiles lie. `wading` finds out about water.
  update(camera, time, wading) {
    const wanted = 2 * Math.ceil((TILE_METRES * camera.pixelsPerMetre) / 2)
    // Leave room for dropped items when zoomed in. Each uses a world-space
    // tile so walking away never moves or clips it against the hero's tile.
    const active = this.actors.filter((actor) => !actor.hidden)
    const count = Math.min(MAX_ACTORS, active.length + this.ground.size)
    const budget = Math.sqrt(ALL_PIXELS / Math.max(1, count))
    const sizes = TILE_PIXELS.filter((size) => size <= budget)
    const pixels = sizes.find((size) => size >= wanted) ?? sizes.at(-1) ?? TILE_PIXELS[0]
    if (pixels !== this.mostPixels) this.#makeTiles(pixels, count)
    else if (count > this.seats) this.#makeTiles(pixels, Math.max(count, this.seats * 2))
    this.tilePixels = Math.min(pixels, wanted)
    this.shown = active.slice(0, this.seats)
    if (this.ground.size) {
      const [x, , z] = camera.target
      const distance = ({ position }) => Math.hypot(position[0] - x, position[2] - z)
      const nearest = [...this.ground].sort((a, b) => distance(a) - distance(b))
      this.shown.push(...nearest.slice(0, this.seats - this.shown.length))
    }
    const { infoData: info, place } = this
    new Uint32Array(info.buffer, 0, 1)[0] = this.shown.length
    info[1] = this.tilePixels
    this.shown.forEach((actor, i) => {
      const { position, heading, skeleton, motion, sizes } = actor
      const start = 4 + i * ACTOR_FLOATS
      info.fill(0, start, start + ACTOR_FLOATS)
      info.set(position, start)
      info[start + 1] += MIDDLE
      info[start + 3] = i
      if (!skeleton) {
        info[start + 1] -= LOWER
        info[start + 25] = 2
        this.device.queue.writeBuffer(actor.part.look, 32, actor.part.mount)
        return
      }
      this.turn[1] = Math.sin(heading / 2)
      this.turn[3] = Math.cos(heading / 2)
      compose(place, 0, position, 0, this.turn, 0)
      const pose = skeleton.pose(motion, place, sizes, actor.rig)
      for (const part of actor.attachments) this.device.queue.writeBuffer(part.look, 32, part.mount)
      if (actor.groundSlope) {
        // Follow the hips down, so the whole body fits even when lying along the view axis.
        const height = (skeleton.world[13] - position[1]) / (sizes?.legs ?? 1)
        const low = Math.max(0, Math.min(1, (0.88 - height) / 0.36))
        info[start + 1] -= LOWER * low
        info[start + 25] = 1 + low
        info.set(actor.groundSlope, start + 26)
      } else if (actor.afloat) {
        // Lower the tile around the submerged limbs without activating rest.
        info[start + 1] -= 0.4 * actor.afloat
        info[start + 25] = -actor.afloat
        info[start + 26] = actor.bedOffset
      }
      if (actor.bankSlope && !actor.groundSlope) info.set(actor.bankSlope, start + 28)
      wading.follow(actor, time)
      info.set(actor.soak.bands, start + 16)
      info[start + 24] = actor.soak.depth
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
    const { device, pipelines, tiles } = this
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
          {
            colorAttachments: [colour(tiles.albedo), colour(tiles.normal)],
            depthStencilAttachment: depth(tiles.depth),
          },
        ],
        [pipelines.sun, { colorAttachments: [], depthStencilAttachment: depth(tiles.sunDepth) }],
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
        const parts = actor.skeleton ? actor.parts.concat(actor.attachments) : [actor.part]
        for (const part of parts) {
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
    const { albedo, normal, depth, sunDepth, colour, height } = this.tiles
    return [this.info, ...[albedo, normal, depth, sunDepth, colour, height].map(allLayers)]
  }

  // What present.wgsl needs to lay the characters over the image.
  presentBindings() {
    const { colour, height, sunDepth } = this.tiles
    return [this.info, ...[colour, height, sunDepth].map(allLayers)]
  }
}

// A single tile must still be seen as a list of them.
const allLayers = (texture) => texture.createView({ dimension: '2d-array' })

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
