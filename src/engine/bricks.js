// Stacks every species' voxel brick into one 3D texture, so a ray needs a single binding.

export function createBrickAtlas(device, bricks) {
  const side = (axis) => Math.max(1, ...bricks.map(({ dims }) => dims[axis]))
  const depth = bricks.reduce((total, { dims }) => total + dims[2], 0)
  const texture = device.createTexture({
    size: [side(0), side(1), Math.max(1, depth)],
    dimension: '3d',
    format: 'rgba8uint',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  let z = 0
  const offsets = bricks.map(({ dims, texels }) => {
    const layout = { bytesPerRow: dims[0] * 4, rowsPerImage: dims[1] }
    device.queue.writeTexture({ texture, origin: [0, 0, z] }, texels, layout, dims)
    z += dims[2]
    return z - dims[2]
  })
  return { texture, offsets }
}
