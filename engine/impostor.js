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

export class ImpostorBaker {
  constructor(device) {
    this.device = device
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

  // `frame` comes from cardframe.js. `pause` is awaited between pieces of work, so that a game can
  // go on drawing frames. Returns a card for each of the wanted densities in texels per metre: its
  // tiles, see tile.wgsl, and its measures.
  async bake(parts, frame, densities = [TEXELS_PER_METRE], pause = () => {}) {
    await this.ready
    const meshes = []
    for (const part of parts) meshes.push(await this.upload(part, pause))
    const cards = []
    for (const density of densities) cards.push(await this.#bakeCard(meshes, frame, density, pause))
    for (const mesh of meshes) mesh.destroy()
    return cards
  }

  async #bakeCard(meshes, frame, density, pause) {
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
      const encoder = device.createCommandEncoder()
      const { right, up, toEye } = viewBasis(heading)
      const view = uniformBuffer(device, new Float32Array([...right, depthRadius, ...up, 0, ...toEye, 0, ...rect]))
      this.draw(encoder, meshes, view, { colour, surface, depth })
      const card = uniformBuffer(device, cardUniform(across, heading, directoryWords, depthRadius * texelsPerMetre))
      const pass = encoder.beginComputePass()
      pass.setPipeline(this.encode)
      pass.setBindGroup(0, bindGroup(device, this.encode, [card, colour, surface, directory, tiles]))
      pass.dispatchWorkgroups(...across)
      pass.end()
      if (heading === HEADINGS - 1) encoder.copyBufferToBuffer(tiles, 0, used, 0, 4)
      device.queue.submit([encoder.finish()])
      for (const uniforms of [view, card]) uniforms.destroy()
      await pause()
    }

    // Only now is it known how much was written.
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

  draw(encoder, meshes, view, { colour, surface, depth }) {
    const pass = encoder.beginRenderPass({
      colorAttachments: [colour, surface].map((texture) => ({
        view: texture.createView(),
        loadOp: 'clear',
        storeOp: 'store',
      })),
      depthStencilAttachment: {
        view: depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    })
    pass.setPipeline(this.capture)
    for (const mesh of meshes) {
      pass.setBindGroup(0, bindGroup(this.device, this.capture, [view, mesh.material, this.sampler, ...mesh.maps]))
      mesh.vertices.forEach((vertices, slot) => pass.setVertexBuffer(slot, vertices))
      pass.setIndexBuffer(mesh.index, 'uint32')
      pass.drawIndexed(mesh.count)
    }
    pass.end()
  }

  async upload(part, pause) {
    const { device } = this
    const vertices = [part.positions, part.normals, part.uvs, part.colors].map((data) =>
      createBuffer(device, data, GPUBufferUsage.VERTEX),
    )
    const index = createBuffer(device, part.index, GPUBufferUsage.INDEX)
    const material = uniformBuffer(device, new Float32Array([part.leaf ? 1 : 0]))
    const maps = []
    for (const [image, format] of [
      [part.albedo, 'rgba8unorm-srgb'],
      [part.normal, FORMAT],
      [part.orm, FORMAT],
    ]) {
      maps.push(uploadImage(device, image, format))
      await pause()
    }
    const destroy = () => [...vertices, index, material, ...maps].forEach((resource) => resource.destroy())
    return { vertices, index, material, maps, count: part.index.length, destroy }
  }
}

// Laid out like `Card` in encode.wgsl.
function cardUniform(across, heading, directoryWords, depthRadius) {
  const data = new ArrayBuffer(32)
  new Uint32Array(data).set([...across, heading, directoryWords])
  new Float32Array(data)[4] = depthRadius
  return new Uint8Array(data)
}

// Uploads a texture with its mips. Missing ones are averaged here, which takes time.
export function uploadImage(device, image, format, layers = [image]) {
  const { width, height } = image
  const mipLevelCount = Math.floor(Math.log2(Math.max(width, height))) + 1
  const texture = device.createTexture({
    size: [width, height, layers.length],
    mipLevelCount,
    format,
    usage: TEXTURE_BINDING | COPY_DST,
  })
  layers.forEach(({ data, mips }, layer) => {
    const levels = [data, ...makeMips({ data, width, height, mips })]
    for (let mip = 0; mip < mipLevelCount; mip++) {
      const [w, h] = [Math.max(1, width >> mip), Math.max(1, height >> mip)]
      device.queue.writeTexture(
        { texture, mipLevel: mip, origin: [0, 0, layer] },
        levels[mip],
        { bytesPerRow: w * 4 },
        [w, h],
      )
    }
  })
  return texture
}
