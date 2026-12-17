import { Matrix4 } from 'three'
import { groundRay, hitDistance } from '../../engine/picking.js'

// A pile owns all of its visible pieces until the collecting hand arrives.
export class Fallen {
  piles = new Set()

  constructor(engine, meshes) {
    this.engine = engine
    this.meshes = meshes
  }

  at(point, eye) {
    const [x, , z] = point
    const ray = groundRay(point, eye)
    let hit
    let nearest = Infinity
    let best
    let distance = Infinity
    for (const pile of this.piles) {
      const dx = x - pile.x
      const dz = z - pile.z
      if (Math.abs(dx) > 3 || Math.abs(dz) > 3) continue
      for (const piece of pile.pieces) {
        const depth = hitDistance(ray, piece.matrix.elements, this.meshes[pile.kind])
        if (depth < nearest) {
          hit = pile
          nearest = depth
        }
      }
      const along = dx * Math.sin(pile.heading) + dz * Math.cos(pile.heading)
      const across = dx * Math.cos(pile.heading) - dz * Math.sin(pile.heading)
      const gap = Math.hypot(across, Math.max(0, Math.abs(along) - pile.length))
      if (gap < 0.34 && gap < distance) {
        best = pile
        distance = gap
      }
    }
    return hit ?? best
  }

  // Check the fallback by the hero's feet just like any other landing site.
  sites(source, plan, logs, land, reachable) {
    const piles = []
    const { heading, goal } = plan
    const offer = (x, z, direction) => {
      if (!land.isFree(x, z) || land.depth(x, z) > 0.01) return
      const pile = { x, z, heading: direction, kind: logs ? 'log' : 'stick', radius: 0 }
      if (!reachable || reachable(pile)) piles.push(pile)
    }
    for (let i = 0; i < 3; i++) {
      const direction = heading + (logs ? 0 : Math.PI + (i - 1) * 0.97)
      const distance = source.radius + (logs ? 0.84 + i * 1.37 : 1.41)
      const x = source.x + distance * Math.sin(direction)
      const z = source.z + distance * Math.cos(direction)
      offer(x, z, direction)
    }
    if (!piles.length) offer(...goal, heading)
    return piles
  }

  scatter(piles, count, land) {
    const logs = piles[0].kind === 'log'
    for (const pile of piles) {
      Object.assign(pile, {
        floor: land.height(pile.x, pile.z),
        length: logs ? 0.63 : 0.31, count: 0,
        name: logs ? 'Fallen log' : 'Fallen sticks', pieces: [],
      })
      this.piles.add(pile)
    }
    for (let i = 0; i < count; i++) {
      const pile = piles[i % piles.length]
      const n = pile.count++
      const yaw = pile.heading + (logs ? 0 : 0.9 * Math.sin(i * 13))
      const x = pile.x + n * 0.056 * Math.cos(pile.heading)
      const z = pile.z - n * 0.056 * Math.sin(pile.heading)
      const y = land.height(x, z) + (logs ? 0.164 + n * 0.31 : 0.026 + n * 0.012)
      const length = pile.length
      const rise = (sign) => land.height(x + sign * length * Math.sin(yaw), z + sign * length * Math.cos(yaw))
      const slope = Math.atan2(rise(1) - rise(-1), 2 * length)
      pile.pieces.push({ x, y, z, yaw, slope, matrix: new Matrix4() })
    }
    this.animate(piles, logs ? 1 : 0)
    return piles
  }

  animate(piles, time) {
    let index = 0
    for (const pile of piles) {
      this.engine.world.invalidate([pile.x, pile.floor + 1.2, pile.z], 1.8)
      for (const { x, y, z, yaw, slope, matrix } of pile.pieces) {
        const t = Math.min(1, Math.max(0, time * 1.24 - index++ * 0.024))
        matrix.makeRotationY(yaw + (1 - t) * 2)
        matrix.multiply(new Matrix4().makeRotationX(Math.PI / 2 - slope + (1 - t) * 4))
        matrix.setPosition(x, y + 2.4 * (1 - t * t), z)
      }
    }
    this.refresh(piles[0].kind)
  }

  remove(pile) {
    this.piles.delete(pile)
    this.engine.world.invalidate([pile.x, pile.floor, pile.z], 1.4)
    this.refresh(pile.kind)
  }

  refresh(kind) {
    const matrices = []
    for (const pile of this.piles) {
      if (pile.kind === kind) for (const piece of pile.pieces) matrices.push(piece.matrix)
    }
    this.engine.renderer.rigid.place(this.meshes[kind], matrices)
  }
}
