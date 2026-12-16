// A river or a road: a smooth curve through a few points that knows how far away it is. Points are
// [x, z], and may carry more numbers, such as a height, which then run evenly from one to the next.

const STEP = 10 // metres between points on the curve
const CELL = 128 // metres, for looking up pieces of the curve

export class Course {
  #cells = new Map()

  // Beyond `reach` metres the answer is simply "far away".
  constructor(points, reach) {
    this.reach = reach
    this.points = curveThrough(points)
    for (let i = 0; i < this.points.length - 1; i++) this.#file(i)
  }

  #file(index) {
    const { points, reach } = this
    const range = (axis) =>
      [Math.min, Math.max].map((pick, side) =>
        Math.floor((pick(points[index][axis], points[index + 1][axis]) + (side ? reach : -reach)) / CELL),
      )
    const [[x0, x1], [z0, z1]] = [range(0), range(1)]
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const key = i * 4096 + j
        if (!this.#cells.has(key)) this.#cells.set(key, [])
        this.#cells.get(key).push(index)
      }
  }

  // Metres to the curve and the numbers its points carry, as they are at the nearest spot on it.
  near(x, z) {
    const { points } = this
    let distance = this.reach
    let carried = null
    for (const i of this.#cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? []) {
      const [a, b] = [points[i], points[i + 1]]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)))
      const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)
      if (d < distance) [distance, carried] = [d, { i, t }]
    }
    if (!carried) return { distance: Infinity, values: [] }
    const [a, b] = [points[carried.i], points[carried.i + 1]]
    return { distance, values: a.slice(2).map((value, k) => value + (b[k + 2] - value) * carried.t) }
  }
}

// Catmull-Rom: passes through every point without a corner.
function curveThrough(points) {
  const curve = [points[0]]
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]]
    const steps = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / STEP)
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      curve.push(
        b.map((value, k) => {
          if (k > 1) return value + (c[k] - value) * t
          const [p, q, r] = [c[k] - a[k], 2 * a[k] - 5 * value + 4 * c[k] - d[k], 3 * value - a[k] - 3 * c[k] + d[k]]
          return value + 0.5 * t * (p + t * (q + t * r))
        }),
      )
    }
  }
  return curve
}
