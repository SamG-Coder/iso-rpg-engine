// Smart impostors. The camera sees a pixel-exact card for each of its headings, with albedo,
// normal, depth and leaf mask, packed into tiles. Rays see the voxel brick (bricks.js).
import { HEADINGS, viewBasis } from './camera.js'
import { bindGroup, computePipeline, createBuffer, uniformBuffer } from './gpu.js'
import { makeMips } from './mips.js'
import captureCode from './shaders/capture.wgsl?raw'
import encodeCode from './shaders/encode.wgsl?raw'
import tileCode from './shaders/tile.wgsl?raw'

const FORMAT = 'rgba8unorm'
const SUPERSAMPLE = 2
const TILE = 8 // texels. Both keep in step with tile.wgsl
const MOST_TILE_WORDS = 48
const { TEXTURE_BINDING, RENDER_ATTACHMENT, COPY_DST } = GPUTextureUsage

export const TEXELS_PER_METRE = 96 // of a usual card
const MAX_CARD_SIZE = 2048 // texels

// Pieces of work, and what they take in microseconds on a fast graphics card.
const INDICES_AT_ONCE = 120000
const TILES_AT_ONCE = 640
const ROWS_AT_ONCE = 256
const COST = { clear: 1200, index: 0.016, tile: 2.6, byte: 0.001 }

export class ImpostorBaker {
  // `pace` is asked before every piece of work, see pace.js.
  constructor(device, pace) {
    this.device = device
    this.pace = pace
    this.sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 8,
    })
    this.ready = this.#compile()
  }

  async #compile() {
    const { device } = this
    const module = device.createShaderModule({ code: captureCode })
    const attribute = (shaderLocation, size) => ({
      arrayStride: size * 4,
      attributes: [{ shaderLocation, offset: 0, format: `float32x${size}` }],
    })
    const capture = device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, buffers: [attribute(0, 3), attribute(1, 3), attribute(2, 2), attribute(3, 3)] },
      fragment: { module, targets: [{ format: FORMAT }, { format: FORMAT }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    })
    const encode = computePipeline(device, tileCode + encodeCode)
    ;[this.capture, this.encode] = await Promise.all([capture, encode])
  }

  // `frame` comes from cardframe.js. Returns a card for each of the wanted densities in texels per
  // metre: its tiles, see tile.wgsl, and its measures.
  async bake(parts, frame, densities = [TEXELS_PER_METRE]) {
    await this.ready
    const meshes = []
    for (const part of parts) meshes.push(await this.upload(part))
    const cards = []
    for (const density of densities) cards.push(await this.#bakeCard(meshes, frame, density))
    for (const mesh of meshes) mesh.destroy()
    return cards
  }

  async #bakeCard(meshes, frame, density) {
    const { device } = this
    const { depthRadius } = frame
    const rect = [...frame.rect]
    const extent = [rect[2] - rect[0], rect[3] - rect[1]]
    const texelsPerMetre = Math.min(density, MAX_CARD_SIZE / Math.max(...extent))
    const across = extent.map((metres) => Math.ceil((metres * texelsPerMetre) / TILE)) // whole tiles
    rect[2] = rect[0] + (across[0] * TILE) / texelsPerMetre
    rect[3] = rect[1] + (across[1] * TILE) / texelsPerMetre

    const [colour, surface, depth] = [FORMAT, FORMAT, 'depth32float'].map((format) =>
      device.createTexture({
        size: across.map((tiles) => tiles * TILE * SUPERSAMPLE),
        format,
        usage: RENDER_ATTACHMENT | TEXTURE_BINDING,
      }),
    )
    const directoryWords = across[0] * across[1] * HEADINGS
    const buffer = (bytes, usage) => device.createBuffer({ size: bytes, usage })
    const { STORAGE, COPY_SRC, COPY_DST, MAP_READ } = GPUBufferUsage
    const directory = buffer(directoryWords * 4, STORAGE | COPY_SRC)
    const tiles = buffer(4 + directoryWords * MOST_TILE_WORDS * 4, STORAGE | COPY_SRC)
    const used = buffer(4, MAP_READ | COPY_DST)

    for (let heading = 0; heading < HEADINGS; heading++) {
      const { right, up, toEye } = viewBasis(heading)
      const view = uniformBuffer(device, new Float32Array([...right, depthRadius, ...up, 0, ...toEye, 0, ...rect]))
      await this.#draw(meshes, view, { colour, surface, depth })
      view.destroy()
      await this.#encode([colour, surface, directory, tiles], {
        ...{ across, heading, directoryWords },
        depthRadius: depthRadius * texelsPerMetre,
      })
    }

    // Only now is it known how much was written.
    const counter = device.createCommandEncoder()
    counter.copyBufferToBuffer(tiles, 0, used, 0, 4)
    device.queue.submit([counter.finish()])
    await used.mapAsync(MAP_READ)
    const tileBytes = new Uint32Array(used.getMappedRange())[0] * 4
    const bytes = directory.size + tileBytes
    const packed = buffer(bytes, STORAGE | COPY_DST)
    const encoder = device.createCommandEncoder()
    encoder.copyBufferToBuffer(directory, 0, packed, 0, directory.size)
    encoder.copyBufferToBuffer(tiles, 4, packed, directory.size, tileBytes)
    device.queue.submit([encoder.finish()])
    for (const resource of [colour, surface, depth, directory, tiles, used]) resource.destroy()
    return { tiles: packed, rect, depthRadius, texelsPerMetre, bytes }
  }

  // Draws the model from one side, some triangles at a time.
  async #draw(meshes, view, { colour, surface, depth }) {
    const { device, capture, pace } = this
    let loadOp = 'clear'
    for (const mesh of meshes) {
      const group = bindGroup(device, capture, [view, mesh.material, this.sampler, ...mesh.maps])
      for (let first = 0, count; first < mesh.count; first += count) {
        count = Math.min(INDICES_AT_ONCE * pace.helping, mesh.count - first)
        await pace.spend((loadOp === 'clear' ? COST.clear : 0) + count * COST.index)
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginRenderPass({
          colorAttachments: [colour, surface].map((texture) => ({
            view: texture.createView(),
            loadOp,
            storeOp: 'store',
          })),
          depthStencilAttachment: {
            view: depth.createView(),
            depthClearValue: 1,
            depthLoadOp: loadOp,
            depthStoreOp: 'store',
          },
        })
        pass.setPipeline(capture)
        pass.setBindGroup(0, group)
        mesh.vertices.forEach((vertices, slot) => pass.setVertexBuffer(slot, vertices))
        pass.setIndexBuffer(mesh.index, 'uint32')
        pass.drawIndexed(count, 1, first)
        pass.end()
        device.queue.submit([encoder.finish()])
        loadOp = 'load'
      }
    }
  }

  // Turns the picture into tiles, some rows at a time.
  async #encode(resources, { across: [wide, high], heading, directoryWords, depthRadius }) {
    const { device, pace } = this
    for (let row = 0, count; row < high; row += count) {
      count = Math.min(Math.ceil((TILES_AT_ONCE * pace.helping) / wide), high - row)
      await pace.spend(count * wide * COST.tile)
      const card = uniformBuffer(device, cardUniform([wide, high], heading, directoryWords, depthRadius, row))
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      pass.setPipeline(this.encode)
      pass.setBindGroup(0, bindGroup(device, this.encode, [card, ...resources]))
      pass.dispatchWorkgroups(wide, count)
      pass.end()
      device.queue.submit([encoder.finish()])
      card.destroy()
    }
  }

  async upload(part) {
    const { device, pace } = this
    const vertices = []
    for (const data of [part.positions, part.normals, part.uvs, part.colors]) {
      await pace.spend(data.byteLength * COST.byte)
      vertices.push(createBuffer(device, data, GPUBufferUsage.VERTEX))
    }
    await pace.spend(part.index.byteLength * COST.byte)
    const index = createBuffer(device, part.index, GPUBufferUsage.INDEX)
    const material = uniformBuffer(device, new Float32Array([part.leaf ? 1 : 0]))
    const maps = []
    for (const [image, format] of [
      [part.albedo, 'rgba8unorm-srgb'],
      [part.normal, FORMAT],
      [part.orm, FORMAT],
    ])
      maps.push(await this.#uploadMap(image, format))
    const destroy = () => [...vertices, index, material, ...maps].forEach((resource) => resource.destroy())
    return { vertices, index, material, maps, count: part.index.length, destroy }
  }

  // The same as uploadImage, some rows at a time.
  async #uploadMap(image, format) {
    const { texture, levels } = createImage(this.device, image, format)
    for (const level of levels)
      for (let row = 0, rows; row < level.height; row += rows) {
        rows = Math.min(ROWS_AT_ONCE * this.pace.helping, level.height - row)
        await this.pace.spend(rows * level.width * 4 * COST.byte)
        writeRows(this.device, texture, level, row, rows)
      }
    return texture
  }
}

// Laid out like `Card` in encode.wgsl.
function cardUniform(across, heading, directoryWords, depthRadius, firstRow) {
  const data = new ArrayBuffer(32)
  new Uint32Array(data).set([...across, heading, directoryWords, 0, firstRow])
  new Float32Array(data)[4] = depthRadius
  return new Uint8Array(data)
}

// An empty texture with room for mips, and what belongs into them. Missing mips are averaged here,
// which takes time.
function createImage(device, image, format, layers = [image]) {
  const { width, height } = image
  const mipLevelCount = Math.floor(Math.log2(Math.max(width, height))) + 1
  const texture = device.createTexture({
    size: [width, height, layers.length],
    mipLevelCount,
    format,
    usage: TEXTURE_BINDING | COPY_DST,
  })
  const levels = layers.flatMap(({ data, mips }, layer) =>
    [data, ...makeMips({ data, width, height, mips })].slice(0, mipLevelCount).map((texels, mip) => ({
      ...{ texels, mip, layer },
      width: Math.max(1, width >> mip),
      height: Math.max(1, height >> mip),
    })),
  )
  return { texture, levels }
}

function writeRows(device, texture, { texels, mip, layer, width }, row, rows) {
  device.queue.writeTexture(
    { texture, mipLevel: mip, origin: [0, row, layer] },
    texels,
    { offset: row * width * 4, bytesPerRow: width * 4 },
    [width, rows],
  )
}

// Uploads a texture with its mips in one go.
export function uploadImage(device, image, format, layers) {
  const { texture, levels } = createImage(device, image, format, layers)
  for (const level of levels) writeRows(device, texture, level, 0, level.height)
  return texture
}
