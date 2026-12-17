import { Walker } from './walker.js'
import { Hands } from './hands.js'
import { Skills } from './skills.js'

// Spawn beside a walkable approach. Prefer a short, dry patrol with a clear
// route back to the player, but a stationary NPC also fits a small clearing.
export function patrolNear(land, [x, , z]) {
  let fallback
  for (const radius of [3, 2, 4]) {
    for (let i = 0; i < 8; i++) {
      const angle = ((i + 3) * Math.PI) / 4
      const dx = Math.sin(angle)
      const dz = Math.cos(angle)
      const start = [x + dx * radius, z + dz * radius]
      if (!land.isFree(...start) || land.depth(...start) > 0.01 || !Number.isFinite(land.lineCost([x, z], start))) continue
      fallback ??= [start]
      const end = [start[0] + dz * 1.8, start[1] - dx * 1.8]
      if (land.lineCost(start, end) <= 1.81) return [start, end]
    }
  }
  return fallback
}

export class Npc {
  skills = new Skills()
  #next = 1
  #wait = 4

  constructor(name, walker, route) {
    this.name = name
    this.walker = walker
    this.route = route
    this.actor = walker.actor
    const [x, z] = route[0]
    this.actor.position = [x, walker.land.height(x, z), z]
    walker.running = false
  }

  static spawn(engine, land, meshes, person, { name, route, gear = [] }) {
    const actor = engine.addActor(person.skeleton, person.parts)
    actor.sizes = person.sizes
    const walker = new Walker(actor, person.motions, land, person.walkClip)
    actor.rig = new Hands(walker, engine.renderer.actors, meshes)
    for (const [side, prop] of gear) actor.rig.equip(side, prop)
    return new Npc(name, walker, route)
  }

  update(seconds, hero, engaged) {
    const [x, , z] = this.actor.position
    const distance = Math.hypot(hero.position[0] - x, hero.position[2] - z)
    this.actor.hidden = distance > 64
    if (this.actor.hidden) return
    const { walker, route } = this
    if (walker.sparring) {
      // Sparring owns the pursuit path. Walker turns toward the partner.
      this.#wait = 3
    } else if (engaged || distance < 1.5) {
      if (walker.path.length) walker.stop()
      const heading = Math.atan2(hero.position[0] - x, hero.position[2] - z)
      const delta = heading - this.actor.heading
      this.actor.heading += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-9 * seconds))
      this.#wait = 3
    } else if (!walker.path.length && route.length > 1) {
      this.#wait -= seconds
      if (this.#wait <= 0) {
        walker.path = [route[this.#next]]
        this.#next = (this.#next + 1) % route.length
        this.#wait = 4
      }
    }
    walker.update(seconds)
  }
}
