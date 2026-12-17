import { Ray, Vector3 } from 'three'
import { HEADINGS } from '../../engine/camera.js'
import { CHUNK, INSTANCE_FLOATS } from '../../engine/chunk.js'
import { buildingAt } from './goldacre.js'
import { SPECIES } from './species.js'

// Match the precision of the packed instances, even when rebuilding a
// neighbouring chunk from the original double-precision planting recipe.
export const resourceKey = (x, z) => Math.fround(x) + ',' + Math.fround(z)

// Cards discard the original mesh. Keep just the lower bark near the
// trunk so felling can follow its lean, taper and instance rotation.
export function lowerBark({ positions, index }, radius) {
  const triangles = []
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3
    const b = index[i + 1] * 3
    const c = index[i + 2] * 3
    if (Math.min(positions[a + 1], positions[b + 1], positions[c + 1]) > 1.8) continue
    if (Math.max(positions[a + 1], positions[b + 1], positions[c + 1]) < 0.35) continue
    if (Math.hypot(positions[a], positions[a + 2]) > 2 * radius) continue
    for (const offset of [a, b, c]) triangles.push(positions[offset], positions[offset + 1], positions[offset + 2])
  }
  return Float32Array.from(triangles)
}

export function barkDistance(source, heading, height) {
  const { bark, size, radius } = source
  if (!bark) return radius
  const angle = heading - source.rotation
  const direction = new Vector3(Math.sin(angle), 0, Math.cos(angle))
  const start = direction.clone().multiplyScalar(-2 * radius / size)
  start.y = height / size
  const ray = new Ray(start, direction)
  const vertices = [new Vector3(), new Vector3(), new Vector3()]
  const hit = new Vector3()
  let nearest = Infinity
  for (let i = 0; i < bark.length; i += 9) {
    if (Math.min(bark[i + 1], bark[i + 4], bark[i + 7]) > start.y) continue
    if (Math.max(bark[i + 1], bark[i + 4], bark[i + 7]) < start.y) continue
    for (let j = 0; j < 3; j++) vertices[j].fromArray(bark, i + j * 3)
    if (ray.intersectTriangle(...vertices, false, hit)) nearest = Math.min(nearest, hit.dot(direction))
  }
  return Number.isFinite(nearest) ? -nearest * size : radius
}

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
        // Raised courtyard planters keep the trunk beyond climbing and felling reach.
        if (type.resource === 'tree' && buildingAt(px, pz, 0)) continue
        score = error
        best = {
          kind: type.resource, name: type.recipe.species, key: resourceKey(px, pz),
          x: px, z: pz, radius, chunk, index: i, size: scale,
          bark: world.species[species].bark, rotation: chunk.instances[at + 4] * 2 * Math.PI / HEADINGS, base: py,
        }
      }
    }
  }
  return best
}
