// The frame: rasterise -> bridge -> sun rays -> refresh cache -> light -> water -> filter -> present -> final.
import { ActorLayer, createActorPipelines, VERTEX_LAYOUT } from './actors.js'
import { RigidBatch, TRANSFORMS } from './rigid.js'
import { TreeMesh, TREE_VERTEX } from './tree.js'
import { dot } from './camera.js'
import { MAX_INSTANCES, TEXELS, WINDOW_CHUNKS } from './chunk.js'
import { Culling } from './culling.js'
import { GPUTimer, bindGroup, computePipeline, createBuffer } from './gpu.js'
import { Drops } from './drops.js'
import { Wading } from './wading.js'
import { Wake } from './wake.js'
import { Waves } from './waves.js'
import { CACHE_CELL, CACHE_LAYERS, CACHE_SIDE, CACHE_SLICES, MAX_FIRES, SIZES, WAVE_SIZES } from './sizes.js'
import viewCode from './shaders/view.wgsl?raw'
import worldStructs from './shaders/world.wgsl?raw'
import terrainCode from './shaders/terrain.wgsl?raw'
import soilCode from './shaders/soil.wgsl?raw'
import tileCode from './shaders/tile.wgsl?raw'
import gbufferCode from './shaders/gbuffer.wgsl?raw'
import treeCode from './shaders/tree.wgsl?raw'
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
import finalCode from './shaders/final.wgsl?raw'
import presentCode from './shaders/present.wgsl?raw'
import fireCode from './shaders/fire.wgsl?raw'
import ripplesCode from './shaders/ripples.wgsl?raw'
import actorsCode from './shaders/actors.wgsl?raw'
import actorDrawCode from './shaders/actordraw.wgsl?raw'
import actorLightCode from './shaders/actorlight.wgsl?raw'
import presenceCode from './shaders/presence.wgsl?raw'

const worldCode = SIZES + worldStructs

const GUARD = 48 // pixels lit beyond each edge, so panning reveals finished light
const EDGE = 2 // pixels around the image that is shown, for the curve in final.wgsl
const ZOOM_HISTORY = 10 // frames a pixel may lean on while the image changes its scale
const SHOWN = 'rgb10a2unorm' // format of the graded image
const FILTER_SPACINGS = [1, 2, 4, 8] // an even count leaves the result in the first texture
const CHUNK_VERTICES = TEXELS ** 2 * 6
const CACHE_CELL_BYTES = 64
const WATER = { none: 0, new: 1, followed: 2 } // keep in step with view.wgsl
const EMPTY_QUEUE = new Uint32Array([0, 1, 1, 0]) // dispatch size, then the number of pixels

// Reuse the same grid for every chunk, in terrainVertex's triangle order.
function terrainIndices(device) {
  const indices = new Uint16Array(CHUNK_VERTICES)
  const stride = TEXELS + 1
  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      const a = y * stride + x
      const b = a + stride
      indices.set([a, b, a + 1, a + 1, b, b + 1], (y * TEXELS + x) * 6)
    }
  }
  return createBuffer(device, indices, GPUBufferUsage.INDEX)
}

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
    this.phone = navigator.userAgentData?.mobile ?? Boolean(
      window.matchMedia?.('(pointer: coarse) and (hover: none)').matches && Math.min(screen.width, screen.height) <= 600,
    )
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
      code: viewCode + worldCode + terrainCode + soilCode + tileCode + gbufferCode + treeCode,
    })
    const surfacePipeline = (name, topology, buffers = [], vertex = name) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module: raster, entryPoint: `${vertex}Vertex`, buffers },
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
      code: viewCode + worldCode + WAVE_SIZES + terrainCode + actorsCode + presentCode + ripplesCode + presenceCode + fireCode,
    })
    const final = device.createShaderModule({ code: viewCode + finalCode })
    const imagePass = (module, entryPoint, format, constants) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module },
        fragment: { module, entryPoint, targets: [{ format }], constants },
      })
    const compiling = {
      terrainPipeline: surfacePipeline('terrain', 'triangle-list', [], this.phone ? 'grid' : 'terrain'),
      cardPipeline: surfacePipeline('card', 'triangle-strip'),
      treePipeline: surfacePipeline('tree', 'triangle-list', [TREE_VERTEX]),
      rigidPipeline: surfacePipeline('rigid', 'triangle-list', [VERTEX_LAYOUT, TRANSFORMS]),
      bridgePipeline: computePipeline(device, viewCode + bridgeCode),
      cachePipeline: computePipeline(device, rays + radianceCode + cacheCode, { STOP_ABOVE: 1 }),
      sunPipeline: computePipeline(device, rays + surfaceCode + sunCode, { STOP_ABOVE: 1 }),
      lightPipeline: computePipeline(device, rays + surfaceCode + radianceCode + materialCode + lightCode),
      waterPipeline: computePipeline(device, rays + surfaceCode + radianceCode + waterCode, { STOP_ABOVE: 1 }),
      filterPipelines: Promise.all(
        FILTER_SPACINGS.map((SPACING) =>
          computePipeline(device, viewCode + filterCode, { SPACING, PAIRED: Number(this.phone) }),
        ),
      ),
      waves: Waves.create(device),
      wake: Wake.create(device),
      drops: Drops.create(device, SHOWN, GUARD - EDGE),
      actorPipelines: createActorPipelines(device, viewCode + actorsCode + actorDrawCode, actorLight),
      softPipeline: imagePass(present, 'softFs', 'rgba16float'),
      presentPipeline: imagePass(present, 'fs', SHOWN, { GUARD: GUARD - EDGE }),
      finalPipeline: imagePass(final, 'fs', this.format, { EDGE }),
    }
    const compiled = await Promise.all(Object.values(compiling))
    Object.keys(compiling).forEach((name, i) => (this[name] = compiled[i]))
  }

  // Bindings that stay the same for the life of the world.
  createWorldBindings() {
    const { device, world } = this
    this.actors = new ActorLayer(device, this.actorPipelines, this.phone)
    if (this.phone) this.terrainIndices = terrainIndices(device)
    this.wading = new Wading(world, this.wake, this.drops)
    const buffer = (size, usage) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST })
    this.viewData = new Float32Array(100 + 4 * MAX_FIRES)
    this.view = buffer(this.viewData.byteLength, GPUBufferUsage.UNIFORM)
    this.rigid = new RigidBatch(device, this.rigidPipeline, this.view)
    this.visible = buffer(WINDOW_CHUNKS ** 2 * MAX_INSTANCES * 4, GPUBufferUsage.STORAGE)
    this.cache = buffer(CACHE_SIDE ** 2 * CACHE_LAYERS * CACHE_CELL_BYTES, GPUBufferUsage.STORAGE)

    this.clamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
    const filtering = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' }
    const repeat = (this.repeat = device.createSampler({
      ...filtering,
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    }))
    const { info, heights, soil, groundAlbedo, groundNormal, instances, speciesTable } = world
    const shared = [this.view, info, heights, repeat, soil, groundAlbedo]

    this.terrainGroup = bindGroup(device, this.terrainPipeline, [...shared, groundNormal])
    this.treeMesh = new TreeMesh(device, this.treePipeline, this.view, world, repeat)
    this.cardGroup = bindGroup(device, this.cardPipeline, [
      ...[this.view, null, heights, repeat, null, null, null],
      ...[instances, speciesTable, this.visible],
    ])
    this.wake.bind(world, this.repeat)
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
      shown: texture(SHOWN, RENDER_ATTACHMENT, [width + 2 * EDGE, height + 2 * EDGE]),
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
    this.drops.bind(this.view, this.targets.depth)
    this.finalGroup = bindGroup(device, this.finalPipeline, [this.view, this.targets.shown, this.clamp])
    this.bindActors()
  }

  // Everything that looks at the tiles of the characters, which are replaced when the zoom asks for it.
  bindActors() {
    const { device, actors, targets, world } = this
    const { light, meanAlbedo, irradiance, normal, carried, bed, mirror, water, depth, soft } = targets
    this.actorLightGroup = bindGroup(device, actors.pipelines.light, actors.lightBindings(), 1)
    const [waves, wake] = [this.waves.texture, this.wake.texture]
    this.presentGroups = [0, 1].map((now) => {
      const image = [this.view, light[now], meanAlbedo[now], irradiance[0], normal, null]
      const land = [world.info, carried[now], bed[now], mirror[now], water[now]]
      const rest = [...actors.presentBindings(), depth, world.heights, this.repeat]
      return {
        soft: bindGroup(device, this.softPipeline, [...image, ...land, ...rest, null, waves, wake]),
        whole: bindGroup(device, this.presentPipeline, [...image, ...land, ...rest, soft, waves, wake]),
      }
    })
    this.boundTiles = actors.version
  }

  // Looks up what is on screen: chunks, cards and water.
  cull(camera) {
    const { culling, size } = this
    const [width, height] = size.map((pixels) => pixels / (2 * camera.pixelsPerMetre))
    culling.update(this.world, camera, width, height)
    const basins = this.rigid.cull(camera, width, height)
    this.device.queue.writeBuffer(this.visible, 0, culling.ids, 0, culling.total)
    this.waterInView = Boolean(this.world.water) && (basins || culling.chunks.some(({ wet }) => wet))
    this.leavesInView = this.world.species.some(({ moving }, i) => culling.count[i] && moving?.some((part) => part.leaf))
  }

  // The bindings of a species' card, made when it is first seen.
  cardsOf(index) {
    const card = this.world.cardOf(index)
    return (card.group ??= bindGroup(this.device, this.cardPipeline, [card.tiles], 1))
  }

  // `historyLimit` caps how many old frames a pixel may lean on. `cacheRefreshes` does so for the cache.
  // A `finished` image needs no more light. Wind and water continue.
  render(camera, { time, sky, lantern, torch, fires, historyLimit, cacheRefreshes, debugView, finished, cut, softness, marker }) {
    const { device, size, world } = this
    const past = this.previous ?? camera
    const reset = !this.previous || past.heading !== camera.heading
    const followed = this.waterInView && !reset
    const moved = past.pixelsPerMetre !== camera.pixelsPerMetre || past.origin.some((v, i) => v !== camera.origin[i])
    world.useCardsFor(camera.pixelsPerMetre)
    if (reset || moved || this.culled !== world.version) this.cull(camera)
    this.culled = world.version
    if (past.pixelsPerMetre !== camera.pixelsPerMetre) historyLimit = Math.min(historyLimit, ZOOM_HISTORY)
    const { voxels, directories } = world.bricks
    if (this.boundVoxels !== voxels || this.boundDirectories !== directories.buffer) this.bindRays()
    const water = this.waterInView ? (followed ? WATER.followed : WATER.new) : WATER.none
    // No per-pixel work for distant camps. Include the light's entire
    // five-metre reach even if the ring itself is just off screen.
    const margin = 5.5 * camera.pixelsPerMetre
    const nearby = fires.filter(({ x, y, z }) =>
      this.toScreen(camera, [x, y, z]).every((p, i) => p >= -margin && p <= size[i] + margin))

    const encoder = device.createCommandEncoder()
    this.moveActors(encoder, camera, time)
    // Resolve the tip after IK, in the same frame as the hand and mesh.
    const tip = torch ? torch.position : [0, 0, 0]
    const cutDepth = dot(cut.position, camera.toEye) - dot(camera.focus, camera.toEye)
    const { tree } = world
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
      ...[time, water, cutDepth, cut.moved ? 1 : 0],
      ...[...this.toScreen(camera, cut.position), cut.radius * camera.pixelsPerMetre, cut.strength],
      ...[camera.target[0], camera.target[2]].map((metres) => Math.floor(metres / CACHE_CELL) - CACHE_SIDE / 2),
      ...[softness, nearby.length],
      ...(marker ? [...marker.position, marker.radius, marker.strength] : [0, 0, 0, 0]),
      ...camera.shift, ...(tree?.direction ?? [0, 0]),
      ...this.wake.view,
      ...this.changedPixels(camera),
      ...(tree ? [tree.id + 1, tree.pose.shake, tree.pose.fall, tree.pose.bend] : [0, 0, 0, 0]),
      ...(tree ? [...tree.position, tree.height] : [0, 0, 0, 0]),
      ...[0, 0, 0, 0, 0, 0, 0, 0],
      tree?.pose.cut ?? 0, tree?.pose.radius ?? 0, tree?.radius ?? 0, 0,
      ...tip, torch ? 1 : 0,
      ...nearby.flatMap(({ x, y, z, strength }) => [x, y, z, strength]),
    ])
    if (tree) this.viewData.set(tree.part, 84) // includes packed u32 words
    device.queue.writeBuffer(this.view, 0, this.viewData)

    if (!finished) {
      this.trace(encoder, this.frameGroups[this.frame % 2])
      this.previous = camera
      this.frame++
    }
    const begun = this.drawActors(encoder, finished)
    if (this.waterInView) this.waves.update(encoder, time)
    this.present(encoder, this.presentGroups[(this.frame + 1) % 2], { softness, alone: finished && !begun })
    const timed = this.timer.resolve(encoder)
    device.queue.submit([encoder.finish()])
    if (timed) this.timer.read()
  }

  // Keep accumulated lighting outside the bounds of moving world objects.
  changedPixels(camera) {
    const { changes } = this.world
    let [left, top] = this.size
    let right = 0
    let bottom = 0
    for (const { position, radius } of changes) {
      const [x, y] = this.toScreen(camera, position)
      const pixels = radius * camera.pixelsPerMetre + 2
      left = Math.min(left, x - pixels)
      top = Math.min(top, y - pixels)
      right = Math.max(right, x + pixels)
      bottom = Math.max(bottom, y + pixels)
    }
    changes.length = 0
    return [left, top, right, bottom]
  }

  // Where a point of the world lies in the image, in pixels.
  toScreen(camera, point) {
    const offset = point.map((value, i) => value - camera.focus[i])
    return [dot(offset, camera.right), -dot(offset, camera.up)].map(
      (metres, i) => metres * camera.pixelsPerMetre + this.size[i] / 2,
    )
  }

  // Poses the characters and lets them stir the water around the first of them.
  moveActors(encoder, camera, time) {
    const { actors, wake } = this
    actors.update(camera, time, this.wading)
    if (this.boundTiles !== actors.version) this.bindActors()
    const [x, , z] = actors.shown[0]?.position ?? camera.target
    wake.update(encoder, [x, z], Math.min(0.1, Math.max(0, time - (this.time ?? time))))
    this.time = time
  }

  // Characters are drawn and lit anew every frame, also over an image that is finished.
  drawActors(encoder, finished) {
    const { actors } = this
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
    // All tap spacings divide the 8-row workgroup, including the last partial group.
    const rows = this.phone ? Math.ceil(screen[1] / 2) : screen[1]
    this.filterPipelines.forEach((pipeline, i) => dispatch(pipeline, [this.filterGroups[i]], screen[0], rows))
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
    this.treeMesh.draw(pass, this.world.tree)
    this.rigid.draw(pass)
    pass.setPipeline(this.terrainPipeline)
    pass.setBindGroup(0, this.terrainGroup)
    const [left, back] = this.world.origin
    if (this.terrainIndices) pass.setIndexBuffer(this.terrainIndices, 'uint16')
    for (const { i, j } of chunks) {
      const chunk = (j - back) * WINDOW_CHUNKS + i - left
      if (this.terrainIndices) pass.drawIndexed(CHUNK_VERTICES, 1, 0, 0, chunk)
      else pass.draw(CHUNK_VERTICES, 1, 0, chunk)
    }
    pass.end()
  }

  present(encoder, groups, { softness, alone }) {
    if (softness > 0) this.fill(encoder, this.targets.soft.createView(), this.softPipeline, groups.soft)
    const shown = this.targets.shown.createView()
    this.fill(encoder, shown, this.presentPipeline, groups.whole, alone ? this.timer.begin : undefined, this.drops)
    const view = this.context.getCurrentTexture().createView()
    this.fill(encoder, view, this.finalPipeline, this.finalGroup, this.timer.end)
  }

  // Draws one triangle over a whole texture, and drops on top.
  fill(encoder, view, pipeline, group, timestampWrites, drops) {
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
      timestampWrites,
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.draw(3)
    if (drops && !drops.isEmpty) drops.draw(pass)
    pass.end()
  }
}
