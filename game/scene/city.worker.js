// The street meshes are drawn directly. Rays use the same mesh library at
// coarser resolution, once per design regardless of the number of houses.
import { loadModel, VERTEX_BYTES } from '../../engine/model.js'
import { meshBounds, voxelize } from '../../engine/voxelize.js'
import url from '../assets/city/goldacre.glb?url'

function brickFor({ vertices, indices }) {
  const count = vertices.byteLength / VERTEX_BYTES
  const floats = new Float32Array(vertices)
  const shorts = new Uint16Array(vertices)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) {
      positions[i * 3 + c] = floats[i * VERTEX_BYTES / 4 + c]
      colors[i * 3 + c] = shorts[(i * VERTEX_BYTES + 16) / 2 + c] / 65535
    }
  }
  const albedo = { data: new Uint8Array(4).fill(255), width: 1, height: 1 }
  const parts = [{ positions, colors, index: indices, uvs: new Float32Array(count * 2), albedo }]
  return voxelize(parts, meshBounds(parts), 80)
}

onmessage = async () => {
  try {
    const { meshes } = await loadModel(url)
    const bricks = {}
    for (const [name, mesh] of Object.entries(meshes)) {
      if (name !== 'Street' && name !== 'Forum') bricks[name] = brickFor(mesh)
    }
    const buffers = Object.values(meshes).flatMap(({ vertices, indices }) => [vertices, indices.buffer])
    for (const { voxels, directory, filled } of Object.values(bricks)) {
      buffers.push(voxels.buffer, directory.buffer, filled.buffer)
    }
    postMessage({ meshes, bricks }, buffers)
  } catch (error) {
    postMessage({ error: error.message })
  }
}
