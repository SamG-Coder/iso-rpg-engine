const MINUTES = 24 * 60
export const SLEEP_RATE = 24 // game minutes per second asleep
const DAWN = 5 * 60
const DUSK = 20.5 * 60
const STILL_INTERVAL = 30 // game minutes, giving a stationary view time to finish tracing
const SUN_SPEED = 12 // game minutes per second when catching up after standing still

// Keep the original afternoon light in the creator. The clock starts on entering the world.
export class Daylight {
  minutes = 17 * 60 // absolute time so a scheduled wake survives midnight
  #lit = this.minute
  #target = this.minute
  elapsed = 0 // game minutes advanced this frame, including across midnight

  // Return whether to refresh the light. A stationary scene needs over 512
  // frames of stable sunlight before the renderer can draw just actors and water.
  advance(seconds, asleep = 0, moving = false) {
    const previous = this.minute
    const awake = seconds - asleep
    this.elapsed = awake + asleep * SLEEP_RATE
    this.minutes += this.elapsed
    const interval = moving || asleep > 0 ? 1 : STILL_INTERVAL
    const refresh = Math.floor(previous / interval) !== Math.floor(this.minute / interval)
    if (refresh) this.#target = this.minute
    // Ease the sun and sky exposure through a stationary half-hour step.
    // Sleep already advances the sky every game minute.
    const gap = (this.#target - this.#lit + MINUTES) % MINUTES
    if (asleep || gap <= seconds * SUN_SPEED) this.#lit = this.#target
    else this.#lit = (this.#lit + seconds * SUN_SPEED) % MINUTES
    return refresh
  }

  get minute() {
    return Math.floor(this.minutes + 1e-8) % MINUTES
  }

  get nextDawn() {
    const today = Math.floor(this.minutes / MINUTES) * MINUTES + DAWN
    return this.minutes < today - 1e-8 ? today : today + MINUTES
  }

  get time() {
    const hours = Math.floor(this.minute / 60)
    return String(hours).padStart(2, '0') + ':' + String(this.minute % 60).padStart(2, '0')
  }

  get sun() {
    return this.#sunAt(this.minute)
  }

  get light() {
    return this.#sunAt(this.#lit)
  }

  #sunAt(minute) {
    const sinceDawn = (minute - DAWN + MINUTES) % MINUTES
    const daylight = DUSK - DAWN
    const day = sinceDawn < daylight
    const progress = day ? sinceDawn / daylight : (sinceDawn - daylight) / (MINUTES - daylight)
    return {
      elevation: Math.sin(progress * Math.PI) * (day ? 1.02 : -0.56),
      azimuth: 6.72 - Math.PI * (day ? 1.1 * progress : 1.1 + 0.9 * progress),
    }
  }
}
