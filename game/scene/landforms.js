// The lie of the land, one form for every region. Each is the height in metres above (or below)
// the usual level of its region, and is recognisable within one screen.
import { cellAt, clamp, hash, hills, mix, noise, smooth } from './noise.js'

// A wave that climbs slowly and falls off fast. `lean` is the share of it that climbs.
const saw = (phase, lean) => {
  const t = phase - Math.floor(phase)
  return t < lean ? t / lean : (1 - t) / (1 - lean)
}
const rounded = (t) => t * t * (3 - 2 * t)

// Where a spot lies in the pattern of its region. Woods follow the same patterns, see openness.js.
export const dellAt = (x, z) => cellAt(x / 105 + 0.25 * noise(x / 70, z / 70, 141), z / 105, 140)
export const gullyAt = (x, z) => (x * 0.5 + z * 0.866 + 9 * noise(x / 45, z / 45, 150)) / 27
export const duneAt = (x, z) => -z / 34 + 1.5 * hills(x / 95, z / 95, 2, 190)
export const scarpAt = (x, z) => (z + 50 * noise(x / 170, z / 170, 200)) / -150
export const SCARP = 0.8 // share of a hill that climbs gently, before the scarp falls away

export const LANDFORMS = {
  // Low swells left by the ice around the lake.
  swells: (x, z) => 1.5 * hills(x / 34, z / 34, 1, 110) + 0.05 * noise(x / 4, z / 4, 111),

  // An old flood plain, flat and deep in good soil.
  plain: (x, z) => 0.5 * hills(x / 130, z / 130, 1, 120) + 0.03 * noise(x / 5, z / 5, 121),

  // Every old tree that fell left a pit and a mound beside it.
  pits: (x, z) => 0.75 * hills(x / 6.2, z / 6.2, 2, 130) + 0.9 * hills(x / 60, z / 60, 1, 132),

  // Steep round hills with narrow dells between them.
  dells: (x, z) => {
    const { smoothed } = dellAt(x, z)
    return 34 * (smoothed - 0.1)
  },

  // A slope cut by deep gullies that all run the same way.
  gullies: (x, z) => {
    const across = gullyAt(x, z)
    const t = Math.abs((across - Math.floor(across)) * 2 - 1) // 0 in the gully, 1 on the spur
    return 5.4 * (Math.sqrt(t * t + 0.01) - 0.5) + 0.12 * noise(x / 3, z / 3, 151)
  },

  // Bands of bare rock with ledges between them. Gaps in the bands let a walker through.
  crags: (x, z) => {
    const step = 4.2
    const climb = (16 * hills(x / 120, z / 120, 2, 160)) / step
    const gap = smooth(-0.05, -0.35, noise(x / 19, z / 19, 162))
    const t = climb - Math.floor(climb)
    const face = mix(0.17, 0.75, gap)
    return step * (Math.floor(climb) + smooth(1 - face, 1, t)) + 0.35 * hills(x / 3.4, z / 3.4, 2, 163)
  },

  // A level moor dotted with round knolls that the ice left behind.
  knolls: (x, z) => {
    const { middle, luck } = cellAt(x / 30, z / 30, 170, 0.5)
    const radius = 6 + 3.5 * luck
    const mound = clamp(1 - (middle * 30) / radius)
    return (1.3 + 1.5 * luck) * rounded(mound) + 0.5 * hills(x / 150, z / 150, 1, 172)
  },

  // Tussocks and pools, all within a step of the water.
  bog: (x, z) => 0.62 * hills(x / 21, z / 21, 2, 180) + 0.13 * noise(x / 2.6, z / 2.6, 182),

  // Crests in rows along the shore: a long slope toward the wind from the sea, a steep one behind.
  dunes: (x, z) => {
    const phase = duneAt(x, z)
    const tall = 2.1 + 1.6 * noise(x / 60, z / 60, 192)
    return tall * (rounded(saw(phase, 0.68)) - 0.5)
  },

  // Limestone in level beds that wear into steps, on hillsides that look south.
  steps: (x, z) => {
    const step = 1.7
    const hill = saw(scarpAt(x, z), SCARP)
    const level = (20 * hill + 2.2 * hills(x / 50, z / 50, 1, 201)) / step
    const t = level - Math.floor(level)
    return step * (Math.floor(level) + smooth(0.74, 1, t)) - 10
  },

  // Dried-out ground, torn open by cracks.
  cracks: (x, z) => {
    const bend = 2.2 * noise(x / 7, z / 7, 212)
    const { border, luck } = cellAt((x + bend) / 17, (z - bend) / 17, 210, 0.9)
    return (1.9 + 1.4 * luck) * smooth(0, 0.17, border) + 0.12 * noise(x / 1.7, z / 1.7, 213) - 2
  },

  // Long whalebacks, side by side, all pointing down the valley.
  whalebacks: (x, z) => {
    const along = (x * 0.35 + z * 0.94) / 70
    const across = (x * 0.94 - z * 0.35) / 25 + 0.5 * noise(x / 60, z / 60, 221)
    const back = Math.sin(across * Math.PI) // up and down again every 50 metres
    return 2.5 * back * (0.75 + 0.5 * noise(along, Math.floor(across / 2), 220))
  },

  // Smooth chalk downs: long even slopes and dry valleys.
  downs: (x, z) => {
    const { smoothed } = cellAt(x / 210 + 0.3 * noise(x / 160, z / 160, 231), z / 210, 230)
    return 30 * (smoothed - 0.1)
  },
}
