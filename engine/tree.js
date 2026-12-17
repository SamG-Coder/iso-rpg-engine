import { bindGroup, createBuffer } from './gpu.js'
import { uploadImage } from './impostor.js'

// Packed in treegen.worker.js. Tint alpha distinguishes leaves from bark.
export const TREE_VERTEX = {
  arrayStride: 32,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'snorm8x4' },
    { shaderLocation: 2, offset: 16, format: 'float32x2' },
    { shaderLocation: 3, offset: 24, format: 'unorm8x4' },
    { shaderLocation: 4, offset: 28, format: 'unorm8x4' },
  ],
}

// Intersect the bark triangles with the cut once per tree. Each crossing
// supplies an edge of the fan closing both the stump and the fallen trunk.
function endGrain({ vertices, index }, height, radius) {
  const stride = TREE_VERTEX.arrayStride / 4
  const rim = []
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * stride
    const b = index[i + 1] * stride
    const c = index[i + 2] * stride
    const below = vertices[a + 1] < height
    if (below === (vertices[b + 1] < height) && below === (vertices[c + 1] < height)) continue
    const edge = []
    for (const [start, end] of [[a, b], [b, c], [c, a]]) {
      const y = vertices[start + 1]
      const other = vertices[end + 1]
      if ((y < height) === (other < height)) continue
      const fraction = (height - y) / (other - y)
      const at = (axis) => vertices[start + axis] * (1 - fraction) + vertices[end + axis] * fraction
      edge.push([at(0), at(2)])
    }
    if (edge.every(([x, z]) => Math.hypot(x, z) <= 2 * radius)) rim.push(...edge)
  }
  if (!rim.length) return null
  const mean = (axis) => rim.reduce((sum, point) => sum + point[axis], 0) / rim.length
  const centre = [mean(0), mean(1)]
  const fan = new Float32Array(rim.length / 2 * 3 * stride)
  let offset = 0
  for (let i = 0; i < rim.length; i += 2) {
    for (const [x, z] of [centre, rim[i], rim[i + 1]]) {
      fan.set([x, height, z, 0, x - centre[0], z - centre[1]], offset)
      offset += stride
    }
  }
  return fan
}

// Only the last species used by the hero occupies GPU memory.
export class TreeMesh {
  parts = []

  constructor(device, pipeline, view, world, sampler) {
    this.device = device
    this.pipeline = pipeline
    this.group = bindGroup(device, pipeline, [view, null, world.heights, sampler, null, null, null, world.instances])
  }

  #upload({ vertices, index, albedo, normal, orm, leaf }) {
    const { device, pipeline } = this
    const vertex = createBuffer(device, vertices, GPUBufferUsage.VERTEX)
    const indices = createBuffer(device, index, GPUBufferUsage.INDEX)
    const format = index instanceof Uint16Array ? 'uint16' : 'uint32'
    const maps = [
      uploadImage(device, albedo, 'rgba8unorm-srgb'),
      uploadImage(device, normal, 'rgba8unorm'),
      uploadImage(device, orm, 'rgba8unorm'),
    ]
    const material = bindGroup(device, pipeline, [null, ...maps], 1)
    const destroy = () => [vertex, indices, ...maps].forEach((resource) => resource.destroy())
    return { vertex, indices, format, material, count: index.length, leaf, destroy }
  }

  draw(pass, tree) {
    if (this.active !== tree) {
      this.cut?.destroy()
      this.cut = null
      this.active = tree
    }
    if (!tree) return
    if (this.source !== tree.moving) {
      for (const part of this.parts) part.destroy()
      this.parts = tree.moving.map((part) => this.#upload(part))
      this.source = tree.moving
    }
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.group)
    for (const part of this.parts) {
      pass.setBindGroup(1, part.material)
      pass.setVertexBuffer(0, part.vertex)
      pass.setIndexBuffer(part.indices, part.format)
      const split = tree.pose.fall > 0 && !part.leaf
      pass.drawIndexed(part.count, split ? 2 : 1)
      if (split) {
        if (this.cut === null) {
          const bark = tree.moving.find((part) => !part.leaf)
          const fan = endGrain(bark, tree.pose.cut / tree.scale, tree.pose.radius / tree.scale)
          this.cut = fan ? createBuffer(this.device, fan, GPUBufferUsage.VERTEX) : undefined
        }
        if (!this.cut) continue
        pass.setVertexBuffer(0, this.cut)
        pass.draw(this.cut.size / TREE_VERTEX.arrayStride, 2, 0, 2)
      }
    }
  }
}
