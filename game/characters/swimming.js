import { STEEPEST, WADE, travelHeight } from '../scene/walking.js'

const SHALLOWS = WADE - 0.08 // find footing before committing to the rise
const clamp = (x) => Math.min(1, Math.max(0, x))

function smooth(x) {
  const t = clamp(x)
  return t * t * (3 - 2 * t)
}

// Match the support plane across a stride, fading it away from the shore.
// A submerged cliff cannot provide a foothold on the face of the drop.
function bankSlope(land, x, z, depth, scale) {
  const weight = smooth(depth / 0.2) * smooth((WADE + 0.5 - depth / scale) / 0.35)
  if (!weight) return null
  const radius = 0.3 * scale
  const dx = (land.height(x + radius, z) - land.height(x - radius, z)) / (2 * radius)
  const dz = (land.height(x, z + radius) - land.height(x, z - radius)) / (2 * radius)
  const support = weight * smooth((STEEPEST + 0.2 - Math.hypot(dx, dz)) / 0.2)
  return support ? [dx * support, dz * support] : null
}

// The bed stays in Land. The actor's origin follows a virtual floor one
// waist below the surface, shared by the clips, camera and water renderer.
export class Swimming {
  #floating = false
  #progress = 0
  #direction = 0
  #moving = 0
  #stroke = 0
  #tread = 0
  #clearance = 0
  #glide = null
  plant = null

  stop() {
    this.#glide = null
  }

  // Carry a little velocity when the stick is released in open water.
  // Clicked paths and explicit stops own their endpoints.
  coast(way, manual, speed) {
    if (this.#progress < 1 || speed < 0.02 || !manual) this.stop()
    else if (way !== null) this.#glide = way
    return way ?? this.#glide
  }

  // Limit the arc swept by the outstretched hands on a sudden U-turn.
  // Keep the limit through the rise and ease it away in shallow water.
  turn(step, seconds, depth, scale = 1) {
    const wet = Math.max(this.#progress, smooth(depth / (0.6 * scale)))
    const limit = 4.5 * seconds
    const bounded = Math.max(-limit, Math.min(limit, step))
    return step + wet * (bounded - step)
  }

  // Brake for the planted part of the push-off or rise. Keep a little
  // travel so reversing direction still lets the player cross the bank.
  get pace() {
    return 1 - 0.98 * smooth(this.#progress / 0.21) * smooth((0.68 - this.#progress) / 0.23)
  }

  #floatsAt(depth, scale) {
    return depth > scale * (this.#floating ? SHALLOWS : WADE)
  }

  crossesThreshold(depth, scale = 1) {
    return this.#floatsAt(depth, scale) !== this.#floating
  }

  update(actor, land, motions, seconds, travelling) {
    const [x, , z] = actor.position
    const scale = actor.sizes?.legs ?? 1
    const depth = land.depth(x, z)
    this.#floating = this.#floatsAt(depth, scale)
    // A sudden drop in the bed should not straighten the legs in one frame.
    const clearance = smooth((depth / scale - WADE - 0.1) / 0.55)
    this.#clearance += (clearance - this.#clearance) * (1 - Math.exp(-10 * seconds))
    const ground = land.height(x, z)
    actor.position[1] = travelHeight(ground, depth, scale)
    actor.bedOffset = ground - actor.position[1]
    actor.bankSlope = bankSlope(land, x, z, depth, scale)
    if (!this.#floating && !this.#progress) return

    // Reverse the same transfer on a change of mind. Brake briefly before
    // changing direction so a mid-tuck reversal retains its momentum.
    const direction = this.#floating ? 1 : -1
    this.#direction += (direction - this.#direction) * (1 - Math.exp(-18 * seconds))
    this.#progress = clamp(this.#progress + this.#direction * seconds / motions.launch.seconds)
    if (this.#progress === 0 || this.#progress === 1) this.#direction = 0
    actor.afloat = smooth(this.#progress)

    // Keep both feet on the same patch of bed through a reversal. Ease
    // out of the lock before the heels lift, or if the bottom drops away.
    const brace = smooth((this.#progress - 0.04) / 0.18) * smooth((0.55 - this.#progress) / 0.17)
    const weight = brace * smooth((actor.bedOffset / scale + 0.18) / 0.1)
    if (!weight) this.plant = null
    else {
      this.plant ??= { x, z, heading: actor.heading }
      // Release the feet before a sharp turn can cross the legs.
      this.plant.weight = weight * smooth(Math.cos(actor.heading - this.plant.heading))
    }

    // Let go of a blocked stroke even if steering is still held. Both clocks
    // keep running so stopping and setting off again can interrupt each other.
    this.#moving += (Number(travelling) - this.#moving) * (1 - Math.exp(-4 * seconds))
    this.#stroke = (this.#stroke + seconds / motions.swim.seconds) % 1
    this.#tread = (this.#tread + seconds / motions.tread.seconds) % 1
  }

  blend(layers) {
    if (!this.#progress) return
    const transfer = smooth(this.#progress / 0.36)
    const floating = smooth((this.#progress - 0.5) / 0.5)
    const stroke = smooth(this.#moving)
    const tread = floating * (1 - stroke)
    for (const layer of layers) layer.weight *= 1 - transfer
    layers.push(
      { clip: 'launch', phase: this.#progress, weight: transfer - floating },
      { clip: 'tread', phase: this.#tread, weight: tread * (1 - this.#clearance) },
      { clip: 'tread-deep', phase: this.#tread, weight: tread * this.#clearance },
      { clip: 'swim', phase: this.#stroke, weight: floating * stroke },
    )
  }
}
