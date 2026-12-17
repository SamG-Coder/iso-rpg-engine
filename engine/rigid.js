import { VERTEX_BYTES } from './model.js'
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
  #static = []

  // Instanced scenery is stationary. Project a sphere around each local
  // origin and only upload a new list when a building crosses a screen edge.
  placeStatic(mesh, transforms) {
    const data = new Float32Array(mesh.vertices)
    let radius = 0
    let wet = false
    for (let i = 0; i < data.length; i += VERTEX_BYTES / 4) {
      radius = Math.max(radius, Math.hypot(data[i], data[i + 1], data[i + 2]))
      // The finish UV contains (water, optical depth) for a raised basin.
      wet ||= data[i + 6] === 6 && data[i + 7] > 0
    }
    this.#static.push({ mesh, transforms, radius, wet, visible: [] })
  }

  cull(camera, width, height) {
    let wet = false
    for (const group of this.#static) {
      const { radius, transforms, visible } = group
      const next = transforms.filter(({ elements }) => {
        const x = elements[12] - camera.focus[0]
        const y = elements[13] - camera.focus[1]
        const z = elements[14] - camera.focus[2]
        const distance = (axis) => Math.abs(x * axis[0] + y * axis[1] + z * axis[2])
        return distance(camera.right) <= width + radius && distance(camera.up) <= height + radius
      })
      wet ||= group.wet && next.length > 0
      if (visible.length === next.length && next.every((item, i) => item === visible[i])) continue
      group.visible = next
      this.place(group.mesh, next)
    }
    return wet
  }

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
