// Simulate a few bends per actor. The vertex shader interpolates between them, so
// the CPU cost and upload are independent of garment resolution and camera zoom.
const clamp = (x, limit) => Math.max(-limit, Math.min(limit, x))
// A free end swings as a short pendulum. Fabric stiffness adds a restoring
// force to gravity. The lengths are measured from the last supporting fold.
const frequency = (length, stiffness) => Math.sqrt(9.81 / length + stiffness)
const cape = frequency(0.96, 90)
const skirt = frequency(0.39, 420)
const locks = frequency(0.32, 110)

const HEM = 0.6 // metres above the soles, where skirts and tunics end

class Spring {
  offset = 0
  velocity = 0

  step(target, frequency, dt) {
    // Damped oscillator, semi-implicit Euler. Frequency is in radians/second.
    const force = frequency * (target - this.offset) - 1.25 * this.velocity
    this.velocity += dt * frequency * force
    this.offset += dt * this.velocity
  }
}

// Track each elbow in the chest's frame so leaning or turning the whole
// character doesn't pull the mantle. The bound edge trails the sleeve slightly.
class Sleeve {
  lag = new Spring()
  out = 0
  forward = 0

  update(pose, chest, arm, side, reset) {
    // Rest elbow on the shared figure, transformed by the upper arm skin matrix.
    const x = side * 0.371
    const relative = (k) =>
      pose[arm + k] * x +
      pose[arm + 4 + k] * 1.228 -
      pose[arm + 8 + k] * 0.01 +
      pose[arm + 12 + k] -
      pose[chest + 12 + k]
    const dx = relative(0),
      dy = relative(1),
      dz = relative(2)
    const along = (axis) => dx * pose[axis] + dy * pose[axis + 1] + dz * pose[axis + 2]
    this.out = clamp(side * along(chest) - 0.24, 0.1)
    this.forward = clamp(along(chest + 8) + 0.03, 0.2)
    if (reset) {
      this.lag.offset = this.forward
      this.lag.velocity = 0
    }
  }

  write(data, start) {
    data[start] = this.out
    data[start + 1] = 0.75 * this.forward + 0.25 * this.lag.offset
  }
}

export class Cloth {
  left = new Sleeve()
  right = new Sleeve()
  shoulder = new Spring()
  train = new Spring()
  drag = new Spring()
  lift = new Spring()
  hem = new Spring()
  flare = new Spring()
  swing = new Spring()
  trail = new Spring()

  update({ position: [x, , z], heading, motion, skeleton, soak, afloat: swimming = 0, bankSlope }, time, pose) {
    const dt = time - this.time
    const dx = x - this.x
    const dz = z - this.z
    const turn = heading - this.heading
    this.time = time
    this.x = x
    this.z = z
    this.heading = heading
    const reset = !(dt >= 0 && dt <= 0.25) || dx * dx + dz * dz > (0.08 + 7 * dt) ** 2
    if (pose && skeleton?.names) {
      const chest = skeleton.names.indexOf('chest') * 16
      const left = skeleton.names.indexOf('upperarm.L') * 16
      const right = skeleton.names.indexOf('upperarm.R') * 16
      if (chest >= 0 && left >= 0 && right >= 0) {
        this.left.update(pose, chest, left, 1, reset)
        this.right.update(pose, chest, right, -1, reset)
      }
    }
    let stride = 0
    let clearance = 0
    let running = 0
    for (const { clip, phase, weight } of motion) {
      stride += weight * Math.sin(phase * 2 * Math.PI)
      // The trailing boot can reach the cape before air drag builds up.
      // Blend the clearance of each gait with the same weights as the rig.
      if (clip === 'walk' || clip === 'walk-female') clearance += weight * 0.15
      if (clip === 'run' || clip === 'run-female') running += weight
    }
    // A swap or teleport can put a new garment in the middle of a stride.
    if (reset) {
      for (const spring of [
        this.shoulder,
        this.train,
        this.drag,
        this.lift,
        this.hem,
        this.flare,
        this.swing,
        this.trail,
      ]) {
        spring.offset = spring.velocity = 0
      }
      this.lift.offset = clearance + running * 0.38
      this.flare.offset = running * 0.085
    }
    if (reset || dt === 0) return

    const speed = Math.min(5, Math.hypot(dx, dz) / dt)
    // Wet cloth is heavy: it swings slowly and clings. Where the water reaches it, it floats up.
    const heavy = soak?.at(HEM) ?? 0
    const afloat = Math.min(1, Math.max(0, ((soak?.depth ?? 0) - HEM + 0.05) / 0.25))
    const loose = 1 - 0.65 * heavy * (1 - afloat)
    const slow = skirt * (1 - 0.45 * Math.max(heavy, afloat))
    const drift = afloat * Math.sin(time * 1.7)
    // The surface lifts a wader's hem. Once horizontal, the flow trails
    // it behind the hips instead of spreading the skirt like a bell.
    const buoyancy = afloat * (0.075 - 0.065 * swimming)
    const sideways = (dx * Math.cos(heading) - dz * Math.sin(heading)) / dt
    const yaw = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt
    const sway = clamp(0.023 * yaw - 0.035 * sideways, 0.15)
    const step = stride * Math.min(speed, 2)
    // Limit the substep even on a slow frame. The train follows the upper fold
    // with a delay, while the shorter tunic reacts more quickly to the legs.
    const steps = Math.ceil(dt * 90)
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      this.left.lag.step(this.left.forward, 24, h)
      this.right.lag.step(this.right.forward, 24, h)
      this.shoulder.step(sway + 0.022 * step, 21, h)
      this.train.step(this.shoulder.offset, cape, h)
      this.drag.step(0.064 * speed + 0.021 * Math.abs(step), 17, h)
      this.lift.step(this.drag.offset, cape, h)
      this.hem.step((0.14 * sway - 0.009 * step) * loose + 0.02 * drift, slow, h)
      this.flare.step((0.005 * speed + 0.009 * Math.abs(step)) * loose + buoyancy + 0.012 * drift, slow, h)
      this.swing.step(0.42 * sway + 0.018 * step, locks, h)
      this.trail.step(0.015 * speed + 0.012 * Math.abs(step), locks, h)
    }
    this.lift.offset = Math.max(clearance + running * 0.38, this.lift.offset)
    // Make room for the driving knee and the recovering heel even during acceleration.
    const uphill = bankSlope ? bankSlope[0] * Math.sin(heading) + bankSlope[1] * Math.cos(heading) : 0
    const climbing = Math.min(1, clearance / 0.15) * Math.min(1, uphill / 0.45)
    this.flare.offset = Math.max(running * 0.085, climbing * 0.08, this.flare.offset)
  }

  write(data, start) {
    // Metres in local space. Keep the back of the cloak clear of the legs on recoil.
    data[start] = this.shoulder.offset
    data[start + 1] = Math.max(0, this.drag.offset)
    data[start + 2] = this.train.offset
    data[start + 3] = Math.max(0, this.lift.offset)
    data[start + 4] = this.hem.offset
    data[start + 5] = Math.max(0, this.flare.offset)
    data[start + 6] = this.swing.offset
    data[start + 7] = Math.max(0, this.trail.offset)
    this.left.write(data, start + 8)
    this.right.write(data, start + 10)
  }
}
