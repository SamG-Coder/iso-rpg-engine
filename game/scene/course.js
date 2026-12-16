// A river or a road: a smooth curve through a few points that knows how far away it is.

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

  // Metres to the curve, and how far along it the nearest point lies, from 0 to 1.
  near(x, z) {
    const { points } = this
    let distance = this.reach
    let along = 0
    for (const i of this.#cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? []) {
      const [[ax, az], [bx, bz]] = [points[i], points[i + 1]]
      const [dx, dz] = [bx - ax, bz - az]
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z)
      if (d < distance) [distance, along] = [d, (i + t) / (points.length - 1)]
    }
    return { distance, along }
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
        [0, 1].map(
          (axis) =>
            0.5 *
            (2 * b[axis] +
              (c[axis] - a[axis]) * t +
              (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t * t +
              (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t * t * t),
        ),
      )
    }
  }
  return curve
}
