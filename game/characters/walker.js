// Moves a character along a path or in a direction, and blends standing, walking and running so
// that the feet keep pace with the ground.
import { drag } from '../scene/walking.js'

const RUN_SPEED = 4.6 // metres per second
const WALK_SPEED = 1.7
const PICK_UP = 9 // how fast the speed follows, per second
const TURN = 11 // the same for the heading
const ARRIVED = 0.12 // metres
const FAR = 2.5 // metres, below this a path is walked

const approach = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

export class Walker {
  path = [] // ground positions still to visit
  steer = null // [x, z] from keys or a stick, up to length one. Takes the place of the path
  running = true // or walking, as the player likes
  speed = 0
  #stride = 0 // phase of walk and run, 0 to 1
  #breath = 0

  constructor(actor, motions, land, walkClip = 'walk') {
    Object.assign(this, { actor, motions, land, walkClip })
  }

  get moving() {
    return this.speed > 0.05
  }

  get #usual() {
    return this.running ? RUN_SPEED : WALK_SPEED
  }

  stop() {
    this.path = []
    this.steer = null
  }

  setWalkClip(clip) {
    if (this.walkClip === clip) return
    this.walkClip = clip
    this.#animate(0)
  }

  update(seconds) {
    const { actor, land } = this
    const [x, , z] = actor.position
    const { way, pace } = this.#direction(x, z)
    const fastest = RUN_SPEED / drag(land.depth(x, z))
    this.speed = approach(this.speed, Math.min(pace, fastest), PICK_UP, seconds)
    if (way !== null) {
      const turn = Math.atan2(Math.sin(way - actor.heading), Math.cos(way - actor.heading))
      actor.heading += turn * (1 - Math.exp(-TURN * seconds))
      const step = this.speed * seconds
      const next = land.slide([x, z], [x + Math.sin(way) * step, z + Math.cos(way) * step])
      actor.position = [next[0], land.height(...next), next[1]]
      if (this.path.length && Math.hypot(next[0] - x, next[1] - z) < step * 0.2) this.path = [] // stuck
    }
    this.#animate(seconds)
  }

  #direction(x, z) {
    if (this.steer) {
      this.path = []
      const push = Math.min(1, Math.hypot(...this.steer))
      return push < 0.12
        ? { way: null, pace: 0 }
        : { way: Math.atan2(...this.steer), pace: push < 0.6 ? WALK_SPEED : this.#usual }
    }
    while (
      this.path.length &&
      Math.hypot(this.path[0][0] - x, this.path[0][1] - z) < (this.path.length > 1 ? 0.5 : ARRIVED)
    )
      this.path.shift()
    if (!this.path.length) return { way: null, pace: 0 }
    const [tx, tz] = this.path[0]
    let left = Math.hypot(tx - x, tz - z)
    for (let i = 1; i < this.path.length; i++)
      left += Math.hypot(this.path[i][0] - this.path[i - 1][0], this.path[i][1] - this.path[i - 1][1])
    return {
      way: Math.atan2(tx - x, tz - z),
      pace: Math.min(left > FAR || this.speed > WALK_SPEED ? this.#usual : WALK_SPEED, 0.6 + left * 3.2),
    }
  }

  // Walk and run share one phase, so that both put down the same foot while they are mixed.
  #animate(seconds) {
    const female = this.walkClip === 'walk-female'
    const idleClip = female && this.motions['idle-female'] ? 'idle-female' : 'idle'
    const runClip = female && this.motions['run-female'] ? 'run-female' : 'run'
    const idle = this.motions[idleClip]
    const run = this.motions[runClip]
    const walk = this.motions[this.walkClip]
    const running = Math.min(1, Math.max(0, (this.speed - WALK_SPEED) / (RUN_SPEED - WALK_SPEED)))
    const going = Math.min(1, this.speed / 0.9)
    const legs = this.actor.sizes?.legs ?? 1
    const stride = legs * (walk.speed * walk.seconds * (1 - running) + run.speed * run.seconds * running) // metres per cycle
    this.#stride = (this.#stride + (this.speed / stride) * seconds) % 1
    this.#breath = (this.#breath + seconds / idle.seconds) % 1
    this.actor.motion = [
      { clip: idleClip, phase: this.#breath, weight: 1 - going },
      { clip: this.walkClip, phase: this.#stride, weight: going * (1 - running) },
      { clip: runClip, phase: this.#stride, weight: going * running },
    ]
  }
}
