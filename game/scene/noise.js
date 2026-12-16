// Repeatable randomness and smooth noise. The same spot gives the same answer on every visit,
// so the world never has to be stored.

export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const mix = (from, to, t) => from + (to - from) * t

export function smooth(low, high, value) {
  const t = clamp((value - low) / (high - low))
  return t * t * (3 - 2 * t)
}

// The lower or the higher of two values, with the corner between them rounded over about `width`.
export function softMin(a, b, width) {
  const h = Math.max(width - Math.abs(a - b), 0) / width
  return Math.min(a, b) - (h * h * width) / 4
}
export const softMax = (a, b, width) => -softMin(-a, -b, width)

// 0 to 1 for a whole-numbered place.
export function hash(i, j, salt = 0) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(salt, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = Math.imul(h ^ (h >>> 16), 2246822519)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

// Smooth bumps between -1 and 1, about one unit apart.
export function noise(x, z, salt = 0) {
  const [i, j] = [Math.floor(x), Math.floor(z)]
  const [u, v] = [x - i, z - j]
  const [su, sv] = [u * u * u * (u * (6 * u - 15) + 10), v * v * v * (v * (6 * v - 15) + 10)]
  const near = mix(hash(i, j, salt), hash(i + 1, j, salt), su)
  const far = mix(hash(i, j + 1, salt), hash(i + 1, j + 1, salt), su)
  return mix(near, far, sv) * 2 - 1
}

// Bumps on bumps. Each octave is half as high and turned, so that no grid shows.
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

const CREASE = 0.075

// Splits the plane into uneven cells, about one unit wide. Gives the distance to the nearest
// border, the same without creases where two borders are equally near, the distance to the middle
// of the cell, and numbers from 0 to 1 that belong to the cell and to that border.
export function cellAt(x, z, salt = 0, unevenness = 0.7) {
  const [i, j] = [Math.floor(x), Math.floor(z)]
  const middles = []
  let own = null
  for (let dj = -2; dj <= 2; dj++)
    for (let di = -2; di <= 2; di++) {
      const [a, b] = [i + di, j + dj]
      const mx = a + 0.5 + unevenness * (hash(a, b, salt) - 0.5)
      const mz = b + 0.5 + unevenness * (hash(a, b, salt + 1) - 0.5)
      const middle = { mx, mz, a, b, distance: Math.hypot(mx - x, mz - z) }
      middles.push(middle)
      if (!own || middle.distance < own.distance) own = middle
    }
  let border = Infinity
  let beyond = own
  let sum = 0
  for (const other of middles) {
    if (other === own) continue
    const apart = Math.hypot(other.mx - own.mx, other.mz - own.mz)
    const further = (other.distance ** 2 - own.distance ** 2) / 2 // changes hands smoothly at a border
    const distance = further / apart
    sum += Math.exp(-further / CREASE)
    if (distance < border) [border, beyond] = [distance, other]
  }
  return {
    border,
    smoothed: -CREASE * Math.log(sum),
    middle: own.distance,
    luck: hash(own.a, own.b, salt + 2),
    borderLuck: hash(own.a + beyond.a, own.b + beyond.b, salt + 3),
  }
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
