const MINUTES = 24 * 60
const SLEEP_RATE = 24 // game minutes per second, so a full stamina refill spans half a day
const DAWN = 5 * 60
const DUSK = 20.5 * 60

// Keep the original afternoon light in the creator. The clock starts on entering the world.
export class Daylight {
  #minutes = 17 * 60

  advance(seconds, asleep = 0) {
    const awake = seconds - asleep
    this.#minutes = (this.#minutes + awake + asleep * SLEEP_RATE) % MINUTES
  }

  // Changing the sun resets the renderer's light history. Let it accumulate
  // between game minutes, even on high refresh rate displays.
  get minute() {
    return Math.floor(this.#minutes + 1e-8) % MINUTES
  }

  get time() {
    const hours = Math.floor(this.minute / 60)
    return String(hours).padStart(2, '0') + ':' + String(this.minute % 60).padStart(2, '0')
  }

  get sun() {
    const sinceDawn = (this.minute - DAWN + MINUTES) % MINUTES
    const daylight = DUSK - DAWN
    const day = sinceDawn < daylight
    const progress = day ? sinceDawn / daylight : (sinceDawn - daylight) / (MINUTES - daylight)
    return {
      elevation: Math.sin(progress * Math.PI) * (day ? 1.02 : -0.56),
      azimuth: 6.72 - Math.PI * (day ? 1.1 * progress : 1.1 + 0.9 * progress),
    }
  }
}
