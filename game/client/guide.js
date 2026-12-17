// Turns the mouse into ways to walk. A click sends the hero to a place and marks it on the ground. A
// held button leads the hero toward the mouse for as long as it is down, past rocks and trees.
import { ease, settle } from './ease.js'

const AT_HAND = 0.7 // metres from the hero at which a held mouse asks for nothing
const SEARCH_PAUSE = 0.2 // seconds between two searches for a way around something
const RING = { radius: 0.3, from: 0.85, shrink: 11, fade: 9 } // metres, then rates per second

export class Guide {
  #goal = null
  #searched = 0 // seconds since the last search
  #radius = RING.radius
  #strength = 0

  constructor(engine, land, walker) {
    Object.assign(this, { engine, land, walker })
  }

  get #here() {
    const [x, , z] = this.walker.actor.position
    return [x, z]
  }

  // Walks to the place under a point of the canvas.
  go({ x, y }) {
    const [wx, , wz] = this.engine.pick(x, y)
    this.travel([wx, wz])
  }

  travel(goal) {
    this.walker.path = this.land.findPath(this.#here, goal)
    this.#goal = this.walker.path.at(-1) ?? null
    this.#radius = RING.from
  }

  // Call once per frame. `lead` is where the mouse is held, or null.
  update(seconds, lead) {
    this.#searched += seconds
    if (lead) this.#follow(lead)
    if (this.walker.approaching) this.#goal = this.walker.path.at(-1) ?? this.#goal
    this.#mark(seconds, !lead && this.walker.path.length > 0)
  }

  #follow({ x, y }) {
    const { land, walker } = this
    const from = this.#here
    const [wx, , wz] = this.engine.pick(x, y)
    if (Math.hypot(wx - from[0], wz - from[1]) < AT_HAND) {
      walker.path = []
      return
    }
    const goal = land.toward(from, [wx, wz])
    if (!goal) return
    if (land.lineCost(from, goal) < Infinity) walker.path = [goal]
    else if (this.#searched > SEARCH_PAUSE) {
      this.#searched = 0
      const path = land.findPath(from, goal)
      if (path.length) walker.path = path
    }
    this.#goal = walker.path.at(-1) ?? null
  }

  #mark(seconds, isShown) {
    this.#radius = ease(this.#radius, RING.radius, RING.shrink, seconds)
    this.#strength = settle(this.#strength, isShown ? 1 : 0, RING.fade, seconds, 0.02)
    const [x, z] = this.#goal ?? [0, 0]
    const isSeen = this.#goal && this.#strength > 0
    this.engine.marker = isSeen ? { position: [x, z], radius: this.#radius, strength: this.#strength } : null
  }
}
