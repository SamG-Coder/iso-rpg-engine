// Smart impostors. The camera sees a pixel-exact card for each of its headings,
// with albedo, normal, depth and leaf mask. Rays see the voxel brick (bricks.js).
import { HEADINGS, dot, viewBasis } from './camera.js'
import { bindGroup, computePipeline, createBuffer, uniformBuffer } from './gpu.js'
import captureCode from './shaders/capture.wgsl?raw'
import downsampleCode from './shaders/downsample.wgsl?raw'

const FORMAT = 'rgba8unorm'
const SUPERSAMPLE = 2
const { TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT, COPY_DST } = GPUTextureUsage

export class ImpostorBaker {
  constructor(device, { texelsPerMetre = 96, maxCardSize = 2048 } = {}) {
    this.device = device
    this.texelsPerMetre = texelsPerMetre
    this.maxCardSize = maxCardSize
    this.sampler = device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 8,
    })
    const module = device.createShaderModule({ code: captureCode })
    const attribute = (shaderLocation, size) => ({
      arrayStride: size * 4,
      attributes: [{ shaderLocation, offset: 0, format: `float32x${size}` }],
    })
    this.capture = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, buffers: [attribute(0, 3), attribute(1, 3), attribute(2, 2), attribute(3, 3)] },
      fragment: { module, targets: [{ format: FORMAT }, { format: FORMAT }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    })
    this.downsample = computePipeline(device, downsampleCode)
  }

  bake(parts) {
    const { device } = this
    const views = Array.from({ length: HEADINGS }, (_, heading) => viewBasis(heading))
    const { rect, depthRadius } = cardFrame(parts, views)
    const extent = [rect[2] - rect[0], rect[3] - rect[1]]
    const texelsPerMetre = Math.min(this.texelsPerMetre, this.maxCardSize / Math.max(...extent))
    // Whole multiples of 16 keep the first mips aligned.
    const size = extent.map((metres) => Math.ceil((metres * texelsPerMetre) / 16) * 16)
    rect[2] = rect[0] + size[0] / texelsPerMetre
    rect[3] = rect[1] + size[1] / texelsPerMetre

    const mipLevelCount = Math.floor(Math.log2(Math.min(...size)))
    const [colour, surface] = [0, 1].map(() =>
      device.createTexture({
        size: [...size, HEADINGS],
        mipLevelCount,
        format: FORMAT,
        usage: TEXTURE_BINDING | STORAGE_BINDING,
      }),
    )
    const [fineColour, fineSurface, depth] = [FORMAT, FORMAT, 'depth32float'].map((format) =>
      device.createTexture({
        size: size.map((length) => length * SUPERSAMPLE),
        format,
        usage: RENDER_ATTACHMENT | TEXTURE_BINDING,
      }),
    )
    const meshes = parts.map((part) => this.upload(part))

    views.forEach((view, layer) => {
      const encoder = device.createCommandEncoder()
      const frame = uniformBuffer(
        device,
        new Float32Array([...view.right, depthRadius, ...view.up, 0, ...view.toEye, 0, ...rect]),
      )
      const pass = encoder.beginRenderPass({
        colorAttachments: [fineColour, fineSurface].map((texture) => ({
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
        pass.setBindGroup(0, bindGroup(device, this.capture, [frame, mesh.material, this.sampler, ...mesh.maps]))
        mesh.vertices.forEach((buffer, slot) => pass.setVertexBuffer(slot, buffer))
        pass.setIndexBuffer(mesh.index, 'uint32')
        pass.drawIndexed(mesh.count)
      }
      pass.end()

      const level = (texture, baseMipLevel) =>
        texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel, mipLevelCount: 1 })
      let source = [fineColour.createView(), fineSurface.createView()]
      for (let mip = 0; mip < mipLevelCount; mip++) {
        const target = [level(colour, mip), level(surface, mip)]
        this.reduce(encoder, source, target, size.map((length) => length >> mip))
        source = target
      }
      device.queue.submit([encoder.finish()])
      frame.destroy()
    })

    for (const texture of [fineColour, fineSurface, depth]) texture.destroy()
    for (const mesh of meshes) mesh.destroy()
    return { colour, surface, rect, depthRadius, texelsPerMetre, mipLevelCount, bytes: cardBytes(size) }
  }

  reduce(encoder, source, target, [width, height]) {
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.downsample)
    pass.setBindGroup(0, bindGroup(this.device, this.downsample, [...source, ...target]))
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8))
    pass.end()
  }

  upload(part) {
    const { device } = this
    const vertices = [part.positions, part.normals, part.uvs, part.colors].map((data) =>
      createBuffer(device, data, GPUBufferUsage.VERTEX),
    )
    const index = createBuffer(device, part.index, GPUBufferUsage.INDEX)
    const material = uniformBuffer(device, new Float32Array([part.leaf ? 1 : 0]))
    const maps = [
      uploadImage(device, part.albedo, 'rgba8unorm-srgb'),
      uploadImage(device, part.normal, FORMAT),
      uploadImage(device, part.orm, FORMAT),
    ]
    const destroy = () => [...vertices, index, material, ...maps].forEach((resource) => resource.destroy())
    return { vertices, index, material, maps, count: part.index.length, destroy }
  }
}

const cardBytes = ([width, height]) => Math.round(width * height * HEADINGS * 8 * (4 / 3))

// The smallest card, in metres around the model origin, that fits every heading.
function cardFrame(parts, views) {
  const rect = [Infinity, Infinity, -Infinity, -Infinity]
  let depthRadius = 0
  for (const { positions } of parts)
    for (let i = 0; i < positions.length; i += 3) {
      const point = [positions[i], positions[i + 1], positions[i + 2]]
      for (const { right, up, toEye } of views) {
        const [x, y] = [dot(point, right), dot(point, up)]
        if (x < rect[0]) rect[0] = x
        if (y < rect[1]) rect[1] = y
        if (x > rect[2]) rect[2] = x
        if (y > rect[3]) rect[3] = y
        depthRadius = Math.max(depthRadius, Math.abs(dot(point, toEye)))
      }
    }
  return { rect, depthRadius: depthRadius * 1.01 }
}

// Uploads a texture, using the supplied mips or box-filtering the rest on the CPU.
export function uploadImage(device, image, format, layers = [image]) {
  const { width, height } = image
  const mipLevelCount = Math.floor(Math.log2(Math.max(width, height))) + 1
  const texture = device.createTexture({
    size: [width, height, layers.length],
    mipLevelCount,
    format,
    usage: TEXTURE_BINDING | COPY_DST,
  })
  layers.forEach(({ data, mips = [] }, layer) => {
    let level = data
    for (let mip = 0; mip < mipLevelCount; mip++) {
      const [w, h] = [Math.max(1, width >> mip), Math.max(1, height >> mip)]
      if (mip) level = mips[mip - 1] ?? halve(level, w, h)
      device.queue.writeTexture(
        { texture, mipLevel: mip, origin: [0, 0, layer] },
        level,
        { bytesPerRow: w * 4 },
        [w, h],
      )
    }
  })
  return texture
}

function halve(source, width, height) {
  const target = new Uint8Array(width * height * 4)
  const stride = width * 8
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width * 4; x++) {
      const from = y * 2 * stride + (x >> 2) * 8 + (x & 3)
      target[y * width * 4 + x] =
        (source[from] + source[from + 4] + source[from + stride] + source[from + stride + 4] + 2) >> 2
    }
  return target
}
