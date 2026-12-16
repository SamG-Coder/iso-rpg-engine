// Moves a value toward another at a rate per second, whatever the frame rate.
export const ease = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

// The same, but it arrives.
export function settle(from, to, rate, seconds, close = 0.002) {
  const next = ease(from, to, rate, seconds)
  return Math.abs(next - to) < close ? to : next
}

// A value that follows another like a weight on a damped spring: it starts and stops without a jerk
// and never swings past. Solved exactly, so it behaves the same at every frame rate.
export class Glide {
  velocity = 0

  constructor(value) {
    this.value = value
  }

  toward(goal, rate, seconds, close = 1e-4) {
    const fade = Math.exp(-rate * seconds)
    const apart = this.value - goal
    const push = (this.velocity + rate * apart) * seconds
    this.value = goal + (apart + push) * fade
    this.velocity = (this.velocity - rate * push) * fade
    if (Math.abs(this.value - goal) < close && Math.abs(this.velocity) < close * rate) {
      this.value = goal
      this.velocity = 0
    }
    return this.value
  }
}
