import { otherHand } from './inventory.js'

// A work action owns one clock. Scene changes happen at cues crossed by that
// clock, even when a frame spans the cue. Movement reverses an uncommitted reach.
export class Work {
  elapsed = 0
  cancelled = false
  committed = false

  constructor(walker, action) {
    this.walker = walker
    this.action = action
    this.label = action.label
    this.floor = walker.actor.position[1]
    walker.stop()
    walker.work = this
    this.update(0)
  }

  update(seconds, interrupted) {
    const { walker, action } = this
    if (interrupted) this.cancelled = true
    const reverse = this.cancelled && !this.committed
    // A repeated action should release the current pose, without replaying
    // earlier contacts in reverse. Single reaches still retrace their path.
    const releasing = reverse && action.release
    if (releasing) this.releaseTime = (this.releaseTime ?? 0) + seconds
    else this.elapsed = Math.max(0, Math.min(action.duration, this.elapsed + (reverse ? -seconds : seconds)))
    const t = this.elapsed
    const actor = walker.actor
    const pose = {
      lateral: 0, drop: 0, shift: 0, pelvis: 0, twist: 0, lean: 0, rise: 0,
      ready: 0, lift: 0, block: 0, guardHigh: 0, accent: 0, bounce: 0,
      follow: 0, sweep: 0, guardSide: 0, reaction: 0, extend: 0, hands: {},
    }
    const fade = releasing ? ease(this.releaseTime / action.release) : 0
    action.sample(pose, t, walker, fade)
    this.pose = pose
    actor.position[1] = this.floor + pose.rise * (actor.sizes?.legs ?? 1)
    // Repeated 1/60 steps can land a few ulps short of the contact frame.
    if (!this.committed && t + 1e-9 >= action.contact) {
      this.committed = true
      action.commit()
    }
    if ((reverse && !t) || fade === 1 || t >= action.duration) {
      walker.work = null
      actor.position[1] = this.floor
      if (this.committed) action.finish?.()
      if (!this.cancelled) action.next?.()
    }
  }
}

const ease = (t) => {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}
const pulse = (t, a, b, c, d) => ease((t - a) / (b - a)) - ease((t - c) / (d - c))

export function pluck(side, height) {
  const sign = side === 'L' ? 1 : -1
  return {
    duration: 1.65, contact: 0.87,
    sample(pose, t) {
      const lean = pulse(t, 0, 0.64, 0.88, 1.54)
      const reach = pulse(t, 0.12, 0.76, 0.88, 1.43)
      const pull = ease((t - 0.87) / 0.4)
      pose.drop = lean * (0.14 + 0.52 * (1 - height))
      pose.shift = -0.07 * lean
      pose.lean = 0.42 * lean - 0.08 * pull * lean
      pose.pelvis = -sign * lean * 0.43
      pose.twist = -sign * (reach * 0.32 - pull * 0.19 * lean)
      pose.hands[side] = {
        point: [sign * (0.08 + 0.23 * pull), height + (1 - height) * pull, 0.54 - 0.38 * pull],
        weight: pulse(t, 0.1, 0.66, 1.28, 1.65),
        bundle: 1,
      }
    },
  }
}

// Establish the stance before reaching past the knee. Start lifting the
// hand just ahead of the hips and draw it in towards the belt on the rise.
export function scoop(side, ground) {
  const sign = side === 'L' ? 1 : -1
  return {
    duration: 1.68, contact: 0.8,
    sample(pose, t) {
      const squat = pulse(t, 0, 0.72, 0.86, 1.56)
      const hinge = pulse(t, 0.06, 0.76, 0.9, 1.63)
      const reach = pulse(t, 0, 0.42, 1.4, 1.68)
      const lower = ease((t - 0.09) / 0.7)
      const lift = ease((t - 0.82) / 0.6)
      pose.drop = (0.49 + 0.026 - ground) * squat
      pose.shift = -0.16 * squat
      pose.kneeOut = 0.14 * squat
      pose.hinge = 0.85 * hinge
      pose.roll = -sign * 0.44 * hinge
      pose.lean = 0.73 * hinge
      pose.twist = -sign * 0.18 * hinge
      pose.hands[side] = {
        point: [
          sign * (0.36 + 0.1 * pulse(t, 0, 0.42, 0.42, 0.78) - 0.04 * lift),
          ground + (0.94 - ground) * (1 - lower + lift),
          0.15 + 0.23 * lower - 0.24 * lift,
        ],
        pitch: 2.25 - 0.12 * lift,
        weight: reach,
        bundle: ease((t - 0.8) / 0.34),
      }
    },
  }
}

// Lower the material from the belt, release it over the near rim, then
// withdraw the empty hand. Cancelling before release returns it to the bag.
export function placeMaterial(side, height, hands, material, destinations) {
  const reach = scoop(side, height)
  let carrying = false
  return {
    duration: reach.duration,
    contact: reach.duration - reach.contact,
    sample(pose, t, walker) {
      reach.sample(pose, reach.duration - t)
      const hand = pose.hands[side]
      hand.bundle = 1
      hand.settle = ease((t - this.contact + 0.21) / 0.19)
      const show = hand.weight === 1 && !walker.work.committed && t + 1e-9 < this.contact
      if (show === carrying) return
      if (show) {
        const pieces = destinations().map((destination) => ({ destination }))
        hands.liftBundle(material, pieces.length, pieces)
      } else hands.stowBundle()
      carrying = show
    },
  }
}

// Use the same planted kneel and mirrored reach as picking up equipment.
export function gatherLow(side) {
  const duration = 3.6
  return {
    duration, contact: duration / 2,
    sample(pose, t, walker) {
      const { actor, walkClip } = walker
      const down = Math.min(t, duration - t)
      const weight = ease(down / 0.32)
      const reach = ease((down - 1.15) / 0.65)
      const clip = walkClip === 'walk-female' ? 'lie-down-female' : 'lie-down'
      actor.motion = [
        ...actor.motion.map((layer) => ({ ...layer, weight: layer.weight * (1 - weight) })),
        { clip, phase: Math.min(95 / 60, down * 1.32) / walker.motions[clip].seconds, weight: weight - reach },
        { clip: side === 'L' ? 'kneel-left' : 'kneel-right', phase: reach / 2, weight: reach },
      ]
    },
  }
}

// Move each contact up in world space on alternate beats. Subtracting
// root travel keeps the supporting foot and hand still between reaches.
export function climb(sway) {
  return {
    label: 'Climbing', duration: 4.36, contact: 2.62,
    sample(pose, t, walker) {
      walker.work.label = t < 2.12 ? 'Climbing' : t < 3.16 ? 'Shaking branches' : 'Jumping down'
      const step = (start) => ease((t - start) / 0.42)
      const grip = pulse(t, 0, 0.44, 3.16, 3.57)
      const balance = pulse(t, 3.16, 3.63, 3.84, 4.36)
      const brace = pulse(t, 0.26, 0.71, 3.1, 3.63)
      const airborne = Math.max(0, Math.min(1, (t - 3.18) / 0.57))
      const landing = pulse(t, 3.75, 3.92, 3.94, 4.36)
      const shake = pulse(t, 2.06, 2.31, 2.99, 3.26) * Math.sin((t - 2.1) * 15)
      const tilt = 0.046 * shake
      const up = 0.28 * (step(0.54) + step(0.96) + step(1.38) + step(1.8))
      pose.rise = up * (1 - airborne ** 2) + 0.44 * airborne * (1 - airborne)
      pose.shift = 0.16 * brace - 0.07 * landing
      pose.drop = 0.15 * brace + 0.08 * balance + 0.205 * landing + 0.09 * pulse(t, 0.1, 0.4, 0.41, 0.85)
      pose.lean = 0.21 * grip + 0.14 * balance + 0.32 * landing
      pose.lateral = 0.04 * brace * Math.sin((t - 0.45) * 7.48) + 0.043 * shake
      pose.twist = shake * 0.2
      pose.feet = {}
      pose.kneeOut = brace
      for (const [side, sign] of [['L', 1], ['R', -1]]) {
        const lead = side === 'L'
        const raise = lead ? step(0.27) + step(1.11) : step(0.69) + step(1.53)
        const lift = lead ? step(0.44) + step(1.28) : step(0.86) + step(1.7)
        const planted = step(lead ? 0.27 : 0.69) * (1 - ease((t - 3.13) / 0.57))
        pose.feet[side] = [
          sign * 0.09 * planted,
          (0.56 * raise - up) * brace + (lead ? 0.1 : 0.06) * pulse(t, 3.18, 3.46, 3.48, 3.75),
          (lead ? 0.28 : 0.35) * planted,
        ]
        // The trunk pivots at ground level. Each palm follows its own
        // contact height so the swinging trunk cannot pass through it.
        const height = 1.37 + 0.56 * lift - up - 0.24 * balance - 0.3 * landing
        pose.hands[side] = {
          weight: Math.min(1, grip + balance),
          point: [
            sign * (0.16 + 0.36 * balance) + (pose.rise + height) * Math.sin(tilt),
            height,
            0.49 - 0.28 * balance,
          ],
        }
      }
      // The crown follows the grip a fraction of a beat later, then
      // rebounds as the climber lets go.
      const bend = 0.036 * pulse(t, 2.14, 2.39, 3.07, 3.56) * Math.sin((t - 2.18) * 15)
      sway(t > 2.06 && t < 3.56 ? { shake: tilt, bend, fall: 0 } : null)
    },
  }
}

// Stance distances in body units, shared with the approach planner.
export const TREE_REACH = 0.74
export const LOG_REACH = 0.66
export const TREE_HEIGHT = 0.96

// Contacts from the 60 fps exposure sheet, sampled on the work clock.
// The short middle stroke carries directly into the larger final lift.
const felling = [
  { hit: 68 / 60, lift: 0.94 },
  { hit: 134 / 60, lift: 0.84 },
  { hit: 208 / 60, lift: 1 },
]
const splitting = [
  { hit: 76 / 60, lift: 0.92 },
  { hit: 154 / 60, lift: 1 },
]

export function chop(slot, low, sway, logCentre = 0.164) {
  const strokes = low ? splitting : felling
  const contact = strokes.at(-1).hit
  const { side, sign } = slot
  const other = otherHand(side)
  return {
    label: low ? 'Cutting wood' : 'Felling tree',
    contact, duration: contact + (low ? 1.02 : 1.94), release: 0.44,
    sample(pose, t, walker, fade = 0) {
      const scale = walker.actor.sizes?.legs ?? 1
      const weight = (1 - fade) * pulse(t, 0, 0.39, contact + 0.35, contact + 0.96)
      const stroke = strokes.find(({ hit }) => t <= hit + 0.43) ?? strokes.at(-1)
      const time = t - stroke.hit
      // Hips lead the chest and wrist. The knees continue to bend for
      // two frames while the tool stays in contact.
      const load = pulse(time, -0.66, -0.42, -0.41, -0.09) * stroke.lift
      const turn = pulse(time, -0.37, -0.045, 0.055, 0.42)
      const press = pulse(time, -0.32, 0.035, 0.09, 0.43)
      const lift = pulse(time, -0.65, -0.37, -0.35, -0.015) * stroke.lift
      const swing = ease((time + 0.34) / 0.34)
      const drive = swing * swing - ease((time - 0.035) / 0.39)
      const arc = Math.sin(Math.PI * swing)
      const recoil = pulse(time, 0.035, 0.11, 0.11, 0.36)

      // Step out once, then transfer weight between fixed ankle targets.
      const step = pulse(t, 0.09, 0.37, contact + 0.48, contact + 0.84)
      const stride = step * (1 - fade)
      const clearance = 0.046 * Math.sin(Math.PI * stride)
      pose.feet = { [other]: [-sign * 0.09 * stride, clearance, 0.14 * stride] }
      pose.lead = slot
      pose.ready = 0.36 * weight
      pose.lift = lift * weight
      pose.accent = turn * weight
      pose.lateral = sign * weight * (0.044 * load - 0.059 * turn)
      pose.shift = weight * (low ? -0.085 - 0.065 * load + 0.045 * press : -0.055 * load + 0.051 * press)
      // A pile can be up to three logs high when landing space is limited.
      const depth = (logCentre + 0.4107) / scale
      const crouch = Math.max(-0.07, 0.84 - depth)
      pose.drop = weight * (low ? 0.17 - 0.081 * load + crouch * press : 0.073 - 0.023 * load + 0.105 * press)
      pose.kneeOut = weight * (low ? 0.36 : 0.15)
      pose.pelvis = sign * weight * (low ? 0.58 : 1.05) * (load - turn)
      pose.twist = sign * weight * (low ? 0.28 : 0.53) * (lift - press)
      pose.lean = weight * (low ? 0.39 - 0.32 * load + 0.46 * press : 0.14 - 0.12 * load + 0.26 * press)
      pose.roll = -sign * weight * (0.076 * lift - 0.08 * press)

      // The grip is in body units. The rigid props keep their world size.
      const height = low ? depth : TREE_HEIGHT - 0.124 / scale
      const reach = low ? LOG_REACH - 0.218 / scale : TREE_REACH - 0.3405 / scale
      const ready = low ? 1.03 : 1.12
      pose.hands[side] = {
        point: [
          sign * (0.31 * (1 - drive) + (low ? -0.07 : 0.14) * lift + 0.04 * arc),
          ready + (low ? 0.69 : 0.42) * lift + (height - ready) * drive + 0.035 * recoil,
          0.32 - (low ? 0.055 : 0.17) * lift + (reach - 0.32) * drive + (low ? 0.18 : -0.19 * swing) * arc - 0.035 * recoil,
        ],
        weight,
        pitch: 0.48 - (low ? 1.12 : 0.92) * lift + (low ? 1.42 : 0.29) * drive - 0.13 * recoil,
        yaw: sign * (low ? 0.09 : 0.48) * lift, spin: -Math.PI / 2,
      }
      pose.hands[other] = {
        point: [
          -sign * (0.34 + 0.12 * press),
          1.02 + 0.15 * load - (low ? 0.37 : 0.11) * press,
          0.27 + 0.09 * load - 0.11 * turn,
        ],
        weight, pitch: 1.23,
      }
      if (!low) {
        // Each blow sends a slower wave up the trunk. Once the hinge
        // gives way gravity accelerates the fall into a short rebound.
        const wave = (age, rate, damping) => age > 0 ? Math.sin(age * rate) * Math.exp(-age * damping) : 0
        const shock = (delay, rate, damping) => strokes.reduce((sum, { hit, lift }) =>
          sum + lift * wave(t - hit - delay, rate, damping), 0) * (1 - fade)
        const progress = Math.max(0, Math.min(1, (t - contact - 0.14) / 1.31))
        const impact = t - contact - 1.45
        const shake = 0.022 * shock(0, 25, 10)
        const fall = progress ** 2.5 * Math.PI / 2 - 0.093 * Math.abs(wave(impact, 16, 7))
        const bend = 0.028 * shock(0.07, 14, 6) - 0.065 * Math.sin(2 * fall) + 0.08 * wave(impact, 19, 6)
        sway(t > strokes[0].hit && fade < 1 ? { shake, fall, bend } : null)
      }
    },
  }
}
