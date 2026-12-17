// Paired acting for the sparring minigame. Each silhouette has its own timing,
// but both performers use the same normalized clock for the scoring beat.
export const CONTACT = 0.58
export const GUARD_RISE = 0.22
export const DISTANCE = 1.43

const light = { peak: 0.39, settle: 0.86, twist: 0.32, weight: 0.75, advance: 0.055 }
const long = { peak: 0.34, settle: 0.94, twist: 0.45, weight: 0.9 }
const shared = { peak: 0.29, settle: 1, twist: 0.24, weight: 1.2 }
const broad = { peak: 0.36, settle: 0.92, twist: 0.2, weight: 1 }

export const STYLES = { light, long, shared, broad }

function ease(value) {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

function envelope(t, start, peak, end) {
  return ease((t - start) / (peak - start)) - ease((t - peak) / (end - peak))
}

// The supporting slot of a shared item is implicit. Only the lead ever
// contributes a track, even when it swaps hands.
export function gestureFor(slots) {
  let lead
  let guard
  for (const item of slots.values()) {
    if (!lead || (item.prop.power ?? 0) > (lead.prop.power ?? 0)) lead = item
    if (item.prop.guard && (!guard || item.prop.guard > guard.prop.guard)) guard = item
  }
  return { lead, guard: guard ?? lead, style: lead?.prop.style ?? light }
}

// Side is in actor space (+X is the character's left). Keep the direction
// independent of the hand chosen in the backpack.
export const MOVES = [
  { name: 'Right slash', cost: 12, zone: 'Left', side: -1, high: 0, reach: 0, seconds: 1.6 },
  { name: 'Left slash', cost: 12, zone: 'Right', side: 1, high: 0, reach: 0, seconds: 1.6 },
  { name: 'Thrust', cost: 10, zone: 'Centre', side: 0, high: 0, reach: 1, seconds: 1.36 },
  { name: 'Overhead', cost: 16, zone: 'High', side: 0, high: 1, reach: 0, seconds: 1.84 },
]

// A one-dimensional collision between animation tracks. Sample the slope of
// the smoothstep at its midpoint, then split the impulse by effective mass.
export function impactFor(move, source, recipient, blocked) {
  const a = source.style.weight
  const b = blocked ? 2 * (recipient.guard?.prop.style?.weight ?? recipient.style.weight) : recipient.style.weight
  const speed = 1.5 / (2 * (CONTACT - source.style.peak) * move.seconds)
  const impulse = (blocked ? 1.48 : 1.05) * speed / (1 / a + 1 / b)
  return { source: impulse / a, recipient: impulse / b }
}

// Closed form underdamped response with zero initial displacement. Evaluating
// from the crossing time keeps skipped frames from delaying either response.
function spring(time, speed, frequency) {
  if (time <= 0) return 0
  return speed * Math.exp(-10 * time) * Math.sin(frequency * time) / frequency
}

const channels = ['lean', 'twist', 'pelvis', 'drop', 'shift', 'ready', 'accent', 'follow', 'block',
  'checked', 'bounce', 'reaction', 'sweep', 'lift', 'extend', 'guardSide', 'guardHigh', 'lateral',
  'stepX', 'stepZ', 'stepLift', 'focus', 'contactX', 'contactY', 'intercept', 'stop']

export function sampleGesture(pose, phase, active, guardStart, move, impact, joining = false) {
  const { peak, settle, twist, weight } = pose.style
  const blocked = guardStart !== null
  // Enter a linked gesture partway through its preparation. The incoming
  // arm stays lifted through the turn, with the original scoring beat.
  const start = joining ? -1.5 * peak : 0
  const ready = active ? envelope(phase, start, peak, CONTACT) : 0
  const accent = active ? envelope(phase, peak, CONTACT, settle) : 0
  const follow = active ? envelope(phase, peak + 0.025, CONTACT + 0.065, 1) : 0
  // Weight transfer leads the chest, which in turn leads the hands.
  const load = active ? envelope(phase, start, peak - 0.075, CONTACT - 0.045) : 0
  const drive = active ? envelope(phase, peak - 0.075, CONTACT - 0.045, settle) : 0
  const block = !active && blocked ? ease((phase - guardStart) / GUARD_RISE) * (1 - ease((phase - 0.73) / 0.27)) : 0
  const time = (phase - CONTACT) * move.seconds
  const speed = active ? impact?.source : impact?.recipient
  const decay = 1 - ease((phase - 0.86) / 0.14)
  const bounce = spring(time, speed ?? 0, blocked ? 24 : 17) * 14 * decay
  const reaction = active ? 0 : spring(time, speed ?? 0, 12) * 20 * decay
  const sign = pose.lead?.sign ?? -1
  const direction = move.side || sign * (move.high ? 0.45 : 0.22)
  const turn = direction * twist
  const response = direction * (0.2 * block - 0.14 * reaction)
  pose.pelvis = turn * (load - drive) + response
  pose.twist = 0.55 * (turn * (ready - accent) + response) + 0.45 * pose.pelvis
  pose.lean = 0.16 * accent - 0.1 * load - 0.22 * reaction + 0.09 * block - 0.07 * bounce
  pose.drop = weight * (0.045 * load + 0.065 * drive) + 0.052 * block + 0.055 * Math.abs(reaction)
  pose.shift = (0.057 + (pose.style.advance ?? 0)) * drive - 0.048 * load - 0.08 * reaction - 0.02 * bounce
  pose.ready = ready
  pose.accent = accent
  pose.follow = follow
  pose.block = block
  pose.checked = active && blocked ? accent * ease(time / 0.11) : 0
  pose.bounce = bounce
  pose.reaction = reaction
  pose.sweep = move.side * (ready - 0.62 * follow)
  pose.lift = move.high * ready
  pose.extend = move.reach * accent
  pose.guardSide = -move.side * block
  pose.guardHigh = move.high * block
  pose.focus = active ? envelope(phase, peak, CONTACT, 0.76) : 0
  pose.intercept = 0
  pose.stop = 0
  pose.contactX = 0.11 * move.side
  pose.contactY = 1.25 + 0.16 * move.high

  pose.lateral = 0
  pose.stepX = 0
  pose.stepZ = 0
  pose.stepLift = 0
  pose.stepSide = 0
  return pose
}

// Capture the rendered pose and its velocity, including any unfinished blend.
// Blend local channels before IK so both palms still share a rigid attachment.
export class GestureTransition {
  #last
  #velocity = {}
  #from
  #momentum
  #duration = 0
  #elapsed = 0

  constructor(pose) {
    this.#last = { ...pose }
    for (const key of channels) this.#velocity[key] = 0
  }

  start(duration) {
    this.#from = { ...this.#last }
    this.#momentum = { ...this.#velocity }
    this.#duration = duration
    this.#elapsed = 0
  }

  apply(pose, seconds) {
    this.#elapsed += seconds
    if (this.#elapsed < this.#duration) {
      const t = this.#elapsed / this.#duration
      const mix = ease(t)
      // Unit initial slope, then damp the outgoing motion before settling
      // at the incoming track's position and velocity.
      const carry = this.#elapsed * (1 - t) ** 3
      if (!pose.stepSide) pose.stepSide = this.#from.stepSide
      for (const key of channels) {
        const value = this.#from[key]
        pose[key] = value + (pose[key] - value) * mix + this.#momentum[key] * carry
      }
    }
    if (seconds > 0) {
      for (const key of channels) {
        this.#velocity[key] = (pose[key] - this.#last[key]) / seconds
        this.#last[key] = pose[key]
      }
      this.#last.stepSide = pose.stepSide
    }
  }
}

export const EVASIONS = [
  { name: 'Step left', cost: 12, side: 1, back: 0, dip: 0.1 },
  { name: 'Step right', cost: 12, side: -1, back: 0, dip: 0.1 },
  { name: 'Backstep', cost: 14, side: 0, back: 1, dip: 0.1 },
  { name: 'Duck', cost: 9, side: 0, back: 0, dip: 0.26 },
  { name: 'Weave', cost: 13, side: 0, back: 0, dip: 0.19 },
]

export function evade(pose, move, phase) {
  const amount = ease(phase / 0.36) * (1 - ease((phase - 0.57) / 0.43))
  const weave = move.name === 'Weave' ? Math.cos(Math.PI * phase) * amount : 0
  pose.lateral = 0.29 * move.side * amount + 0.27 * weave
  pose.shift = -0.32 * move.back * amount
  pose.drop = move.dip * amount
  pose.lean = (move.back ? -0.14 : move.dip) * amount
  pose.twist = 0.55 * weave - 0.19 * move.side * amount
  pose.pelvis = pose.twist
  pose.ready = 0.34 * amount
  pose.stepSide = move.side || -move.back
  const step = ease(phase / 0.32) * (1 - ease((phase - 0.62) / 0.38))
  pose.stepX = move.side * 0.35 * step
  pose.stepZ = -move.back * 0.38 * step
  pose.stepLift = Math.sin(Math.PI * step) * 0.08
}

export function offsetFor(pose, slot) {
  const { ready, accent, follow, reaction, block, bounce, checked, lift, extend } = pose
  const { style } = slot.prop
  const sweep = slot.sign * pose.sweep
  const both = style === shared
  const wide = style === broad
  const offset = { up: 0, forward: 0, across: 0, pitch: 0, yaw: 0 }
  if (slot === pose.lead) {
    if (both) {
      offset.up = 0.16 * ready + 0.12 * lift + 0.035 * follow
      offset.forward = -0.105 * accent + 0.015 * extend - 0.035 * bounce
      offset.across = -0.11 * sweep + 0.03 * follow
      offset.pitch = -0.29 * ready - 0.38 * lift + 0.84 * accent - 0.16 * bounce
      offset.yaw = 0.64 * sweep - 0.24 * extend
    } else {
      offset.up = (style === long ? 0.39 : 0.34) * ready + 0.21 * lift + 0.35 * follow + 0.11 * reaction
      offset.forward = 0.1 * ready + (style === long ? 0.17 : 0.32) * accent + 0.045 * extend - 0.16 * checked - 0.06 * bounce
      offset.across = 0.13 * accent + 0.07 * ready - 0.15 * sweep
      offset.pitch = -0.54 * ready - 0.42 * lift + 0.42 * accent - 0.12 * checked - 0.14 * bounce
      offset.yaw = (style === long ? 0.86 : 0.68) * sweep - 0.31 * extend
    }
  } else {
    offset.up = 0.13 * ready + 0.08 * follow
    offset.forward = 0.09 * ready
    offset.pitch = 0.2 * follow
  }
  if (slot === pose.guard) {
    const side = slot.sign * pose.guardSide
    offset.up += (both ? 0.045 : wide ? 0.34 : 0.27) * block + 0.08 * pose.guardHigh - 0.045 * bounce * block
    offset.forward += (both ? 0.05 : 0.27) * block - 0.07 * bounce * block
    offset.across += (both ? 0.035 : 0.17) * block - (both ? 0.04 : 0.105) * side
    offset.pitch -= (wide ? 0.28 : 0.18) * block + 0.25 * pose.guardHigh
    offset.yaw += (wide ? -1.17 : -0.68) * block + 0.31 * side
  }
  return offset
}
