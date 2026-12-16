// Moves a value toward another at a rate per second, whatever the frame rate.
export const ease = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

// The same, but it arrives. The image can only settle once the camera stands still.
export function settle(from, to, rate, seconds, close = 0.002) {
  const next = ease(from, to, rate, seconds)
  return Math.abs(next - to) < close ? to : next
}
