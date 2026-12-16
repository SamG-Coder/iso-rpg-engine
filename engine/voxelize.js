// Turns a mesh into a brick of coloured opacity that rays can hit from any direction.
// Runs on the CPU, so call it from a worker.

const LONGEST_SIDE = 160 // voxels
const SMALLEST_VOXEL = 0.03 // metres
const ALPHA_CUTOFF = 0.43
export const BLOCK = 8 // voxels. Bricks are whole blocks, and their bounds are stored in blocks

// How far a ray may jump, in voxels. Three bits pick one. Keep in step with rays.wgsl
const JUMPS = [1, 2, 3, 4, 6, 8, 12, 16]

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

export function voxelize(parts, { min, max }) {
  const extent = max.map((value, axis) => value - min[axis])
  const voxel = Math.max(Math.max(...extent) / LONGEST_SIDE, SMALLEST_VOXEL)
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
  const blocks = occupiedBlocks(texels, dims)
  storeJumps(texels, dims)
  return { voxel, min, dims, texels, blocks }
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

// Coordinates of every block that holds at least one voxel, three numbers each.
function occupiedBlocks(texels, dims) {
  const [w, h, d] = dims
  const [across, down] = [w / BLOCK, h / BLOCK]
  const occupied = new Uint8Array(across * down * (d / BLOCK))
  for (let z = 0, i = 3; z < d; z++)
    for (let y = 0; y < h; y++) {
      const row = across * ((y >> 3) + down * (z >> 3))
      for (let x = 0; x < w; x++, i += 4) if (texels[i]) occupied[row + (x >> 3)] = 1
    }
  const blocks = []
  occupied.forEach((found, i) => {
    if (found) blocks.push(i % across, Math.floor(i / across) % down, Math.floor(i / (across * down)))
  })
  return Uint8Array.from(blocks)
}

// Empty voxels have no colour, so their 24 colour bits say how far a ray may jump: three bits
// for each of the eight ways it can head. Every jump stays inside a cube known to be empty.
function storeJumps(texels, [w, h, d]) {
  // A border of open space around the brick saves bounds checks.
  const [row, slab] = [w + 2, (w + 2) * (h + 2)]
  const cube = new Uint8Array(slab * (d + 2))
  const longest = JUMPS.at(-1)
  const code = Uint8Array.from({ length: longest + 1 }, (_, size) => Math.max(0, JUMPS.findLastIndex((jump) => jump <= size)))

  for (let octant = 0; octant < 8; octant++) {
    const [sx, sy, sz] = [1, 2, 4].map((bit) => (octant & bit ? 1 : -1))
    const [dx, dy, dz] = [sx, sy * row, sz * slab]
    const [byte, shift] = [(octant * 3) >> 3, (octant * 3) & 7]
    cube.fill(longest)
    // The largest empty cube growing from a voxel is one more than the smallest of its neighbours'.
    for (let k = 0; k < d; k++)
      for (let j = 0; j < h; j++) {
        const [y, z] = [sy > 0 ? h - 1 - j : j, sz > 0 ? d - 1 - k : k]
        let x = sx > 0 ? w - 1 : 0
        for (let i = 0; i < w; i++, x -= sx) {
          const texel = (x + w * (y + h * z)) * 4
          const at = x + 1 + row * (y + 1) + slab * (z + 1)
          if (texels[texel + 3]) {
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
          cube[at] = size < longest ? size + 1 : longest
          const bits = code[cube[at]] << shift
          texels[texel + byte] |= bits
          if (bits > 255) texels[texel + byte + 1] |= bits >> 8
        }
      }
  }
}
