// Finds the smallest card, in metres around the model origin, that fits a model from every heading.
// Visits every vertex, so call it from a worker.
import { HEADINGS, viewBasis } from './camera.js'

export function cardFrame(parts) {
  const rect = [Infinity, Infinity, -Infinity, -Infinity]
  let depthRadius = 0
  for (let heading = 0; heading < HEADINGS; heading++) {
    const { right, up, toEye } = viewBasis(heading)
    for (const { positions } of parts)
      for (let i = 0; i < positions.length; i += 3) {
        const along = (axis) => positions[i] * axis[0] + positions[i + 1] * axis[1] + positions[i + 2] * axis[2]
        const [x, y] = [along(right), along(up)]
        if (x < rect[0]) rect[0] = x
        if (y < rect[1]) rect[1] = y
        if (x > rect[2]) rect[2] = x
        if (y > rect[3]) rect[3] = y
        depthRadius = Math.max(depthRadius, Math.abs(along(toEye)))
      }
  }
  return { rect, depthRadius: depthRadius * 1.01 }
}
