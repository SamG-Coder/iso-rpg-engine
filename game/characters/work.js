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
    this.elapsed = Math.max(0, Math.min(action.duration, this.elapsed + (reverse ? -seconds : seconds)))
    const t = this.elapsed
    const actor = walker.actor
    const pose = {
      lateral: 0, drop: 0, shift: 0, pelvis: 0, twist: 0, lean: 0, rise: 0,
      ready: 0, lift: 0, block: 0, guardHigh: 0, accent: 0, bounce: 0,
      follow: 0, sweep: 0, guardSide: 0, reaction: 0, extend: 0, hands: {},
    }
    action.sample(pose, t, walker)
    this.pose = pose
    actor.position[1] = this.floor + pose.rise * (actor.sizes?.legs ?? 1)
    if (!this.committed && t >= action.contact) {
      this.committed = true
      action.commit()
    }
    if ((reverse && !t) || t >= action.duration) {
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
      sway(tilt)
    },
  }
}

export function chop(slot, low, sway) {
  const beats = low ? 2 : 3
  const contact = beats - 0.26
  return {
    label: low ? 'Cutting wood' : 'Felling tree', contact, duration: contact + (low ? 0.68 : 1.29),
    sample(pose, t) {
      const phase = t < beats ? t % 1 : 1
      const drive = pulse(phase, 0.34, 0.74, 0.75, 1)
      const load = pulse(phase, 0, 0.31, 0.34, 0.68)
      const weight = pulse(t, 0, 0.3, contact + 0.1, contact + 0.66)
      const sign = slot.sign
      pose.lean = (low ? 0.62 : 0.12) * weight + 0.21 * drive
      pose.drop = (low ? 0.32 : 0.035) * weight + 0.056 * drive
      pose.pelvis = sign * (load - drive) * 0.83
      pose.twist = sign * (load - drive) * 0.48
      pose.hands[slot.side] = {
        point: [
          sign * (0.31 + 0.08 * load - 0.19 * drive),
          (low ? 0.8 : 1.15) + 0.44 * load - (low ? 0.43 : 0.27) * drive,
          0.27 + 0.19 * drive,
        ],
        weight, pitch: 0.59 - 1.04 * load + (low ? 1.63 : 1.02) * drive,
      }
      const impact = Math.max(0, phase - 0.74)
      sway(0.025 * Math.sin(impact * 24) * Math.exp(-12 * impact), ease((t - contact) / 1.18))
    },
  }
}
