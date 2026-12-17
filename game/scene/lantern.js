// Keep the light ahead of the belt so the hero casts a shadow behind them.
export function lanternFor(walker) {
  const { actor, action } = walker
  if (!walker.lantern || actor.afloat || action === 'lie-down' || action === 'sleep' || action === 'rise') return null
  const { position: [x, y, z], heading, sizes } = actor
  const scale = sizes?.legs ?? 1
  const offset = 0.46 * scale
  return {
    position: [x + offset * Math.sin(heading), y + 1.05 * scale, z + offset * Math.cos(heading)],
    radius: 0.11,
    colour: [2.4, 1.32, 0.53],
  }
}
