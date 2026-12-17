// Turns a mesh into a brick of coloured opacity that rays can hit from any direction.
// Runs on the CPU, so call it from a worker.

const LONGEST_SIDE = 160 // voxels
const SMALLEST_VOXEL = 0.03 // metres
const ALPHA_CUTOFF = 0.43
export const BLOCK = 8 // voxels. Bricks are whole blocks, and their bounds are stored in blocks

const FILLED = 2 ** 31 // marks a block that is kept. Keep in step with rays.wgsl
export const PLANK = 32 // blocks side by side

// How far a ray may jump from an empty voxel, and from the near corner of an empty block. Both in
// voxels. Three bits pick one. Keep in step with rays.wgsl
const JUMPS = [1, 2, 3, 4, 6, 8, 12, 16]
const STRIDES = [8, 10, 12, 14, 16, 24, 32, 38]

const ceilTo = (value, step) => Math.ceil(value / step) * step

export function meshBounds(parts) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const { positions } of parts)
    for (let i = 0; i < positions.length; i++) {
      const axis = i % 3
      min[axis] = Math.min(min[axis], positions[i])
      max[axis] = Math.max(max[axis], positions[i])
    }
  return { min, max }
}

export function voxelize(parts, { min, max }, longestSide = LONGEST_SIDE) {
  const extent = max.map((value, axis) => value - min[axis])
  const voxel = Math.max(Math.max(...extent) / longestSide, SMALLEST_VOXEL)
  const dims = extent.map((length) => ceilTo(Math.floor(length / voxel) + 1, BLOCK))
  const count = dims[0] * dims[1] * dims[2]
  const colour = new Float32Array(count * 3)
  const weight = new Float32Array(count)
  const blocked = new Float32Array(count)

  for (const part of parts) {
    // Mean projected area per unit of surface: one half for a flat blade, one quarter for a solid.
    const projection = (part.leaf ? 0.5 : 0.25) / (voxel * voxel)
    sampleSurface(part, (voxel * voxel) / 8, (x, y, z, area, r, g, b) => {
      const cell =
        Math.floor((x - min[0]) / voxel) +
        dims[0] * (Math.floor((y - min[1]) / voxel) + dims[1] * Math.floor((z - min[2]) / voxel))
      colour[cell * 3] += r * area
      colour[cell * 3 + 1] += g * area
      colour[cell * 3 + 2] += b * area
      weight[cell] += area
      const depth = area * projection
      // A solid surface crossing the voxel stops light completely. Thin twigs stay translucent.
      blocked[cell] += part.leaf ? depth : depth * 8
    })
  }

  const texels = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    if (!weight[i]) continue
    for (let c = 0; c < 3; c++) texels[i * 4 + c] = 255 * Math.sqrt(Math.min(1, colour[i * 3 + c] / weight[i]))
    texels[i * 4 + 3] = Math.max(1, 255 * (1 - Math.exp(-blocked[i])))
  }
  const { jumps, strides } = emptyReach(texels, dims)
  const words = new Uint32Array(texels.buffer)
  for (let i = 0; i < count; i++) words[i] ||= jumps[i]
  return { voxel, min, ...packBlocks(words, strides, dims) }
}

// Visits evenly spread points over every triangle that survive the alpha test.
// Runs for millions of points, so it creates no objects along the way.
function sampleSurface({ positions, uvs, colors, index, albedo }, areaPerSample, visit) {
  const toLinear = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2)
  const { data, width, height } = albedo
  const wrap = (value, size) => Math.floor((value - Math.floor(value)) * size) % size

  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]]
    const area = triangleArea(positions, a * 3, b * 3, c * 3)
    const samples = Math.ceil(area / areaPerSample)
    for (let s = 0; s < samples; s++) {
      // The R2 sequence covers the triangle without clumping, also across neighbouring triangles.
      let v = ((s + t) * 0.7548776662) % 1
      let w = ((s + t) * 0.569840291) % 1
      if (v + w > 1) {
        v = 1 - v
        w = 1 - w
      }
      const u = 1 - v - w
      const at = (array, size, axis) =>
        array[a * size + axis] * u + array[b * size + axis] * v + array[c * size + axis] * w
      const texel = 4 * (wrap(at(uvs, 2, 1), height) * width + wrap(at(uvs, 2, 0), width))
      if (data[texel + 3] < 255 * ALPHA_CUTOFF) continue
      visit(
        at(positions, 3, 0),
        at(positions, 3, 1),
        at(positions, 3, 2),
        area / samples,
        toLinear[data[texel]] * at(colors, 3, 0),
        toLinear[data[texel + 1]] * at(colors, 3, 1),
        toLinear[data[texel + 2]] * at(colors, 3, 2),
      )
    }
  }
}

function triangleArea(p, a, b, c) {
  const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
  const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
}

// Three quarters of a tree's box are empty air. So only the blocks that hold something are kept, and
// a directory says for every block of the box where it went, or how far a ray may jump from there.
//   `size`       of the box in blocks
//   `filled`     coordinates of the blocks that hold something, three numbers each
//   `voxels`     of those blocks: colour and opacity, or jumps where empty. Blocks lie side by side
//                in planks, ready to be copied into a 3D texture
//   `directory`  FILLED plus the number of the block, or how far the emptiness reaches from it
function packBlocks(words, strides, dims) {
  const size = dims.map((length) => length / BLOCK)
  const directory = strides
  const filled = []
  // Along a winding curve, so that blocks close to each other are stored close to each other.
  for (const [x, y, z] of windingOrder(size)) {
    if (!holdsSomething(words, dims, x, y, z)) continue
    directory[x + size[0] * (y + size[1] * z)] = FILLED + filled.length / 3
    filled.push(x, y, z)
  }

  const blocks = filled.length / 3
  const voxels = new Uint32Array(Math.ceil(blocks / PLANK) * PLANK * BLOCK ** 3)
  for (let b = 0; b < blocks; b++) {
    const [x, y, z] = filled.slice(b * 3, b * 3 + 3).map((block) => block * BLOCK)
    const start = Math.floor(b / PLANK) * PLANK * BLOCK ** 3 + (b % PLANK) * BLOCK
    for (let line = 0; line < BLOCK ** 2; line++) {
      const from = x + dims[0] * (y + (line % BLOCK) + dims[1] * (z + Math.floor(line / BLOCK)))
      voxels.set(words.subarray(from, from + BLOCK), start + line * PLANK * BLOCK)
    }
  }
  return { size, filled: Uint8Array.from(filled), voxels, directory }
}

// Coordinates whose bits are taken in turn from one counter: near in number means near in space.
function* windingOrder([w, h, d]) {
  for (let n = 0; n < 32 ** 3; n++) {
    let [x, y, z] = [0, 0, 0]
    for (let bit = 0; bit < 5; bit++) {
      x |= ((n >> (bit * 3)) & 1) << bit
      y |= ((n >> (bit * 3 + 1)) & 1) << bit
      z |= ((n >> (bit * 3 + 2)) & 1) << bit
    }
    if (x < w && y < h && z < d) yield [x, y, z]
  }
}

function holdsSomething(words, [w, h], bx, by, bz) {
  for (let z = bz * BLOCK; z < (bz + 1) * BLOCK; z++)
    for (let y = by * BLOCK; y < (by + 1) * BLOCK; y++) {
      const row = w * (y + h * z) + bx * BLOCK
      for (let x = 0; x < BLOCK; x++) if (words[row + x] >>> 24) return true // opacity
    }
  return false
}

// Says how far a ray may go without meeting anything: from every empty voxel, and from the near
// corner of every block. Three bits for each of the eight ways it can head. Both stay inside a cube
// known to be empty.
function emptyReach(texels, [w, h, d]) {
  const jumps = new Uint32Array(w * h * d)
  const strides = new Uint32Array(jumps.length / BLOCK ** 3)
  // A border of open space around the box saves bounds checks.
  const [row, slab] = [w + 2, (w + 2) * (h + 2)]
  const cube = new Uint8Array(slab * (d + 2))
  const longest = STRIDES.at(-1)
  const [jumpCode, strideCode] = [JUMPS, STRIDES].map((lengths) =>
    Uint8Array.from({ length: longest + 1 }, (_, size) =>
      Math.max(
        0,
        lengths.findLastIndex((length) => length <= size),
      ),
    ),
  )

  for (let octant = 0; octant < 8; octant++) {
    const [sx, sy, sz] = [1, 2, 4].map((bit) => (octant & bit ? 1 : -1))
    const [dx, dy, dz] = [sx, sy * row, sz * slab]
    const nearX = sx > 0 ? 0 : BLOCK - 1
    cube.fill(longest)
    // The largest empty cube growing from a voxel is one more than the smallest of its neighbours'.
    for (let k = 0; k < d; k++)
      for (let j = 0; j < h; j++) {
        const [y, z] = [sy > 0 ? h - 1 - j : j, sz > 0 ? d - 1 - k : k]
        const alongCorners = y % BLOCK === (sy > 0 ? 0 : BLOCK - 1) && z % BLOCK === (sz > 0 ? 0 : BLOCK - 1)
        let x = sx > 0 ? w - 1 : 0
        for (let i = 0; i < w; i++, x -= sx) {
          const cell = x + w * (y + h * z)
          const at = x + 1 + row * (y + 1) + slab * (z + 1)
          if (texels[cell * 4 + 3]) {
            cube[at] = 0
            continue
          }
          let size = cube[at + dx]
          if (cube[at + dy] < size) size = cube[at + dy]
          if (cube[at + dz] < size) size = cube[at + dz]
          if (cube[at + dx + dy] < size) size = cube[at + dx + dy]
          if (cube[at + dx + dz] < size) size = cube[at + dx + dz]
          if (cube[at + dy + dz] < size) size = cube[at + dy + dz]
          if (cube[at + dx + dy + dz] < size) size = cube[at + dx + dy + dz]
          if (size < longest) size++
          cube[at] = size
          jumps[cell] |= jumpCode[size] << (octant * 3)
          if (alongCorners && x % BLOCK === nearX) {
            const block = (x >> 3) + (w >> 3) * ((y >> 3) + (h >> 3) * (z >> 3))
            strides[block] |= strideCode[size] << (octant * 3)
          }
        }
      }
  }
  return { jumps, strides }
}
