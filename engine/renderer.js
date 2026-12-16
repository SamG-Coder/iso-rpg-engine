// The frame: rasterise -> bridge -> sun rays -> refresh cache -> light -> water -> filter -> present.
import { ActorLayer, createActorPipelines } from './actors.js'
import { dot } from './camera.js'
import { MAX_INSTANCES, TEXELS, WINDOW_CHUNKS } from './chunk.js'
import { Culling } from './culling.js'
import { GPUTimer, bindGroup, computePipeline } from './gpu.js'
import { CACHE_CELL, CACHE_LAYERS, CACHE_SIDE, CACHE_SLICES, SIZES } from './sizes.js'
import viewCode from './shaders/view.wgsl?raw'
import worldStructs from './shaders/world.wgsl?raw'
import terrainCode from './shaders/terrain.wgsl?raw'
import soilCode from './shaders/soil.wgsl?raw'
import tileCode from './shaders/tile.wgsl?raw'
import gbufferCode from './shaders/gbuffer.wgsl?raw'
import raysCode from './shaders/rays.wgsl?raw'
import radianceCode from './shaders/radiance.wgsl?raw'
import bridgeCode from './shaders/bridge.wgsl?raw'
import cacheCode from './shaders/cache.wgsl?raw'
import surfaceCode from './shaders/surface.wgsl?raw'
import sunCode from './shaders/sun.wgsl?raw'
import materialCode from './shaders/material.wgsl?raw'
import lightCode from './shaders/light.wgsl?raw'
import waterCode from './shaders/water.wgsl?raw'
import filterCode from './shaders/filter.wgsl?raw'
import presentCode from './shaders/present.wgsl?raw'
import ripplesCode from './shaders/ripples.wgsl?raw'
import actorsCode from './shaders/actors.wgsl?raw'
import actorDrawCode from './shaders/actordraw.wgsl?raw'
import actorLightCode from './shaders/actorlight.wgsl?raw'
import presenceCode from './shaders/presence.wgsl?raw'

const worldCode = SIZES + worldStructs

const GUARD = 48 // pixels lit beyond each edge, so panning reveals finished light
const FILTER_SPACINGS = [1, 2, 4, 8] // an even count leaves the result in the first texture
const CHUNK_VERTICES = TEXELS ** 2 * 6
const CACHE_CELL_BYTES = 64
const WATER = { none: 0, new: 1, followed: 2 } // keep in step with view.wgsl
const EMPTY_QUEUE = new Uint32Array([0, 1, 1, 0]) // dispatch size, then the number of pixels

const halton = (index, base) => {
  let result = 0
  for (let f = 1 / base; index > 0; index = Math.floor(index / base), f /= base) result += f * (index % base)
  return result
}

export class Renderer {
  frame = 0
  previous = null
  culling = new Culling()

  constructor(device, canvas, world) {
    this.device = device
    this.canvas = canvas
    this.world = world
    this.context = canvas.getContext('webgpu')
    this.format = navigator.gpu.getPreferredCanvasFormat()
    this.context.configure({ device, format: this.format, alphaMode: 'opaque' })
    this.timer = new GPUTimer(device)
  }

  static async create(device, canvas, world) {
    const renderer = new Renderer(device, canvas, world)
    await renderer.createPipelines()
    renderer.createWorldBindings()
    return renderer
  }

  async createPipelines() {
    const { device } = this
    const raster = device.createShaderModule({
      code: viewCode + worldCode + terrainCode + soilCode + tileCode + gbufferCode,
    })
    const surfacePipeline = (name, topology) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: raster, entryPoint: `${name}Vertex` },
        fragment: {
          module: raster,
          entryPoint: `${name}Fragment`,
          targets: [{ format: 'rgba8unorm' }, { format: 'rgba16float' }],
        },
        primitive: { topology },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
      })
    const rays = viewCode + worldCode + terrainCode + soilCode + raysCode
    const actorLight = computePipeline(device, rays + radianceCode + materialCode + actorsCode + actorLightCode, {
      STOP_ABOVE: 1,
    })
    const present = device.createShaderModule({
      code: viewCode + worldCode + terrainCode + actorsCode + presentCode + ripplesCode + presenceCode,
    })
    const presentPass = (entryPoint, format) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: present },
        fragment: {
          module: present,
          entryPoint,
          targets: [{ format }],
          constants: entryPoint === 'fs' ? { GUARD } : {},
        },
      })
    const compiling = {
      terrainPipeline: surfacePipeline('terrain', 'triangle-list'),
      cardPipeline: surfacePipeline('card', 'triangle-strip'),
      bridgePipeline: computePipeline(device, viewCode + bridgeCode),
      cachePipeline: computePipeline(device, rays + radianceCode + cacheCode, { STOP_ABOVE: 1 }),
      sunPipeline: computePipeline(device, rays + surfaceCode + sunCode, { STOP_ABOVE: 1 }),
      lightPipeline: computePipeline(device, rays + surfaceCode + radianceCode + materialCode + lightCode),
      waterPipeline: computePipeline(device, rays + surfaceCode + radianceCode + waterCode, { STOP_ABOVE: 1 }),
      filterPipelines: Promise.all(
        FILTER_SPACINGS.map((SPACING) => computePipeline(device, viewCode + filterCode, { SPACING })),
      ),
      actorPipelines: createActorPipelines(device, viewCode + actorsCode + actorDrawCode, actorLight),
      softPipeline: presentPass('softFs', 'rgba16float'),
      presentPipeline: presentPass('fs', this.format),
    }
    const compiled = await Promise.all(Object.values(compiling))
    Object.keys(compiling).forEach((name, i) => (this[name] = compiled[i]))
  }

  // Bindings that stay the same for the life of the world.
  createWorldBindings() {
    const { device, world } = this
    this.actors = new ActorLayer(device, this.actorPipelines)
    const buffer = (size, usage) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST })
    this.viewData = new Float32Array(60)
    this.view = buffer(this.viewData.byteLength, GPUBufferUsage.UNIFORM)
    this.visible = buffer(WINDOW_CHUNKS ** 2 * MAX_INSTANCES * 4, GPUBufferUsage.STORAGE)
    this.cache = buffer(CACHE_SIDE ** 2 * CACHE_LAYERS * CACHE_CELL_BYTES, GPUBufferUsage.STORAGE)

    const filtering = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' }
    const repeat = (this.repeat = device.createSampler({
      ...filtering,
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    }))
    const { info, heights, soil, groundAlbedo, groundNormal, instances, speciesTable } = world
    const shared = [this.view, info, heights, repeat, soil, groundAlbedo]

    this.terrainGroup = bindGroup(device, this.terrainPipeline, [...shared, groundNormal])
    this.cardGroup = bindGroup(device, this.cardPipeline, [
      ...[this.view, null, heights, repeat, null, null, null],
      ...[instances, speciesTable, this.visible],
    ])
    this.bindRays()
  }

  // Everything that rays look at. The store of bricks replaces its resources when it needs more room.
  bindRays() {
    const { voxels, directories } = this.world.bricks
    this.sunRayGroup = this.raysFor(this.sunPipeline, false, false)
    this.actorRayGroup = this.raysFor(this.actors.pipelines.light, false, true)
    this.cacheGroup = this.raysFor(this.cachePipeline, true, true)
    this.rayGroup = this.raysFor(this.lightPipeline, true, true)
    this.waterRayGroup = this.raysFor(this.waterPipeline, true, true)
    this.boundVoxels = voxels
    this.boundDirectories = directories.buffer
  }

  // The bindings of a pipeline that traces rays. Not every shader uses the colours of the ground and
  // the cache.
  raysFor(pipeline, colours, cache) {
    const { info, heights, soil, groundAlbedo, cells, brickParts, bricks } = this.world
    const [voxels, directories] = [bricks.voxels, bricks.directories.buffer]
    return bindGroup(this.device, pipeline, [
      ...[this.view, info, heights, this.repeat, ...(colours ? [soil, groundAlbedo] : [null, null])],
      ...[voxels, cells, brickParts, cache && this.cache, directories],
    ])
  }

  // Screen-sized textures. History comes in pairs: one to read, one to write.
  resize(width, height) {
    if (this.canvas.width === width && this.canvas.height === height && this.targets) return
    Object.assign(this.canvas, { width, height })
    this.size = [width + 2 * GUARD, height + 2 * GUARD]
    this.previous = null
    for (const texture of Object.values(this.targets ?? {}).flat()) texture.destroy()

    const { device, size } = this
    const { TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT } = GPUTextureUsage
    const texture = (format, usage, extent = size) =>
      device.createTexture({ size: extent, format, usage: usage | TEXTURE_BINDING })
    const pair = (format, extent) => [0, 1].map(() => texture(format, STORAGE_BINDING, extent))
    const waterSize = this.world.water ? size : [1, 1]
    const targets = {
      albedo: texture('rgba8unorm', RENDER_ATTACHMENT),
      normal: texture('rgba16float', RENDER_ATTACHMENT),
      depth: texture('depth32float', RENDER_ATTACHMENT),
      sunlight: texture('rg32float', STORAGE_BINDING),
      soft: texture(
        'rgba16float',
        RENDER_ATTACHMENT,
        size.map((length) => length / 2),
      ),
      irradiance: pair('rgba16float'),
      light: pair('rgba32float'),
      meanAlbedo: pair('rgba16float'),
      carried: pair('rgba16float'),
      bed: pair('rgba16float', waterSize),
      mirror: pair('rgba16float', waterSize),
      water: pair('rgba16float', waterSize),
    }
    this.targets = targets

    const { albedo, normal, depth, sunlight, irradiance, light, meanAlbedo, carried, bed, mirror, water } = targets
    this.queue?.destroy()
    this.queue = device.createBuffer({
      size: EMPTY_QUEUE.byteLength + size[0] * size[1] * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    })
    this.sunGroup = bindGroup(device, this.sunPipeline, [albedo, normal, depth, this.queue, sunlight], 1)
    this.frameGroups = [0, 1].map((now) => {
      const before = 1 - now
      return {
        bridge: bindGroup(device, this.bridgePipeline, [
          ...[this.view, albedo, normal, carried[before], light[before], sunlight, this.queue],
        ]),
        light: bindGroup(
          device,
          this.lightPipeline,
          [
            ...[albedo, normal, depth, sunlight, light[before], meanAlbedo[before]],
            ...[light[now], meanAlbedo[now], irradiance[0], carried[before], carried[now]],
          ],
          1,
        ),
        water: bindGroup(
          device,
          this.waterPipeline,
          [
            ...[albedo, normal, depth, light[before], light[now], bed[before], mirror[before], water[before]],
            ...[bed[now], mirror[now], water[now]],
          ],
          1,
        ),
      }
    })
    this.filterGroups = this.filterPipelines.map((pipeline, i) =>
      bindGroup(device, pipeline, [this.view, irradiance[i % 2], normal, irradiance[1 - (i % 2)]]),
    )
    this.bindActors()
  }

  // Everything that looks at the tiles of the characters, which are replaced when the zoom asks for it.
  bindActors() {
    const { device, actors, targets, world } = this
    const { light, meanAlbedo, irradiance, normal, sunlight, carried, bed, mirror, water, depth, soft } = targets
    this.actorLightGroup = bindGroup(device, actors.pipelines.light, actors.lightBindings(), 1)
    const [info, colour, height, sunDepth] = actors.presentBindings()
    this.presentGroups = [0, 1].map((now) => {
      const image = [this.view, light[now], meanAlbedo[now], irradiance[0], normal]
      const land = [world.info, carried[now], bed[now], mirror[now], water[now]]
      const rest = [sunDepth, depth, world.heights, this.repeat]
      return {
        soft: bindGroup(device, this.softPipeline, [...image, null, ...land, info, null, null, ...rest]),
        whole: bindGroup(device, this.presentPipeline, [
          ...image,
          sunlight,
          ...land,
          info,
          colour,
          height,
          ...rest,
          soft,
        ]),
      }
    })
    this.boundTiles = actors.version
  }

  // Looks up what is on screen: chunks, cards and water.
  cull(camera) {
    const { culling, size } = this
    culling.update(this.world, camera, size[0] / 2 / camera.pixelsPerMetre, size[1] / 2 / camera.pixelsPerMetre)
    this.device.queue.writeBuffer(this.visible, 0, culling.ids, 0, culling.total)
    this.waterInView = culling.chunks.some(({ wet }) => wet)
  }

  // The bindings of a species' card, made when it is first seen.
  cardsOf(index) {
    const card = this.world.cardOf(index)
    return (card.group ??= bindGroup(this.device, this.cardPipeline, [card.tiles], 1))
  }

  // `historyLimit` caps how many old frames a pixel may lean on. `cacheRefreshes` does so for the cache.
  // A `finished` image needs no more light. Only its water moves on.
  render(camera, { time, sky, lantern, historyLimit, cacheRefreshes, debugView, finished, cut, softness }) {
    const { device, size, world } = this
    const past = this.previous ?? camera
    const reset = !this.previous || past.heading !== camera.heading
    const followed = this.waterInView && !reset
    const moved = past.pixelsPerMetre !== camera.pixelsPerMetre || past.origin.some((v, i) => v !== camera.origin[i])
    world.useCardsFor(camera.pixelsPerMetre)
    if (reset || moved || this.culled !== world.version) this.cull(camera)
    this.culled = world.version
    if (past.pixelsPerMetre !== camera.pixelsPerMetre) historyLimit = Math.min(historyLimit, 4)
    const { voxels, directories } = world.bricks
    if (this.boundVoxels !== voxels || this.boundDirectories !== directories.buffer) this.bindRays()
    const water = this.waterInView ? (followed ? WATER.followed : WATER.new) : WATER.none

    this.viewData.set([
      ...[...camera.right, camera.pixelsPerMetre],
      ...[...camera.up, past.pixelsPerMetre],
      ...[...camera.toEye, camera.heading],
      ...[...camera.focus, this.frame],
      ...[...camera.origin, ...past.origin],
      ...[...size, halton((this.frame % 64) + 1, 2) - 0.5, halton((this.frame % 64) + 1, 3) - 0.5],
      ...[...sky.direction, sky.radius],
      ...[...sky.sun, reset ? 0 : historyLimit],
      ...[...sky.zenith, cacheRefreshes],
      ...[...sky.horizon, sky.exposure],
      ...[...lantern.position, lantern.radius],
      ...[...lantern.colour, debugView],
      ...[time, water, cut.feet, cut.moved ? 1 : 0],
      ...[...this.toScreen(camera, cut.position), cut.radius * camera.pixelsPerMetre, cut.strength],
      ...[camera.target[0], camera.target[2]].map((metres) => Math.floor(metres / CACHE_CELL) - CACHE_SIDE / 2),
      softness,
    ])
    device.queue.writeBuffer(this.view, 0, this.viewData)

    const encoder = device.createCommandEncoder()
    if (!finished) {
      this.trace(encoder, this.frameGroups[this.frame % 2])
      this.previous = camera
      this.frame++
    }
    const begun = this.drawActors(encoder, camera, finished, time)
    this.present(encoder, this.presentGroups[(this.frame + 1) % 2], { softness, alone: finished && !begun })
    const timed = this.timer.resolve(encoder)
    device.queue.submit([encoder.finish()])
    if (timed) this.timer.read()
  }

  // Where a point of the world lies in the image, in pixels.
  toScreen(camera, point) {
    const offset = point.map((value, i) => value - camera.focus[i])
    return [dot(offset, camera.right), -dot(offset, camera.up)].map(
      (metres, i) => metres * camera.pixelsPerMetre + this.size[i] / 2,
    )
  }

  // Characters are drawn and lit anew every frame, also over an image that is finished.
  drawActors(encoder, camera, finished, time) {
    const { actors } = this
    actors.update(camera, time)
    if (this.boundTiles !== actors.version) this.bindActors()
    if (!actors.shown.length) return false
    actors.draw(encoder, this.view, finished ? this.timer.begin : undefined)
    const compute = encoder.beginComputePass()
    actors.light(compute, this.actorRayGroup, this.actorLightGroup)
    compute.end()
    return true
  }

  trace(encoder, groups) {
    const { device, size } = this
    this.rasterise(encoder)
    const compute = encoder.beginComputePass()
    const screen = size.map((length) => Math.ceil(length / 8))
    const use = (pipeline, bindings) => {
      compute.setPipeline(pipeline)
      bindings.forEach((group, slot) => compute.setBindGroup(slot, group))
    }
    const dispatch = (pipeline, bindings, ...counts) => {
      use(pipeline, bindings)
      compute.dispatchWorkgroups(...counts)
    }
    device.queue.writeBuffer(this.queue, 0, EMPTY_QUEUE)
    dispatch(this.bridgePipeline, [groups.bridge], ...screen)
    use(this.sunPipeline, [this.sunRayGroup, this.sunGroup])
    compute.dispatchWorkgroupsIndirect(this.queue, 0)
    dispatch(
      this.cachePipeline,
      [this.cacheGroup],
      CACHE_SIDE / 4,
      Math.ceil(CACHE_LAYERS / CACHE_SLICES / 4),
      CACHE_SIDE / 4,
    )
    dispatch(this.lightPipeline, [this.rayGroup, groups.light], ...screen)
    if (this.waterInView) dispatch(this.waterPipeline, [this.waterRayGroup, groups.water], ...screen)
    this.filterPipelines.forEach((pipeline, i) => dispatch(pipeline, [this.filterGroups[i]], ...screen))
    compute.end()
  }

  rasterise(encoder) {
    const { albedo, normal, depth } = this.targets
    const clear = (texture) => ({ view: texture.createView(), loadOp: 'clear', storeOp: 'store' })
    const pass = encoder.beginRenderPass({
      colorAttachments: [clear(albedo), clear(normal)],
      depthStencilAttachment: {
        view: depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
      timestampWrites: this.timer.begin,
    })
    pass.setPipeline(this.cardPipeline)
    pass.setBindGroup(0, this.cardGroup)
    const { chunks, first, count } = this.culling
    for (let species = 0; species < this.world.species.length; species++) {
      if (!count[species]) continue
      pass.setBindGroup(1, this.cardsOf(species))
      pass.draw(4, count[species], 0, first[species])
    }
    pass.setPipeline(this.terrainPipeline)
    pass.setBindGroup(0, this.terrainGroup)
    const [left, back] = this.world.origin
    for (const { i, j } of chunks) pass.draw(CHUNK_VERTICES, 1, 0, (j - back) * WINDOW_CHUNKS + i - left)
    pass.end()
  }

  present(encoder, groups, { softness, alone }) {
    if (softness > 0) this.fill(encoder, this.targets.soft.createView(), this.softPipeline, groups.soft)
    const view = this.context.getCurrentTexture().createView()
    const timestampWrites = alone ? this.timer.whole : this.timer.end
    this.fill(encoder, view, this.presentPipeline, groups.whole, timestampWrites)
  }

  // Draws one triangle over a whole texture.
  fill(encoder, view, pipeline, group, timestampWrites) {
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
      timestampWrites,
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
  }
}
