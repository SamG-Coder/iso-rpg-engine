// Smaller copies of an image, each half as wide, made by averaging. Slow, so call it from a worker.

// Goes on from the copies an image already has until only one pixel is left.
export function makeMips({ data, width, height, mips = [] }) {
  const all = [...mips]
  for (let level = 1; width >> level || height >> level; level++) {
    const source = all[level - 2] ?? data
    all[level - 1] ??= halve(
      source,
      Math.max(1, width >> (level - 1)),
      Math.max(1, width >> level),
      Math.max(1, height >> level),
    )
  }
  return all
}

function halve(source, sourceWidth, width, height) {
  const target = new Uint8Array(width * height * 4)
  const stride = sourceWidth * 4
  const below = source.length > stride ? stride : 0
  const beside = sourceWidth > 1 ? 4 : 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width * 4; x++) {
      const from = y * 2 * stride + (x >> 2) * 8 + (x & 3)
      target[y * width * 4 + x] =
        (source[from] + source[from + beside] + source[from + below] + source[from + below + beside] + 2) >> 2
    }
  return target
}
