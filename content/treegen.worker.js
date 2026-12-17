// Grows TreeGen recipes off the main thread and hands back plain typed arrays.
import { createTree, createMeshLOD, createGrassTile, groundSettings, generateGroundMaps } from 'threejs-tree-gen'
import { cardFrame } from '../engine/cardframe.js'
import { makeMips } from '../engine/mips.js'
import { meshBounds, voxelize } from '../engine/voxelize.js'

// Made fresh each time, because posting a result gives its buffers away.
const plain = (...rgba) => ({ data: Uint8Array.from(rgba), width: 1, height: 1 })

function image(texture, fallback) {
  if (!texture) return fallback
  const { data, width, height } = texture.image
  // Foliage ships its own mips, which keep thin needles from dissolving.
  const mips = texture.mipmaps.slice(1).map((mip) => mip.data)
  return { data, width, height, mips: makeMips({ data, width, height, mips }) }
}

function part(geometry, leaf, maps = {}) {
  const { position, normal, uv, color } = geometry.attributes
  return {
    leaf,
    positions: position.array,
    normals: normal.array,
    uvs: uv.array,
    colors: color.array,
    index: Uint32Array.from(geometry.index.array),
    albedo: image(maps.albedo, plain(255, 255, 255, 255)),
    normal: image(maps.normal, plain(128, 128, 255, 255)),
    orm: image(maps.orm, plain(255, 220, 0, 255)),
  }
}

// Share the smaller levels of the capture maps. Only one tree needs these
// textures on the GPU, while the hero is working on it.
function smaller(map, limit) {
  const skip = Math.ceil(Math.log2(Math.max(map.width, map.height) / limit))
  if (skip <= 0) return map
  return {
    width: Math.max(1, map.width >> skip), height: Math.max(1, map.height >> skip),
    data: map.mips[skip - 1], mips: map.mips.slice(skip),
  }
}

// TreeGen preserves branch attachments and leaf weights when reducing
// the mesh. Pack the retained vertices for tree.js here in the worker.
function movingPart({ attributes, index }, material) {
  const { position, normal, color, uv, wind } = attributes
  const vertices = new Float32Array(position.count * 8)
  const bytes = new Uint8Array(vertices.buffer)
  for (let i = 0; i < position.count; i++) {
    const at = i * 8
    for (let j = 0; j < 3; j++) {
      vertices[at + j] = position.array[i * 3 + j]
      bytes[at * 4 + 12 + j] = Math.round(127 * normal.array[i * 3 + j])
      bytes[at * 4 + 24 + j] = Math.round(255 * Math.min(1, color.array[i * 3 + j]))
    }
    vertices[at + 4] = uv.array[i * 2]
    vertices[at + 5] = uv.array[i * 2 + 1]
    bytes[at * 4 + 27] = material.leaf ? 255 : 0
    if (wind) bytes.set(wind.array.subarray(i * 4, i * 4 + 4), at * 4 + 28)
  }
  // WebGPU buffer writes must cover whole words, even for an odd triangle count.
  const indices = index.array.byteLength % 4 ? Uint32Array.from(index.array) : index.array
  return {
    vertices, index: indices, leaf: material.leaf,
    albedo: smaller(material.albedo, 512),
    normal: smaller(material.normal, 256),
    orm: smaller(material.orm, 128),
  }
}

const jobs = {
  plant(recipe, animated) {
    const tree = createTree(recipe)
    const scenery = tree.parameters.asset === 'nature'
    const parts = tree.children
      .filter((mesh) => mesh.geometry.index.count)
      .map((mesh) => part(mesh.geometry, mesh.name === 'leaf' && !scenery, tree.maps[mesh.name]))
    if (animated) {
      const reduced = createMeshLOD(tree, 0.14)
      for (const mesh of reduced.children) {
        if (!mesh.geometry.index.count) continue
        const source = parts.find((part) => part.leaf === (mesh.name === 'leaf'))
        source.moving = movingPart(mesh.geometry, source)
      }
      reduced.dispose()
    }
    return parts
  },
  grass(recipe) {
    const blades = createGrassTile(recipe, 64).children.find((mesh) => mesh.name === 'Grass')
    return [roundTile(part(blades.geometry, true), recipe.size / 2)]
  },
}

// Thins the blades toward the rim, so overlapping tiles show no square edges.
function roundTile(tile, radius) {
  const { positions, uvs, index } = tile
  const count = positions.length / 3
  const kept = new Uint8Array(count)
  let keep = false
  let blade = 0
  for (let i = 0; i < count; i++) {
    const atRoot = uvs[i * 2 + 1] === 0
    if (atRoot && (i === 0 || uvs[i * 2 - 1] > 0)) {
      // The first vertex of a blade decides for all of it.
      const distance = Math.hypot(positions[i * 3], positions[i * 3 + 2]) / radius
      keep = distance < 0.55 + 0.45 * ((++blade * 0.6180339887) % 1)
    }
    kept[i] = keep ? 1 : 0
  }
  return { ...tile, index: index.filter((_, i) => kept[index[i - (i % 3)]]) }
}

function buildModel({ kind, recipe, animated }) {
  const { light, ...form } = recipe
  const parts = jobs[kind](form, animated)
  return {
    parts,
    frame: cardFrame(parts),
    brick: light || kind === 'grass' ? null : voxelize(parts, meshBounds(parts)),
  }
}

function buildGround({ recipe, size }) {
  const maps = generateGroundMaps(groundSettings(recipe), size)
  const [albedo, normal, orm] = [maps.albedo, maps.normal, maps.orm].map((map) => map.image.data)
  // Pack relief into the spare albedo channel. It sharpens the blend between layers.
  for (let i = 3; i < albedo.length; i += 4) albedo[i] = orm[i]
  const mipsOf = (data) => makeMips({ data, width: size, height: size })
  return { albedo, normal, size, albedoMips: mipsOf(albedo), normalMips: mipsOf(normal) }
}

function buffers(value, found = new Set()) {
  if (ArrayBuffer.isView(value)) found.add(value.buffer)
  else if (value && typeof value === 'object') for (const child of Object.values(value)) buffers(child, found)
  return found
}

onmessage = ({ data: job }) => {
  const result = job.kind === 'ground' ? buildGround(job) : buildModel(job)
  postMessage(result, [...buffers(result)])
}
