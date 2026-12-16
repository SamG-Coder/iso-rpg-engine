// Simulate a few bends per actor. The vertex shader interpolates between them, so
// the CPU cost and upload are independent of garment resolution and camera zoom.
const clamp = (x, limit) => Math.max(-limit, Math.min(limit, x))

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

export class Cloth {
  shoulder = new Spring()
  train = new Spring()
  drag = new Spring()
  lift = new Spring()
  hem = new Spring()
  flare = new Spring()

  update({ position: [x, , z], heading, motion }, time) {
    const dt = time - this.time
    const dx = x - this.x
    const dz = z - this.z
    const turn = heading - this.heading
    this.time = time
    this.x = x
    this.z = z
    this.heading = heading
    if (dt === 0) return
    // First frame, teleport, or resuming after a pause.
    if (!(dt > 0 && dt <= 0.25) || dx * dx + dz * dz > (0.08 + 7 * dt) ** 2) {
      for (const spring of [this.shoulder, this.train, this.drag, this.lift, this.hem, this.flare]) {
        spring.offset = spring.velocity = 0
      }
      return
    }

    const speed = Math.min(5, Math.hypot(dx, dz) / dt)
    const sideways = (dx * Math.cos(heading) - dz * Math.sin(heading)) / dt
    const yaw = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt
    const sway = clamp(0.023 * yaw - 0.035 * sideways, 0.15)
    let stride = 0
    for (const { phase, weight } of motion) stride += weight * Math.sin(phase * 2 * Math.PI)
    const step = stride * Math.min(speed, 2)
    // Limit the substep even on a slow frame. The train follows the upper fold
    // with a delay, while the shorter tunic reacts more quickly to the legs.
    const steps = Math.ceil(dt * 90)
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      this.shoulder.step(sway + 0.022 * step, 21, h)
      this.train.step(this.shoulder.offset, 12, h)
      this.drag.step(0.064 * speed + 0.021 * Math.abs(step), 17, h)
      this.lift.step(this.drag.offset, 11, h)
      this.hem.step(0.14 * sway - 0.009 * step, 26, h)
      this.flare.step(0.005 * speed + 0.009 * Math.abs(step), 24, h)
    }
  }

  write(data, start) {
    // Metres in local space. Keep the back of the cloak clear of the legs on recoil.
    data[start] = this.shoulder.offset
    data[start + 1] = Math.max(0, this.drag.offset)
    data[start + 2] = this.train.offset
    data[start + 3] = Math.max(0, this.lift.offset)
    data[start + 4] = this.hem.offset
    data[start + 5] = Math.max(0, this.flare.offset)
  }
}
