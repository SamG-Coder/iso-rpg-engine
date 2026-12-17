import { Matrix4, Vector3 } from 'three'
import { MAX_FIRES } from '../../engine/sizes.js'

export const STONES = 6
export const BURN_HOURS = 4
export const REACH = 0.38
export const OFFSET = 0.36
const RADIUS = 0.41
const RIM = 0.294

export function siteFor(x, z, land) {
  return { kind: 'site', x, y: land.height(x, z), z, radius: RADIUS }
}

// Each split piece of firewood becomes a pair of billets on the bed.
function billets({ x, y, z, slope }, layers) {
  const pieces = []
  for (let i = 0; i < layers; i++) {
    const yaw = 0.28 + i * 1.45
    for (const sign of [-1, 1]) {
      const matrix = new Matrix4().makeRotationZ(Math.atan(slope[0]))
      matrix.multiply(new Matrix4().makeRotationX(-Math.atan(slope[1])))
      matrix.multiply(new Matrix4().makeRotationY(yaw + 0.12 * sign))
      matrix.multiply(new Matrix4().makeRotationX(Math.PI / 2))
      const dx = 0.074 * sign * Math.cos(yaw)
      const dz = -0.074 * sign * Math.sin(yaw)
      const floor = y + dx * slope[0] + dz * slope[1]
      matrix.setPosition(x + dx, floor + 0.045 + i * 0.085, z + dz)
      matrix.multiply(new Matrix4().makeTranslation(0, -0.09, 0))
      pieces.push(matrix)
    }
  }
  return pieces
}

// Like fallen wood, camps live outside the procedural chunk cache. Keep the
// original stone transforms even after the terrain underneath streams out.
export class Firepits {
  pits = new Set()
  resting = null

  constructor(engine, meshes, land) {
    Object.assign(this, { engine, meshes, land })
  }

  get full() {
    return this.pits.size >= MAX_FIRES
  }

  canBuild(site, actor, plannedStart) {
    const { x, y, z } = site
    if (this.full || !this.land.isFree(x, z, RADIUS + 0.12) || this.land.depth(x, z) > 0) return false
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6
      const u = x + RADIUS * Math.sin(angle)
      const v = z + RADIUS * Math.cos(angle)
      if (!this.land.isFree(u, v, 0.06) || this.land.depth(u, v) > 0) return false
      if (Math.abs(this.land.height(u, v) - y) > RADIUS * 0.25) return false
    }
    // A clear bed can still leave the far side inaccessible. Check each
    // kneeling position and the walk between stones before spending any.
    const reach = Math.hypot(REACH, OFFSET) * (actor.sizes?.legs ?? 1)
    const start = plannedStart ?? Math.atan2(actor.position[0] - x, actor.position[2] - z)
    let previous
    for (let i = 0; i < STONES; i++) {
      const angle = start + i * Math.PI * 2 / STONES
      const dx = Math.sin(angle)
      const dz = Math.cos(angle)
      const u = x + RIM * dx
      const v = z + RIM * dz
      const feet = [u + reach * dx, v + reach * dz]
      if (!this.land.isFree(...feet) || this.land.depth(...feet) > 0 || this.land.depth(u, v) > 0) return false
      if (Math.abs(this.land.height(...feet) - this.land.height(u, v)) > 0.23 * (reach + 0.1)) return false
      if (previous && !Number.isFinite(this.land.lineCost(previous, feet))) return false
      previous = feet
    }
    return true
  }

  at([x, y, z], eye) {
    let best
    let gap = Infinity
    for (const pit of this.pits) {
      const along = ((pit.x - x) * eye[0] + (pit.z - z) * eye[2]) / (1 - eye[1] ** 2)
      const top = pit.y + (pit.fuel ? 0.85 : 0.18)
      const t = Math.max(0, Math.min(along, (top - y) / eye[1]))
      const distance = Math.hypot(pit.x - x - t * eye[0], pit.z - z - t * eye[2])
      if (distance < RADIUS + 0.08 && distance < gap) {
        gap = distance
        best = pit
      }
    }
    return best
  }

  // A controller has no cursor. The hero faces diagonally across the
  // ring after a placement, with the working hand toward the fire.
  ahead({ position: [x, , z], heading }) {
    let closest
    let distance = 1.6
    for (const pit of this.pits) {
      const dx = pit.x - x
      const dz = pit.z - z
      const gap = Math.hypot(dx, dz)
      const forward = dx * Math.sin(heading) + dz * Math.cos(heading)
      if (gap < distance && forward > gap * 0.5) {
        closest = pit
        distance = gap
      }
    }
    return closest
  }

  // Start on the near side. Remember the orientation after the first
  // stone so resuming from another side still closes the same circle.
  nextStone(site, [ax, , az]) {
    const start = site.start ?? Math.atan2(ax - site.x, az - site.z)
    const i = site.stones?.length ?? 0
    const angle = start + i * Math.PI * 2 / STONES
    const x = site.x + RIM * Math.sin(angle)
    const z = site.z + RIM * Math.cos(angle)
    const height = 1.6 + 0.24 * Math.sin(i * 8)
    const y = this.land.height(x, z) + 0.035 * height
    const matrix = new Matrix4().makeRotationY(angle + 0.15 * Math.sin(i * 4))
    matrix.scale(new Vector3(2.38, height, 1.78))
    matrix.setPosition(x, y, z)
    return { x, y, z, radius: 0, start, inward: angle + Math.PI, matrix }
  }

  placeStone(site, target) {
    const pit = site.kind === 'site' ? this.#begin(site, target.start) : site
    pit.stones.push(target.matrix)
    this.#refresh(pit)
    return pit
  }

  #begin(site, start) {
    const { x, z } = site
    const slope = [
      this.land.height(x + 0.5, z) - this.land.height(x - 0.5, z),
      this.land.height(x, z + 0.5) - this.land.height(x, z - 0.5),
    ]
    const pit = { ...site, kind: 'firepit', start, stones: [], slope, wood: [], fuel: 0, strength: 0 }
    this.pits.add(pit)
    this.land.placed.add(pit)
    return pit
  }

  remove(pit) {
    this.pits.delete(pit)
    this.land.placed.delete(pit)
    this.#refresh(pit)
  }

  feed(pit) {
    this.#fuel(pit, pit.fuel + BURN_HOURS * 60)
  }

  nextWood(pit) {
    const layer = Math.min(3, pit.wood.length / 2 + 1)
    return billets(pit, layer).slice(-2)
  }

  advance(minutes) {
    for (const pit of this.pits) {
      if (pit.fuel > 0) this.#fuel(pit, Math.max(0, pit.fuel - minutes))
    }
  }

  #fuel(pit, minutes) {
    pit.fuel = minutes < 1e-8 ? 0 : minutes
    pit.strength = Math.min(1, pit.fuel / 40)
    const layers = Math.min(3, Math.ceil(pit.fuel / (BURN_HOURS * 60)))
    if (layers * 2 === pit.wood.length) return
    pit.wood = billets(pit, layers)
    this.#refresh(pit)
  }

  #refresh(pit) {
    const { renderer, world } = this.engine
    const pits = [...this.pits]
    renderer.rigid.place(this.meshes.stone, pits.flatMap((item) => item.stones))
    renderer.rigid.place(this.meshes.wood, pits.flatMap((item) => item.wood))
    this.engine.fires = pits
    world.invalidate([pit.x, pit.y, pit.z], 2.3)
  }
}
