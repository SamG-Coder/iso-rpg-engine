// Survey coordinates in metres. All four gates and every footprint share the same
// rotation as the old highway at the forum. Blender exports the plan with the meshes.
import { CHUNK } from '../../engine/chunk.js'
import plan from '../assets/city/goldacre.json' with { type: 'json' }

export const FORUM = [280, 102]
export const GRADE = 9.5
const TURN = 0.212
const COS = Math.cos(TURN)
const SIN = Math.sin(TURN)

export function atGoldacre(u, v) {
  return [FORUM[0] + COS * u - SIN * v, FORUM[1] + SIN * u + COS * v]
}

export function townCoordinates(x, z) {
  const dx = x - FORUM[0]
  const dz = z - FORUM[1]
  return [dx * COS + dz * SIN, dz * COS - dx * SIN]
}

// The side gates lead to short farm tracks beyond the walls.
export function farmTrack(x, z) {
  const [u, v] = townCoordinates(x, z)
  return Math.hypot(u, Math.max(0, Math.abs(v) - 90))
}

export function wallDistance(x, z) {
  const dx = x - FORUM[0]
  const dz = z - FORUM[1]
  return Math.max(Math.abs(dx * COS + dz * SIN) - 70, Math.abs(dz * COS - dx * SIN) - 60)
}

export const nearCity = (i, j) => wallDistance((i + 0.5) * CHUNK, (j + 0.5) * CHUNK) < CHUNK

export const gardens = plan.trees.map(([species, u, v, scale]) => {
  const [x, z] = atGoldacre(u, v)
  return { species, x, z, y: GRADE + 0.32, scale, heading: 0, tint: 0.58 }
})

export const buildings = plan.placements.map(([name, u, v, turns]) => {
  const [x, z] = atGoldacre(u, v)
  const y = GRADE + (name === 'Forum' ? 0.006 : 0)
  const angle = turns * Math.PI / 2 - TURN
  return { name, x, y, z, heading: angle * 4 / Math.PI, scale: 1 }
})

// Keep the footprint grid in town coordinates, so even the narrow colonnades
// have straight sides. A gate has two piers with a clear way between them.
const CELL = 5
const cells = new Map()
const key = (x, z) => Math.floor(x / CELL) * 128 + Math.floor(z / CELL)
for (const [name, u, v, turns] of plan.placements) {
  const angle = turns * Math.PI / 2
  for (const [dx, dz, width, depth, height, low = 0] of plan.solids[name]) {
    const x = u + dx * Math.cos(angle) + dz * Math.sin(angle)
    const z = v + dz * Math.cos(angle) - dx * Math.sin(angle)
    const w = (turns % 2 ? depth : width) / 2
    const d = (turns % 2 ? width : depth) / 2
    const box = { left: x - w, right: x + w, back: z - d, front: z + d, height, low }
    for (let i = Math.floor((box.left - 1) / CELL); i <= Math.floor((box.right + 1) / CELL); i++) {
      for (let j = Math.floor((box.back - 1) / CELL); j <= Math.floor((box.front + 1) / CELL); j++) {
        const id = i * 128 + j
        if (!cells.has(id)) cells.set(id, [])
        cells.get(id).push(box)
      }
    }
  }
}

export function buildingAt(x, z, margin, above = 0) {
  if (wallDistance(x, z) > 4) return null
  const [u, v] = townCoordinates(x, z)
  const boxes = cells.get(key(u, v))
  if (!boxes) return null
  for (const box of boxes) {
    if (above < box.low || above > box.height) continue
    const a = Math.min(box.right, Math.max(box.left, u))
    const b = Math.min(box.front, Math.max(box.back, v))
    // A tangent walk along a rotated wall must stay clear through round-off.
    if ((a - u) ** 2 + (b - v) ** 2 > Math.max(0, margin ** 2 - 1e-10)) continue
    const [px, pz] = atGoldacre(a, b)
    return { x: px, z: pz, radius: 0 }
  }
  return null
}

export function behindBuilding([x, y, z], { toEye }) {
  if (wallDistance(x, z) > 24) return false
  for (let t = 0.4; t < 21; t += 0.35) {
    if (buildingAt(x + t * toEye[0], z + t * toEye[2], 0.28, y + 0.85 + t * toEye[1] - GRADE)) return true
  }
  return false
}
