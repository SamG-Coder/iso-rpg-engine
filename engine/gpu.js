// Thin helpers over WebGPU. Nothing here knows about trees or light.

export async function requestGPU() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw Error('This engine needs a browser with WebGPU')
  const { maxTextureDimension2D, maxBufferSize, maxStorageBufferBindingSize } = adapter.limits
  const device = await adapter.requestDevice({
    requiredFeatures: ['timestamp-query'].filter((feature) => adapter.features.has(feature)),
    requiredLimits: { maxTextureDimension2D, maxBufferSize, maxStorageBufferBindingSize },
  })
  device.addEventListener('uncapturederror', ({ error }) => console.error(error.message))
  return device
}

export function createBuffer(device, data, usage) {
  const buffer = device.createBuffer({
    size: Math.max(32, data.byteLength),
    usage: usage | GPUBufferUsage.COPY_DST,
  })
  try {
    device.queue.writeBuffer(buffer, 0, data)
  } catch (error) {
    buffer.destroy()
    throw error
  }
  return buffer
}

export const storageBuffer = (device, data) => createBuffer(device, data, GPUBufferUsage.STORAGE)
export const uniformBuffer = (device, data) => createBuffer(device, data, GPUBufferUsage.UNIFORM)

export function computePipeline(device, code, constants) {
  const module = device.createShaderModule({ code })
  return device.createComputePipeline({ layout: 'auto', compute: { module, constants } })
}

// Resources are listed in binding order. `null` skips a slot the shader does not use.
export function bindGroup(device, pipeline, resources, group = 0) {
  const entries = resources.flatMap((item, binding) => {
    if (!item) return []
    if (item instanceof GPUBuffer) return { binding, resource: { buffer: item } }
    if (item instanceof GPUTexture) return { binding, resource: item.createView() }
    return { binding, resource: item }
  })
  return device.createBindGroup({ layout: pipeline.getBindGroupLayout(group), entries })
}

// Measures GPU time of a whole frame when the adapter supports it.
export class GPUTimer {
  milliseconds = 0

  constructor(device) {
    if (!device.features.has('timestamp-query')) return
    this.queries = device.createQuerySet({ type: 'timestamp', count: 2 })
    this.resolved = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    })
    this.readback = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
  }

  get begin() {
    return this.queries && { querySet: this.queries, beginningOfPassWriteIndex: 0 }
  }

  get end() {
    return this.queries && { querySet: this.queries, endOfPassWriteIndex: 1 }
  }

  get whole() {
    return this.queries && { ...this.begin, ...this.end }
  }

  resolve(encoder) {
    if (!this.queries || this.readback.mapState !== 'unmapped') return false
    encoder.resolveQuerySet(this.queries, 0, 2, this.resolved, 0)
    encoder.copyBufferToBuffer(this.resolved, 0, this.readback, 0, 16)
    return true
  }

  async read() {
    await this.readback.mapAsync(GPUMapMode.READ)
    const [start, end] = new BigUint64Array(this.readback.getMappedRange())
    this.readback.unmap()
    if (end > start) this.milliseconds += (Number(end - start) / 1e6 - this.milliseconds) * 0.1
  }
}
