import { CHUNK, INSTANCE_FLOATS } from '../../engine/chunk.js'
import { SPECIES } from './species.js'

// Match the precision of the packed instances, even when rebuilding a
// neighbouring chunk from the original double-precision planting recipe.
export const resourceKey = (x, z) => Math.fround(x) + ',' + Math.fround(z)

// Test only on a click. Use the ray through the picked ground point so that
// clicking above the base of a trunk works at every camera heading.
export function resourceAt(world, [x, y, z], eye) {
  let best
  let score = Infinity
  const horizontal = eye[0] ** 2 + eye[2] ** 2
  for (const chunk of world.chunks) {
    if (!chunk) continue
    // Tall trunks can project well beyond their chunk. Cull by distance
    // from the ray, allowing a full chunk radius for corners and trunks.
    const cx = (chunk.i + 0.5) * CHUNK - x
    const cz = (chunk.j + 0.5) * CHUNK - z
    const nearest = Math.max(0, (cx * eye[0] + cz * eye[2]) / horizontal)
    if (Math.hypot(cx - nearest * eye[0], cz - nearest * eye[2]) > CHUNK) continue
    for (const { species, first, count } of chunk.draws) {
      const name = world.species[species].name
      const type = SPECIES[name]
      if (!type?.resource) continue
      for (let i = first; i < first + count; i++) {
        const at = i * INSTANCE_FLOATS
        const px = chunk.instances[at]
        const pz = chunk.instances[at + 2]
        const dx = px - x
        const dz = pz - z
        const py = chunk.instances[at + 1]
        const scale = chunk.instances[at + 3]
        const radius = (type.trunk ?? type.spacing * 0.32) * scale
        const top = py + (type.recipe.height ?? 1.6) * scale
        const along = (dx * eye[0] + dz * eye[2]) / horizontal
        const t = Math.max(0, Math.min(along, (top - y) / eye[1]))
        const distance = Math.hypot(dx - t * eye[0], dz - t * eye[2])
        if (distance > radius + 0.1 || y + t * eye[1] < py - 0.15) continue
        const error = distance / radius + 0.05 * t
        if (error >= score) continue
        score = error
        best = {
          kind: type.resource, name: type.recipe.species, key: resourceKey(px, pz),
          x: px, z: pz, radius, chunk, index: i, size: scale,
        }
      }
    }
  }
  return best
}
