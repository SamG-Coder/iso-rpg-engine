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
  const [positions, normals, colours, joints, weights] = ['POSITION', 'NORMAL', 'COLOR_0', 'JOINTS_0', 'WEIGHTS_0'].map(
    (name) => read(attributes[name]),
  )
  const places = attributes.TEXCOORD_0 === undefined ? null : read(attributes.TEXCOORD_0)
  const count = positions.length / 3
  const vertices = new ArrayBuffer(count * VERTEX_BYTES)
  const [floats, shorts, signed, unsigned] = [Float32Array, Uint16Array, Int8Array, Uint8Array].map(
    (Type) => new Type(vertices),
  )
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

// A copy of a mesh with its points moved. `move` gets each one as [x, y, z] and changes it.
export function reshape({ vertices, indices }, move) {
  const copy = vertices.slice(0)
  const floats = new Float32Array(copy)
  const step = VERTEX_BYTES / 4
  const point = [0, 0, 0]
  for (let at = 0; at < floats.length; at += step) {
    for (let k = 0; k < 3; k++) point[k] = floats[at + k]
    move(point)
    floats.set(point, at)
  }
  return { vertices: copy, indices }
}

// Returns { skeleton, meshes: {name: mesh} }. Clothes are read with the skeleton of their wearer.
export async function loadModel(url, skeleton) {
  const { json, read } = await readGLB(url)
  const skin = json.skins[0]
  skeleton ??= new Skeleton(json, read)
  const jointOf = skin.joints.map((node) => skeleton.names.indexOf(json.nodes[node].name))
  const meshes = {}
  for (const { mesh, name } of json.nodes)
    if (mesh !== undefined) meshes[name] = packMesh(json.meshes[mesh].primitives[0], read, jointOf)
  return { skeleton, meshes }
}

// --- Skeleton -------------------------------------------------------------

export class Skeleton {
  constructor(json, read) {
    const skin = json.skins[0]
    const nodes = skin.joints.map((index) => json.nodes[index])
    const parents = skin.joints.map((index) =>
      skin.joints.findIndex((other) => json.nodes[other].children?.includes(index)),
    )
    // Parents come before their children, so one pass poses the whole skeleton.
    const order = []
    while (order.length < nodes.length)
      nodes.forEach((_, i) => {
        if (!order.includes(i) && (parents[i] < 0 || order.includes(parents[i]))) order.push(i)
      })
    const unbind = read(skin.inverseBindMatrices)
    this.names = order.map((i) => nodes[i].name)
    this.parents = order.map((i) => order.indexOf(parents[i]))
    this.rest = {
      translation: Float32Array.from(order.flatMap((i) => nodes[i].translation ?? [0, 0, 0])),
      rotation: Float32Array.from(order.flatMap((i) => nodes[i].rotation ?? [0, 0, 0, 1])),
    }
    // Filled anew for every pose, so that none has to be thrown away.
    this.local = { translation: this.rest.translation.slice(), rotation: this.rest.rotation.slice() }
    this.world = new Float32Array(order.length * 16)
    this.matrices = new Float32Array(order.length * 16)
    this.unbind = Float32Array.from(order.flatMap((i) => [...unbind.subarray(i * 16, i * 16 + 16)]))
    this.usual = this.sizesFor()
    this.clips = Object.fromEntries(
      (json.animations ?? []).map((clip) => [clip.name, this.#readClip(clip, json, read)]),
    )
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
        let likeness = 0
        for (let k = 0; k < 4; k++) likeness += values[i - 4 + k] * values[i + k]
        if (likeness < 0) for (let k = 0; k < 4; k++) values[i + k] = -values[i + k]
      }
    }
    return { seconds: Math.max(...tracks.map(({ times }) => times.at(-1))), tracks }
  }

  // Blends clips into joint matrices for the GPU. `layers` lists { clip, phase, weight } with phases
  // from 0 to 1. `place` is the matrix that puts the model into the world, `sizes` comes from
  // sizesFor(). The same array is returned every time.
  pose(layers, place, sizes = this.usual) {
    const { local, world, matrices } = this
    local.translation.set(this.rest.translation)
    local.rotation.set(this.rest.rotation)
    let total = 0
    for (const { clip, phase, weight } of layers) {
      if (weight < 0.001) continue
      total += weight
      const { seconds, tracks } = this.clips[clip]
      // The first layer replaces the rest pose, later ones are mixed in by their share.
      for (const track of tracks)
        mixTrack(local[track.path], track, (phase - Math.floor(phase)) * seconds, weight / total)
    }
    for (let i = 0; i < this.names.length; i++) {
      const parent = this.parents[i]
      // A joint sits where the bone before it ends. The root stands as high as the legs are long.
      const t = local.translation
      const wide = parent < 0 ? 1 : sizes.width[parent]
      const long = parent < 0 ? sizes.legs : sizes.length[parent]
      t[i * 3] *= wide
      t[i * 3 + 1] *= long
      t[i * 3 + 2] *= wide
      if (parent < 0) t[i * 3 + 1] += sizes.lift
      compose(matrices, i * 16, t, i * 3, local.rotation, i * 4)
      multiply(world, i * 16, parent < 0 ? place : world, Math.max(0, parent) * 16, matrices, i * 16)
    }
    for (let i = 0; i < this.names.length; i++) {
      stretch(world, i * 16, sizes.width[i], sizes.length[i])
      multiply(matrices, i * 16, world, i * 16, this.unbind, i * 16)
    }
    return matrices
  }

  // Turns proportions into a length and a width for every bone, all relative to the model:
  // { legs, torso, arms, head, shoulders, girth, limbs }. Feet stay on the ground, because the hips
  // rise and sink with the length of the legs.
  sizesFor({ legs = 1, torso = 1, arms = 1, head = 1, shoulders = 1, girth = 1, limbs = 1 } = {}) {
    const kinds = [
      [/^(hips|spine|chest)/, torso, girth],
      [/^shoulder/, shoulders, torso],
      [/^(upperarm|forearm)/, arms, limbs],
      [/^(hand|fingers|tips)/, arms, arms],
      [/^neck/, torso, limbs],
      [/^head/, head, head],
      [/^(thigh|shin)/, legs, limbs],
      [/^(foot|toe)/, legs, legs],
    ]
    const found = this.names.map((name) => kinds.find(([pattern]) => pattern.test(name)))
    const thigh = this.rest.translation[this.names.indexOf('thigh.L') * 3 + 1]
    return {
      length: Float32Array.from(found, ([, long]) => long),
      width: Float32Array.from(found, ([, , wide]) => wide),
      legs,
      lift: (legs - torso) * thigh, // thighs hang from the hips, which belong to the torso
    }
  }
}

const sampled = new Float32Array(4)

// Moves the values of one joint toward what a track says at a time.
function mixTrack(target, { joint, path, times, values }, time, share) {
  let low = 0
  let high = times.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (times[middle] <= time) low = middle
    else high = middle
  }
  const between = high > low ? Math.min(1, Math.max(0, (time - times[low]) / (times[high] - times[low]))) : 0
  const width = path === 'rotation' ? 4 : 3
  const start = joint * width
  let likeness = 0
  for (let k = 0; k < width; k++) {
    sampled[k] = values[low * width + k] * (1 - between) + values[high * width + k] * between
    likeness += target[start + k] * sampled[k]
  }
  // A rotation and its negative mean the same, so the nearer one is taken.
  const sign = path === 'rotation' && likeness < 0 ? -1 : 1
  for (let k = 0; k < width; k++) target[start + k] += (sampled[k] * sign - target[start + k]) * share
}

// --- Matrices, column by column, written into `out` from `at` on -----------

// From a translation and a rotation, which need not have length one.
export function compose(out, at, translation, t, rotation, r) {
  const x = rotation[r]
  const y = rotation[r + 1]
  const z = rotation[r + 2]
  const w = rotation[r + 3]
  const s = 2 / (x * x + y * y + z * z + w * w)
  out[at] = 1 - s * (y * y + z * z)
  out[at + 1] = s * (x * y + z * w)
  out[at + 2] = s * (x * z - y * w)
  out[at + 3] = 0
  out[at + 4] = s * (x * y - z * w)
  out[at + 5] = 1 - s * (x * x + z * z)
  out[at + 6] = s * (y * z + x * w)
  out[at + 7] = 0
  out[at + 8] = s * (x * z + y * w)
  out[at + 9] = s * (y * z - x * w)
  out[at + 10] = 1 - s * (x * x + y * y)
  out[at + 11] = 0
  for (let k = 0; k < 3; k++) out[at + 12 + k] = translation[t + k]
  out[at + 15] = 1
}

// Makes a bone longer and wider. Children are placed before this, so they do not inherit it.
function stretch(out, at, wide, long) {
  for (let k = 0; k < 3; k++) {
    out[at + k] *= wide
    out[at + 4 + k] *= long
    out[at + 8 + k] *= wide
  }
}

// `out` must not overlap the two that are multiplied.
function multiply(out, at, a, atA, b, atB) {
  for (let column = 0; column < 16; column += 4)
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[atA + k * 4 + row] * b[atB + column + k]
      out[at + column + row] = sum
    }
}
