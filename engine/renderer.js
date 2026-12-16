// The frame: rasterise -> bridge -> sun rays -> refresh cache -> light -> water -> filter -> present.
import { ActorLayer, createActorPipelines } from './actors.js'
import { dot } from './camera.js'
import { GPUTimer, bindGroup, computePipeline } from './gpu.js'
import viewCode from './shaders/view.wgsl?raw'
import worldCode from './shaders/world.wgsl?raw'
import terrainCode from './shaders/terrain.wgsl?raw'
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

const GUARD = 48 // pixels lit beyond each edge, so panning reveals finished light
const FILTER_SPACINGS = [1, 2, 4, 8] // an even count leaves the result in the first texture
const TERRAIN_VERTICES = 384 * 384 * 6
const CACHE_CELL = 1.5 // metres. Keep in step with radiance.wgsl
const CACHE_LAYERS = 24
const CACHE_SLICES = 8
const CACHE_CELL_BYTES = 64
const TALL = 2.2 // metres of card that can hide a person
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

  constructor(device, canvas, world) {
    this.device = device
    this.canvas = canvas
    this.world = world
    this.context = canvas.getContext('webgpu')
    this.format = navigator.gpu.getPreferredCanvasFormat()
    this.context.configure({ device, format: this.format, alphaMode: 'opaque' })
    this.timer = new GPUTimer(device)
    this.createPipelines()
    this.createWorldBindings()
  }

  createPipelines() {
    const { device } = this
    const raster = device.createShaderModule({ code: viewCode + worldCode + terrainCode + gbufferCode })
    const surfacePipeline = (name, topology) =>
      device.createRenderPipeline({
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
    this.terrainPipeline = surfacePipeline('terrain', 'triangle-list')
    this.cardPipeline = surfacePipeline('card', 'triangle-strip')

    const rays = viewCode + worldCode + terrainCode + raysCode
    this.bridgePipeline = computePipeline(device, viewCode + bridgeCode)
    this.cachePipeline = computePipeline(device, rays + radianceCode + cacheCode, { STOP_ABOVE: 1 })
    this.sunPipeline = computePipeline(device, rays + surfaceCode + sunCode, { STOP_ABOVE: 1 })
    this.lightPipeline = computePipeline(device, rays + surfaceCode + radianceCode + materialCode + lightCode)
    this.waterPipeline = computePipeline(device, rays + surfaceCode + radianceCode + waterCode, { STOP_ABOVE: 1 })
    this.filterPipelines = FILTER_SPACINGS.map((SPACING) =>
      computePipeline(device, viewCode + filterCode, { SPACING }),
    )
    const actorLight = computePipeline(device, rays + radianceCode + materialCode + actorsCode + actorLightCode, { STOP_ABOVE: 1 })
    this.actors = new ActorLayer(device, createActorPipelines(device, viewCode + actorsCode + actorDrawCode, actorLight))
    const present = device.createShaderModule({ code: viewCode + worldCode + actorsCode + presentCode + ripplesCode + presenceCode })
    this.presentPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: present },
      fragment: { module: present, targets: [{ format: this.format }], constants: { GUARD } },
    })
  }

  // Bindings that stay the same for the life of the world.
  createWorldBindings() {
    const { device, world } = this
    const buffer = (size, usage) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST })
    this.viewData = new Float32Array(56)
    this.view = buffer(this.viewData.byteLength, GPUBufferUsage.UNIFORM)
    this.visible = buffer(Math.max(32, world.placed.length * 4), GPUBufferUsage.STORAGE)
    this.cacheSide = Math.floor(world.size / CACHE_CELL)
    this.cache = buffer(this.cacheSide ** 2 * CACHE_LAYERS * CACHE_CELL_BYTES, GPUBufferUsage.STORAGE)

    const filtering = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' }
    const clamp = device.createSampler(filtering)
    const repeat = device.createSampler({ ...filtering, addressModeU: 'repeat', addressModeV: 'repeat' })
    const { info, terrain, groundAlbedo, groundNormal, instances, speciesTable } = world
    const shared = [this.view, info, clamp, repeat, terrain, groundAlbedo]

    this.terrainGroup = bindGroup(device, this.terrainPipeline, [...shared, groundNormal])
    this.cardGroup = bindGroup(device, this.cardPipeline, [
      ...[this.view, info, clamp, null, terrain, null, null],
      ...[instances, speciesTable, this.visible],
    ])
    this.speciesGroups = world.species.map(({ card }) =>
      bindGroup(device, this.cardPipeline, [card.colour, card.surface], 1),
    )
    const trees = [world.bricks, world.cells, world.brickParts]
    const rays = [...shared, ...trees]
    this.sunRayGroup = bindGroup(device, this.sunPipeline, [this.view, info, clamp, null, terrain, null, ...trees])
    this.cacheGroup = bindGroup(device, this.cachePipeline, [...rays, this.cache])
    this.rayGroup = bindGroup(device, this.lightPipeline, [...rays, this.cache])
    this.waterRayGroup = bindGroup(device, this.waterPipeline, [...rays, this.cache])
    const { light } = this.actors.pipelines
    this.actorRayGroup = bindGroup(device, light, [this.view, info, clamp, null, terrain, null, ...trees, this.cache])
    this.actorLightGroup = bindGroup(device, light, this.actors.lightTextures, 1)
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
        present: bindGroup(device, this.presentPipeline, [
          ...[this.view, light[now], meanAlbedo[now], irradiance[0], normal, sunlight, this.world.info],
          ...[carried[now], bed[now], mirror[now], water[now]],
          ...[this.actors.info, this.actors.colour, this.actors.height, this.actors.sunDepth, depth],
        ]),
      }
    })
    this.filterGroups = this.filterPipelines.map((pipeline, i) =>
      bindGroup(device, pipeline, [this.view, irradiance[i % 2], normal, irradiance[1 - (i % 2)]]),
    )
  }

  // Lists the cards on screen, nearest first within each species, and looks for water.
  cull(camera) {
    const { placed, species, water } = this.world
    const halfSize = this.size.map((length) => length / 2 / camera.pixelsPerMetre)
    this.waterInView = !!water?.patches.some(([x, z]) => {
      const offset = [x - camera.focus[0], water.level - camera.focus[1], z - camera.focus[2]]
      return [camera.right, camera.up].every((axis, i) => Math.abs(dot(offset, axis)) < halfSize[i] + water.patchSize)
    })
    const ids = []
    this.draws = []
    let next = 0
    species.forEach(({ card, name }, index) => {
      const found = []
      for (; next < placed.length && placed[next].species === name; next++) {
        const { x, y, z, scale } = placed[next]
        const offset = [x - camera.focus[0], y - camera.focus[1], z - camera.focus[2]]
        const [right, up] = [dot(offset, camera.right), dot(offset, camera.up)]
        const [left, bottom, rightEdge, top] = card.rect.map((metres) => metres * scale)
        const margin = 1 // metres, for cards that bend along the slope
        const hidden =
          right + rightEdge < -halfSize[0] - margin ||
          right + left > halfSize[0] + margin ||
          up + top < -halfSize[1] - margin ||
          up + bottom > halfSize[1] + margin
        if (!hidden) found.push({ id: next, depth: dot(offset, camera.toEye) })
      }
      found.sort((a, b) => b.depth - a.depth)
      if (found.length) this.draws.push({ species: index, first: ids.length, count: found.length })
      for (const { id } of found) ids.push(id)
    })
    this.device.queue.writeBuffer(this.visible, 0, new Uint32Array(ids))
    this.visibleCount = ids.length
  }

  // `historyLimit` caps how many old frames a pixel may lean on. `cacheBlend` does so for the cache.
  // A `finished` image needs no more light. Only its water moves on.
  render(camera, { time, sky, lantern, historyLimit, cacheBlend, cacheResting, debugView, finished, cut }) {
    const { device, size } = this
    const past = this.previous ?? camera
    const reset = !this.previous || past.heading !== camera.heading
    const followed = this.waterInView && !reset
    if (reset || past.pixelsPerMetre !== camera.pixelsPerMetre || past.origin.some((v, i) => v !== camera.origin[i]))
      this.cull(camera)
    if (past.pixelsPerMetre !== camera.pixelsPerMetre) historyLimit = Math.min(historyLimit, 4)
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
      ...[...sky.zenith, cacheBlend],
      ...[...sky.horizon, sky.exposure],
      ...[...lantern.position, lantern.radius],
      ...[...lantern.colour, debugView],
      ...[time, water, cut.feet, cut.moved ? 1 : 0],
      ...[...this.toScreen(camera, cut.position), cut.radius * camera.pixelsPerMetre, cut.strength],
    ])
    device.queue.writeBuffer(this.view, 0, this.viewData)

    const encoder = device.createCommandEncoder()
    if (!finished) {
      this.trace(encoder, this.frameGroups[this.frame % 2], cacheResting)
      this.previous = camera
      this.frame++
    }
    const begun = this.drawActors(encoder, camera, finished, time)
    this.present(encoder, this.frameGroups[(this.frame + 1) % 2].present, finished && !begun)
    const timed = this.timer.resolve(encoder)
    device.queue.submit([encoder.finish()])
    if (timed) this.timer.read()
  }

  // Whether the card of a tall plant lies over a point of the world.
  isCovered({ basis: { right, up, toEye } }, point) {
    const { placed, species, speciesOf } = this.world
    return placed.some((item) => {
      const { card, brick } = species[speciesOf(item)]
      if (!brick || (card.rect[3] - card.rect[1]) * item.scale < TALL) return false
      const offset = [point[0] - item.x, point[1] - item.y, point[2] - item.z]
      if (dot(offset, toEye) > 0) return false
      const [across, rise] = [dot(offset, right) / item.scale, dot(offset, up) / item.scale]
      const inset = 0.12 * (card.rect[2] - card.rect[0]) // the corners of a card are mostly empty
      return across > card.rect[0] + inset && across < card.rect[2] - inset && rise > card.rect[1] && rise < card.rect[3] - inset
    })
  }

  // Where a point of the world lies in the image, in pixels.
  toScreen(camera, point) {
    const offset = point.map((value, i) => value - camera.focus[i])
    return [dot(offset, camera.right), -dot(offset, camera.up)].map((metres, i) => metres * camera.pixelsPerMetre + this.size[i] / 2)
  }

  // Characters are drawn and lit anew every frame, also over an image that is finished.
  drawActors(encoder, camera, finished, time) {
    const { actors } = this
    actors.update(camera, time)
    if (!actors.shown.length) return false
    actors.draw(encoder, this.view, finished ? this.timer.begin : undefined)
    const compute = encoder.beginComputePass()
    compute.setPipeline(actors.pipelines.light)
    compute.setBindGroup(0, this.actorRayGroup)
    compute.setBindGroup(1, this.actorLightGroup)
    const across = Math.ceil(actors.tilePixels / 8)
    compute.dispatchWorkgroups(across, across, actors.shown.length)
    compute.end()
    return true
  }

  trace(encoder, groups, cacheResting) {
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
    if (!cacheResting) {
      const across = Math.ceil(this.cacheSide / 4)
      dispatch(this.cachePipeline, [this.cacheGroup], across, Math.ceil(CACHE_LAYERS / CACHE_SLICES / 4), across)
    }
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
    for (const { species, first, count } of this.draws) {
      pass.setBindGroup(1, this.speciesGroups[species])
      pass.draw(4, count, 0, first)
    }
    pass.setPipeline(this.terrainPipeline)
    pass.setBindGroup(0, this.terrainGroup)
    pass.draw(TERRAIN_VERTICES)
    pass.end()
  }

  present(encoder, group, alone) {
    const view = this.context.getCurrentTexture().createView()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
      timestampWrites: alone ? this.timer.whole : this.timer.end,
    })
    pass.setPipeline(this.presentPipeline)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
  }
}
