// Reads skinned models from .glb files and poses their skeletons. Knows nothing of drawing.

const READERS = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
export const VERTEX_BYTES = 40 // position, normal, colour, hair place, joints, weights

async function readGLB(url) {
  const response = await fetch(url)
  if (!response.ok) throw Error(`${url}: ${response.status}`)
  const bytes = await response.arrayBuffer()
  const header = new DataView(bytes)
  const jsonBytes = header.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonBytes)))
  const binary = 28 + jsonBytes
  const read = (index) => {
    const { bufferView, byteOffset = 0, componentType, count, type } = json.accessors[index]
    const view = json.bufferViews[bufferView]
    const Type = READERS[componentType]
    const start = binary + (view.byteOffset ?? 0) + byteOffset
    const length = count * WIDTHS[type]
    return new Type(bytes.slice(start, start + length * Type.BYTES_PER_ELEMENT))
  }
  return { json, read }
}

// One mesh with its vertices interleaved for the GPU. `jointOf` maps its joints to the skeleton's.
function packMesh({ attributes, indices }, read, jointOf) {
  const [positions, normals, colours, joints, weights] = ['POSITION', 'NORMAL', 'COLOR_0', 'JOINTS_0', 'WEIGHTS_0'].map((name) =>
    read(attributes[name]),
  )
  const places = attributes.TEXCOORD_0 === undefined ? null : read(attributes.TEXCOORD_0)
  const count = positions.length / 3
  const vertices = new ArrayBuffer(count * VERTEX_BYTES)
  const [floats, shorts, signed, unsigned] = [Float32Array, Uint16Array, Int8Array, Uint8Array].map((Type) => new Type(vertices))
  const colourScale = colours instanceof Float32Array ? 65535 : 1
  for (let i = 0; i < count; i++) {
    const at = i * VERTEX_BYTES
    for (let k = 0; k < 3; k++) {
      floats[at / 4 + k] = positions[i * 3 + k]
      signed[at + 12 + k] = Math.round(normals[i * 3 + k] * 127)
    }
    for (let k = 0; k < 4; k++) {
      shorts[at / 2 + 8 + k] = colours[i * 4 + k] * colourScale
      unsigned[at + 32 + k] = jointOf[joints[i * 4 + k]]
      unsigned[at + 36 + k] = Math.round(weights[i * 4 + k] * 255)
    }
    floats[at / 4 + 6] = places ? places[i * 2] : 0
    floats[at / 4 + 7] = places ? 1 - places[i * 2 + 1] : 0
  }
  return { vertices, indices: Uint32Array.from(read(indices)) }
}

// Returns { skeleton, meshes: {name: mesh} }. Clothes are read with the skeleton of their wearer.
export async function loadModel(url, skeleton) {
  const { json, read } = await readGLB(url)
  const skin = json.skins[0]
  skeleton ??= new Skeleton(json, read)
  const jointOf = skin.joints.map((node) => skeleton.names.indexOf(json.nodes[node].name))
  const meshes = {}
  for (const { mesh, name } of json.nodes) if (mesh !== undefined) meshes[name] = packMesh(json.meshes[mesh].primitives[0], read, jointOf)
  return { skeleton, meshes }
}

// --- Skeleton -------------------------------------------------------------

export class Skeleton {
  constructor(json, read) {
    const skin = json.skins[0]
    const nodes = skin.joints.map((index) => json.nodes[index])
    const parents = skin.joints.map((index) => skin.joints.findIndex((other) => json.nodes[other].children?.includes(index)))
    // Parents come before their children, so one pass poses the whole skeleton.
    const order = []
    while (order.length < nodes.length)
      nodes.forEach((_, i) => {
        if (!order.includes(i) && (parents[i] < 0 || order.includes(parents[i]))) order.push(i)
      })
    const unbind = read(skin.inverseBindMatrices)
    this.names = order.map((i) => nodes[i].name)
    this.parents = order.map((i) => order.indexOf(parents[i]))
    this.rest = order.map((i) => ({ translation: nodes[i].translation ?? [0, 0, 0], rotation: nodes[i].rotation ?? [0, 0, 0, 1] }))
    this.unbind = order.map((i) => unbind.slice(i * 16, i * 16 + 16))
    this.clips = Object.fromEntries((json.animations ?? []).map((clip) => [clip.name, this.#readClip(clip, json, read)]))
  }

  #readClip({ channels, samplers }, json, read) {
    const tracks = channels
      .filter(({ target }) => target.path !== 'scale')
      .map(({ sampler, target }) => ({
        joint: this.names.indexOf(json.nodes[target.node].name),
        path: target.path,
        times: read(samplers[sampler].input),
        values: read(samplers[sampler].output),
      }))
    // q and -q represent the same orientation. Keep adjacent keys in the same hemisphere
    // so linear sampling takes the short arc and never passes through a zero quaternion.
    for (const { path, values } of tracks) {
      if (path !== 'rotation') continue
      for (let i = 4; i < values.length; i += 4) {
        const previous = values.subarray(i - 4, i)
        const current = values.subarray(i, i + 4)
        if (dot(previous, current) < 0) {
          for (let k = 0; k < 4; k++) current[k] = -current[k]
        }
      }
    }
    return { seconds: Math.max(...tracks.map(({ times }) => times.at(-1))), tracks }
  }

  // Blends clips into joint matrices for the GPU. `layers` lists { clip, phase, weight } with phases
  // from 0 to 1. `place` is the matrix that puts the model into the world.
  pose(layers, place) {
    const active = layers.filter(({ weight }) => weight > 0.001)
    const local = this.rest.map(({ translation, rotation }) => ({ translation: [...translation], rotation: [...rotation] }))
    let total = 0
    for (const { clip, phase, weight } of active) {
      total += weight
      const { seconds, tracks } = this.clips[clip]
      for (const { joint, path, times, values } of tracks) {
        const value = sampleTrack(times, values, (phase - Math.floor(phase)) * seconds, path === 'rotation' ? 4 : 3)
        const target = local[joint][path]
        // The first layer replaces the rest pose, later ones are mixed in by their share.
        const share = weight / total
        const near = path === 'rotation' && dot(target, value) < 0 ? -1 : 1
        for (let k = 0; k < value.length; k++) target[k] += (value[k] * near - target[k]) * share
      }
    }
    const world = []
    const matrices = new Float32Array(this.names.length * 16)
    local.forEach(({ translation, rotation }, i) => {
      const own = compose(translation, normalised(rotation))
      world[i] = multiply(this.parents[i] < 0 ? place : world[this.parents[i]], own)
      matrices.set(multiply(world[i], this.unbind[i]), i * 16)
    })
    return matrices
  }
}

function sampleTrack(times, values, time, width) {
  let low = 0
  let high = times.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (times[middle] <= time) low = middle
    else high = middle
  }
  const share = high > low ? Math.min(1, Math.max(0, (time - times[low]) / (times[high] - times[low]))) : 0
  const result = []
  for (let k = 0; k < width; k++) result.push(values[low * width + k] * (1 - share) + values[high * width + k] * share)
  return result
}

// --- Matrices, column by column -------------------------------------------

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0)

function normalised(q) {
  const length = Math.hypot(...q)
  return q.map((value) => value / length)
}

export function compose([tx, ty, tz], [x, y, z, w]) {
  return [
    ...[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0],
    ...[2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0],
    ...[2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0],
    ...[tx, ty, tz, 1],
  ]
}

function multiply(a, b) {
  const result = new Array(16)
  for (let column = 0; column < 4; column++)
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k]
      result[column * 4 + row] = sum
    }
  return result
}
