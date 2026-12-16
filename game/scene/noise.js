// Repeatable randomness and smooth noise. The same spot gives the same answer on every visit,
// so the world never has to be stored.

export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const mix = (from, to, t) => from + (to - from) * t

export function smooth(low, high, value) {
  const t = clamp((value - low) / (high - low))
  return t * t * (3 - 2 * t)
}

// The lower of two values, with the corner between them rounded over about `width`.
export function softMin(a, b, width) {
  const h = Math.max(width - Math.abs(a - b), 0) / width
  return Math.min(a, b) - (h * h * width) / 4
}

// 0 to 1 for a whole-numbered place.
export function hash(i, j, salt = 0) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(salt, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = Math.imul(h ^ (h >>> 16), 2246822519)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

// Smooth hills between -1 and 1, about one unit apart.
export function noise(x, z, salt = 0) {
  const [i, j] = [Math.floor(x), Math.floor(z)]
  const [u, v] = [x - i, z - j]
  const [su, sv] = [u * u * u * (u * (6 * u - 15) + 10), v * v * v * (v * (6 * v - 15) + 10)]
  const near = mix(hash(i, j, salt), hash(i + 1, j, salt), su)
  const far = mix(hash(i, j + 1, salt), hash(i + 1, j + 1, salt), su)
  return mix(near, far, sv) * 2 - 1
}

// Hills on hills. Each octave is half as high and turned, so that no grid shows.
export function hills(x, z, octaves, salt = 0) {
  let sum = 0
  let total = 0
  let [u, v] = [0.8 * x - 0.6 * z, 0.6 * x + 0.8 * z]
  for (let i = 0, weight = 1; i < octaves; i++, weight *= 0.5) {
    sum += weight * noise(u, v, salt + i)
    total += weight
    ;[u, v] = [1.6 * u - 1.2 * v, 1.2 * u + 1.6 * v]
  }
  return sum / total
}

// Long rounded crests near 1 and wide valleys near -1.
export function ridges(x, z, octaves, salt) {
  const h = hills(x, z, octaves, salt)
  return 1.2 - 4.4 * Math.sqrt(h * h + 0.004) * smooth(0.9, 0, Math.abs(h))
}

// A stream of random numbers from a seed.
export function randomiser(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
