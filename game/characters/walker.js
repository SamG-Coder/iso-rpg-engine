// Moves a character along a path or in a direction, and blends standing, walking and running so
// that the feet keep pace with the ground.
import { drag } from '../scene/walking.js'

const RUN_SPEED = 4.6 // metres per second
const WALK_SPEED = 1.7
const PICK_UP = 9 // how fast the speed follows, per second
const TURN = 11 // the same for the heading
const ARRIVED = 0.12 // metres
const FAR = 2.5 // metres, below this a path is walked
const ENDURANCE = 180 // seconds of running on a full bar
const IDLE_RECOVERY = 90 // seconds to refill while standing
const SLEEP_RECOVERY = 30
const BLEND = 0.25 // seconds to settle into or out of the standing pose

const approach = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

export class Walker {
  path = [] // ground positions still to visit
  steer = null // [x, z] from keys or a stick, up to length one. Takes the place of the path
  running = true // or walking, as the player likes
  speed = 0
  stamina = 1
  exhausted = false
  #action = null
  #elapsed = 0
  #waking = false
  #stride = 0 // phase of walk and run, 0 to 1
  #breath = 0

  constructor(actor, motions, land, walkClip = 'walk') {
    Object.assign(this, { actor, motions, land, walkClip })
  }

  get moving() {
    return this.speed > 0.05
  }

  get #usual() {
    return this.running && !this.exhausted ? RUN_SPEED : WALK_SPEED
  }

  get action() {
    return this.#action
  }

  rest() {
    if (this.#action) return false
    const { position, heading, sizes } = this.actor
    const slope = this.land.restSlope(position, heading, sizes?.legs)
    if (!slope) return false
    this.stop()
    this.actor.groundSlope = slope
    this.#action = 'lie-down'
    this.#elapsed = 0
    this.#waking = false
    return true
  }

  wake() {
    if (!this.#action) return
    this.#waking = true
    if (this.#action === 'sleep') {
      this.#action = 'rise'
      this.#elapsed = 0
    }
  }

  #energy(seconds, running) {
    const refill = this.#action === 'sleep' ? SLEEP_RECOVERY : IDLE_RECOVERY
    const rate = running ? -1 / ENDURANCE : 1 / refill
    this.stamina = Math.max(0, Math.min(1, this.stamina + seconds * rate))
    // Wait for a useful reserve before automatically resuming the chosen pace.
    if (this.stamina < 1e-9) {
      this.stamina = 0
      this.exhausted = true
    } else if (this.stamina >= 0.1) this.exhausted = false
  }

  #restPose(seconds) {
    const suffix = this.walkClip === 'walk-female' ? '-female' : ''
    const clip = this.#action + suffix
    const duration = this.motions[clip].seconds
    // Reverse an interrupted descent from its current frame. Once asleep,
    // use the full get-up action with its own timing and push off the arm.
    const reversing = this.#action === 'lie-down' && this.#waking
    this.#elapsed += reversing ? -seconds : seconds
    const finished = this.#elapsed >= duration - 1e-9
    if ((reversing && this.#elapsed <= 1e-9) || (this.#action === 'rise' && finished)) {
      this.#action = null
      this.actor.groundSlope = null
      this.speed = 0
      this.#animate(0)
      return
    }
    if (finished) {
      this.#elapsed = Math.max(0, this.#elapsed - duration) % this.motions['sleep' + suffix].seconds
      this.#action = 'sleep'
    }
    const resting = this.#action + suffix
    const time = this.#action === 'rise' ? duration - this.#elapsed : this.#elapsed
    const weight = this.#action === 'sleep' ? 1 : Math.min(1, time / BLEND)
    this.speed = approach(this.speed, 0, PICK_UP, seconds)
    const layers = []
    if (weight < 1) {
      this.#animate(seconds)
      for (const layer of this.actor.motion) layers.push({ ...layer, weight: layer.weight * (1 - weight) })
    }
    layers.push({ clip: resting, phase: this.#elapsed / this.motions[resting].seconds, weight })
    this.actor.motion = layers
  }

  stop() {
    this.path = []
    this.steer = null
  }

  setWalkClip(clip) {
    if (this.walkClip === clip) return
    this.walkClip = clip
    if (this.#action) this.#restPose(0)
    else this.#animate(0)
  }

  update(seconds) {
    const { actor, land } = this
    if (this.#action) {
      if (this.path.length || (this.steer && Math.hypot(...this.steer) >= 0.12)) this.wake()
      this.#energy(seconds, false)
      this.#restPose(seconds)
      return
    }
    const [x, , z] = actor.position
    const { way, pace } = this.#direction(x, z)
    const fastest = RUN_SPEED / drag(land.depth(x, z))
    this.speed = approach(this.speed, Math.min(pace, fastest), PICK_UP, seconds)
    let running = false
    if (way !== null) {
      const turn = Math.atan2(Math.sin(way - actor.heading), Math.cos(way - actor.heading))
      actor.heading += turn * (1 - Math.exp(-TURN * seconds))
      const step = this.speed * seconds
      const next = land.slide([x, z], [x + Math.sin(way) * step, z + Math.cos(way) * step])
      actor.position = [next[0], land.height(...next), next[1]]
      const distance = Math.hypot(next[0] - x, next[1] - z)
      running = pace > WALK_SPEED && distance > WALK_SPEED * seconds
      if (this.path.length && distance < step * 0.2) this.path = [] // stuck
    }
    this.#energy(seconds, running)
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
