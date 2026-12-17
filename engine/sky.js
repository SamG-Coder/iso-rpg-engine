// A clear sky reduced to a few colours that follow the sun's height.
// Radiance is in arbitrary units where the noon sun delivers roughly 12.

const SUN_POWER = 14
const SUN_RADIUS = 0.0047 // radians
const EXTINCTION = [0.1, 0.17, 0.33] // per air mass, for red, green and blue

const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t)
const smooth = (low, high, x) => {
  const t = Math.min(1, Math.max(0, (x - low) / (high - low)))
  return t * t * (3 - 2 * t)
}

export function skyFor({ elevation, azimuth }) {
  const sine = Math.sin(elevation)
  const degrees = (elevation * 180) / Math.PI
  const airMass = 1 / (Math.max(0, sine) + 0.15 * (Math.max(0, degrees) + 3.885) ** -1.253)
  const day = smooth(-0.1, 0.5, sine)
  const brightness = 0.12 + 0.88 * day
  const dusk = smooth(0.45, 0.05, sine)
  // Fade the warm horizon into cool skylight through twilight.
  const night = smooth(0, -0.2, sine)
  const horizon = mix([0.82, 0.98, 1.2], [1.25, 0.78, 0.52], dusk)
  return {
    direction: [Math.sin(azimuth) * Math.cos(elevation), sine, Math.cos(azimuth) * Math.cos(elevation)],
    radius: SUN_RADIUS,
    sun: EXTINCTION.map((amount) => SUN_POWER * Math.exp(-amount * airMass) * (1 - night)),
    zenith: mix([0.24, 0.47, 1.0].map((value) => value * brightness), [0.036, 0.052, 0.25], night),
    horizon: mix(horizon.map((value) => value * brightness), [0.072, 0.085, 0.29], night),
    exposure: 0.95 / (0.3 + 0.7 * day),
  }
}
