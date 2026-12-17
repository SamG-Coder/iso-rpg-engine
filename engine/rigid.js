import { bindGroup, createBuffer } from './gpu.js'

export const TRANSFORMS = {
  arrayStride: 64,
  stepMode: 'instance',
  attributes: [0, 1, 2, 3].map((i) => ({ shaderLocation: i + 6, offset: i * 16, format: 'float32x4' })),
}

// Small rigid objects share the terrain pass and one transform buffer per
// mesh. They need neither a skeleton nor a private lighting tile.
export class RigidBatch {
  #groups = new Map()

  constructor(device, pipeline, view) {
    this.device = device
    this.pipeline = pipeline
    this.view = bindGroup(device, pipeline, [view])
  }

  place(mesh, transforms) {
    const { device } = this
    let group = this.#groups.get(mesh)
    if (!group) {
      if (!transforms.length) return
      group = {
        vertices: createBuffer(device, mesh.vertices, GPUBufferUsage.VERTEX),
        indices: createBuffer(device, mesh.indices, GPUBufferUsage.INDEX),
      }
      this.#groups.set(mesh, group)
    }
    group.count = transforms.length
    if (!group.count) return
    if (!group.data || group.data.length < 16 * group.count) {
      group.buffer?.destroy()
      // Double capacity on growth so dropping another pile rarely reallocates.
      const capacity = Math.max(group.count, (group.data?.length ?? 0) / 16 * 2)
      group.data = new Float32Array(16 * capacity)
      group.buffer = device.createBuffer({
        size: group.data.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      })
    }
    transforms.forEach((matrix, i) => matrix.toArray(group.data, i * 16))
    device.queue.writeBuffer(group.buffer, 0, group.data, 0, group.count * 16)
  }

  draw(pass) {
    for (const [mesh, group] of this.#groups) {
      if (!group.count) continue
      pass.setPipeline(this.pipeline)
      pass.setBindGroup(0, this.view)
      pass.setVertexBuffer(0, group.vertices)
      pass.setVertexBuffer(1, group.buffer)
      pass.setIndexBuffer(group.indices, 'uint32')
      pass.drawIndexed(mesh.indices.length, group.count)
    }
  }
}
