// Moves a character along a path or in a direction, and blends standing, walking and running so
// that the feet keep pace with the ground.
import { SLEEP_RATE } from '../scene/daylight.js'
import { drag } from '../scene/walking.js'
import { Swimming } from './swimming.js'

const RUN_SPEED = 4.6 // metres per second
const WALK_SPEED = 1.7
const PICK_UP = 9 // how fast the speed follows, per second
const TURN = 11 // the same for the heading
const ARRIVED = 0.12 // metres
const FAR = 2.5 // metres, below this a path is walked
const ENDURANCE = 180 // seconds of running on a full bar
const IDLE_RECOVERY = 90 // seconds to refill while standing
const SLEEP_RECOVERY = 30
const WARM_RECOVERY = 20
const BLEND = 0.25 // seconds to settle into or out of the standing pose

const approach = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

export class Walker {
  path = [] // ground positions still to visit
  steer = null // [x, z] from keys or a stick, up to length one. Takes the place of the path
  running = true // or walking, as the player likes
  speed = 0
  turnRate = 0 // smoothed steering input for upper body follow-through
  stamina = 1
  sleepSeconds = 0 // portion of the last update spent asleep
  camp = null
  exhausted = false
  work = null
  sparring = null // the partner to face, independent of travel direction
  strideX = 0
  strideZ = 1
  #action = null
  #elapsed = 0
  #waking = false
  #approach = null
  #stride = 0 // phase of walk and run, 0 to 1
  gait = 0
  #breath = 0
  #swim = new Swimming()

  constructor(actor, motions, land, walkClip = 'walk') {
    Object.assign(this, { actor, motions, land, walkClip })
  }

  get moving() {
    return this.speed > 0.05
  }

  get plant() {
    return this.#swim.plant
  }

  get #usual() {
    return this.running && !this.exhausted ? RUN_SPEED : WALK_SPEED
  }

  get action() {
    return this.work?.label ?? this.#action
  }

  get approaching() {
    return !!this.#approach
  }

  approach({ path, goal, heading }, begin) {
    if (this.action) return false
    this.stop()
    this.path = path
    this.#approach = { path, goal, heading, begin }
    return true
  }

  kneel(action, slope) {
    this.stop()
    this.#action = action
    this.actor.groundSlope = slope
    this.#elapsed = 0
    this.#waking = false
    this.#restPose(0)
  }

  get handlingItem() {
    return this.#action === 'pickup' || this.#action === 'put-down'
  }

  rest(camp = null) {
    if (this.action) return false
    const { position, heading, sizes, rig } = this.actor
    const slope = this.land.restSlope(position, heading, sizes?.legs, rig?.footprint())
    if (!slope) return false
    this.stop()
    rig?.beginRest()
    this.camp = camp
    this.actor.groundSlope = slope
    this.#action = 'lie-down'
    this.#elapsed = 0
    this.#waking = false
    return true
  }

  wake() {
    if (!this.#action) return
    // Once contact has changed ownership, finish standing before travelling.
    if (this.handlingItem && this.actor.rig.contacted) return
    this.#waking = true
    if (this.#action === 'sleep') {
      this.#action = 'rise'
      this.#elapsed = 0
    }
  }

  #energy(seconds, running, warm = 0) {
    if (this.sparring) return
    const recovery = (seconds - this.sleepSeconds) / IDLE_RECOVERY
      + (this.sleepSeconds - warm) / SLEEP_RECOVERY + warm / WARM_RECOVERY
    this.stamina = Math.max(0, Math.min(1, this.stamina + (running ? -seconds / ENDURANCE : recovery)))
    // Wait for a useful reserve before automatically resuming the chosen pace.
    if (this.stamina < 1e-9) {
      this.stamina = 0
      this.exhausted = true
    } else if (this.stamina >= 0.1) this.exhausted = false
  }

  #campSleep(seconds) {
    const { pit, daylight, until } = this.camp
    // Lying down spends ordinary minutes before accelerated sleep starts.
    const awake = seconds - this.sleepSeconds
    const remaining = until - daylight.minutes - awake
    if (remaining <= this.sleepSeconds * SLEEP_RATE + 1e-8) {
      this.sleepSeconds = Math.min(this.sleepSeconds, Math.max(0, remaining / SLEEP_RATE))
      this.wake()
    }
    return Math.min(this.sleepSeconds, Math.max(0, pit.fuel - awake) / SLEEP_RATE)
  }

  #restPose(seconds) {
    const suffix = this.walkClip === 'walk-female' ? '-female' : ''
    const single = this.handlingItem
    const clip = (single ? 'lie-down' : this.#action) + suffix
    const rig = this.actor.rig
    const extra = this.#action === 'sleep' ? 0 : (rig?.transferTime ?? 0)
    const duration = single ? rig.kneelTime : this.motions[clip].seconds + extra
    // Reverse an interrupted descent from its current frame. Once asleep,
    // use the full get-up action with its own timing and push off the arm.
    const reversing = (single || this.#action === 'lie-down') && this.#waking
    this.#elapsed += reversing ? -seconds : seconds
    const finished = this.#elapsed >= duration - 1e-9
    if ((reversing && this.#elapsed <= 1e-9) || ((single || this.#action === 'rise') && finished)) {
      if (single) rig.finishKneel(finished)
      this.#action = null
      this.camp = null
      this.actor.groundSlope = null
      rig?.transfer(null)
      this.speed = 0
      this.#animate(0)
      return
    }
    // Count only the part past touchdown, before wrapping the sleep clip.
    if (this.#action === 'sleep') this.sleepSeconds = seconds
    else if (finished) this.sleepSeconds = Math.max(0, this.#elapsed - duration)
    if (finished) {
      this.#elapsed = Math.max(0, this.#elapsed - duration) % this.motions['sleep' + suffix].seconds
      this.#action = 'sleep'
    }
    const resting = single ? clip : this.#action + suffix
    let time = this.#action === 'rise' ? duration - this.#elapsed : this.#elapsed
    if (single) time = Math.min(time, duration - time)
    const weight = this.#action === 'sleep' ? 1 : Math.min(1, time / BLEND)
    this.speed = approach(this.speed, 0, PICK_UP, seconds)
    this.turnRate = weight === 1 ? 0 : approach(this.turnRate, 0, TURN, seconds)
    const layers = []
    if (weight < 1) {
      this.#animate(seconds)
      for (const layer of this.actor.motion) layers.push({ ...layer, weight: layer.weight * (1 - weight) })
    }
    // Blend into the kneeling reach after the trailing knee takes weight.
    const elapsed = rig?.transfer(this.#action, this.#elapsed, layers) ?? this.#elapsed
    const remaining = 1 - layers.reduce((sum, layer) => sum + layer.weight, 0)
    layers.push({ clip: resting, phase: elapsed / this.motions[resting].seconds, weight: remaining })
    this.actor.motion = layers
  }

  stop() {
    this.#swim.stop()
    this.#approach = null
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
    this.sleepSeconds = 0
    if (this.work) {
      const interrupted = this.path.length > 0 || (this.steer && Math.hypot(...this.steer) >= 0.12)
      this.#animate(seconds)
      this.work.update(seconds, interrupted)
      return
    }
    if (this.#action) {
      if (this.path.length || (this.steer && Math.hypot(...this.steer) >= 0.12)) this.wake()
      this.#restPose(seconds)
      const warm = this.camp && !this.#waking ? this.#campSleep(seconds) : 0
      this.#energy(seconds, false, warm)
      return
    }
    const [x, , z] = actor.position
    if (this.#approach && (this.path !== this.#approach.path || this.steer)) this.#approach = null
    const manual = !this.#approach && !this.path.length
    const { way, pace } = this.#direction(x, z)
    const depth = land.depth(x, z)
    const partner = this.sparring?.position
    const fastest = this.#swim.pace * (partner ? WALK_SPEED : RUN_SPEED) / drag(depth)
    this.speed = approach(this.speed, Math.min(pace, fastest), PICK_UP, seconds)
    // Commit the weight to the feet before pushing off or walking out.
    if (actor.afloat) this.speed = Math.min(this.speed, fastest)
    let running = false
    const travel = this.#swim.coast(way, manual, this.speed)
    const facing = partner ? Math.atan2(partner[0] - x, partner[2] - z)
      : travel ?? this.#approach?.heading ?? actor.heading
    const turn = Math.atan2(Math.sin(facing - actor.heading), Math.cos(facing - actor.heading))
    this.turnRate = approach(this.turnRate, Math.max(-1, Math.min(1, turn)), TURN, seconds)
    // A swimmer turns the entire outstretched body through the water.
    const turning = TURN - 8 * (actor.afloat ?? 0)
    const angle = turn * (1 - Math.exp(-turning * seconds))
    actor.heading += this.#swim.turn(angle, seconds, depth, actor.sizes?.legs)
    // Shorter lateral steps keep the planted legs from crossing. Carry the
    // last direction through the walk-to-idle blend instead of snapping back.
    if (partner && travel !== null) {
      const offset = travel - actor.heading
      const blend = 1 - Math.exp(-14 * seconds)
      this.strideX += (Math.sin(offset) - this.strideX) * blend
      this.strideZ += (Math.cos(offset) - this.strideZ) * blend
    } else if (!partner) {
      this.strideX = 0
      this.strideZ = 1
    }
    let distance = 0
    if (travel !== null) {
      let step = this.speed * seconds
      if (partner) {
        step *= 1 - 0.52 * Math.abs(this.strideX)
        const closing = Math.cos(travel - facing)
        if (closing > 0) {
          const gap = Math.hypot(partner[0] - x, partner[2] - z) - 0.96
          step = Math.min(step, Math.max(0, gap / closing))
        }
      }
      if (this.path.length) {
        const [tx, tz] = this.path[0]
        step = Math.min(step, Math.hypot(tx - x, tz - z))
      }
      const next = land.slide([x, z], [x + Math.sin(travel) * step, z + Math.cos(travel) * step])
      actor.position = [next[0], actor.position[1], next[1]]
      distance = Math.hypot(next[0] - x, next[1] - z)
      running = pace > WALK_SPEED && distance > WALK_SPEED * seconds
      if (this.path.length && distance < step * 0.2) this.path = [] // stuck
    }
    this.#swim.update(actor, land, this.motions, seconds, way !== null && distance > 0.05 * seconds)
    this.#energy(seconds, running)
    this.#animate(seconds)
    if (this.#approach && !this.path.length && Math.abs(turn) < 0.01 && !this.moving) {
      const { goal, heading, begin } = this.#approach
      this.#approach = null
      if (Math.hypot(goal[0] - x, goal[1] - z) < 0.002) {
        actor.heading = heading
        begin()
      }
    }
  }

  #direction(x, z) {
    if (this.steer) {
      this.path = []
      const push = Math.min(1, Math.hypot(...this.steer))
      return push < 0.12
        ? { way: null, pace: 0 }
        : { way: Math.atan2(...this.steer), pace: push < 0.6 ? WALK_SPEED : this.#usual }
    }
    const arrival = this.#approach ? 0.001 : ARRIVED
    while (this.path.length) {
      const [tx, tz] = this.path[0]
      const last = this.path.length === 1
      const distance = Math.hypot(tx - x, tz - z)
      if (distance >= (last ? arrival : 0.5)) break
      // Round a corner only once the whole next leg is clear of obstacles.
      if (!last && distance > 0.001 && this.land.lineCost([x, z], this.path[1]) === Infinity) break
      // Even a short final step can be the one that starts a swim or a rise.
      if (last && distance > 0 && this.#swim.crossesThreshold(this.land.depth(tx, tz), this.actor.sizes?.legs)) break
      this.path.shift()
    }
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
    this.gait = this.sparring ? approach(this.gait, going, 16, seconds) : going
    const legs = this.actor.sizes?.legs ?? 1
    const stride = legs * (walk.speed * walk.seconds * (1 - running) + run.speed * run.seconds * running) // metres per cycle
    this.#stride = (this.#stride + (this.speed / stride) * seconds) % 1
    this.#breath = (this.#breath + seconds / idle.seconds) % 1
    this.actor.motion = [
      { clip: idleClip, phase: this.#breath, weight: 1 - this.gait },
      { clip: this.walkClip, phase: this.#stride, weight: this.gait * (1 - running) },
      { clip: runClip, phase: this.#stride, weight: this.gait * running },
    ]
    this.#swim.blend(this.actor.motion)
  }
}
