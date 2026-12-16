// Where trees stand and where the sky is open. Every region spreads its woods in its own way, and
// most follow the lie of the land: hedges along fields, pines in the hollows of the dunes, open
// gullies between wooded spurs. The patterns repeat within a hundred metres or so, which means
// nobody walks far without coming out of the woods or into them.
import { SCARP, dellAt, duneAt, gullyAt, scarpAt } from './landforms.js'
import { cellAt, hash, hills, noise, smooth } from './noise.js'

const SOFT = 2.5 // metres over which the edge of a wood fades
const SAMPLES = 5000
const AROUND = 420 // metres

// Metres to the nearest of a loose net: winding gaps, and here and there a wide clearing.
function toClearing(x, z, size, salt) {
  const [wx, wz] = [x + 21 * hills(x / 46, z / 46, 2, salt), z + 21 * hills(x / 46, z / 46, 2, salt + 4)]
  const { border, middle, luck, borderLuck } = cellAt(wx / size, wz / size, salt + 8, 0.95)
  const gap = borderLuck < 0.7 ? border * size : Infinity
  return Math.min(gap, size * (middle - 0.36 * smooth(0.35, 1, luck)))
}

// Metres to the middle of the nearest strip. Strips lie `apart` from each other and bend, and
// every so often one is joined to the next.
function toStrip(phase, apart, x, z, salt) {
  const strip = Math.abs(phase - Math.round(phase)) * apart
  const rung = x / 170 + hash(Math.floor(phase), 0, salt) + 0.22 * hills(x / 60, z / 60, 2, salt + 1)
  return Math.min(strip, Math.abs(rung - Math.round(rung)) * 170)
}

// Each gives metres into the open, up to a constant that is worked out below.
const PATTERNS = {
  glades: (x, z) => -toClearing(x, z, 76, 264),
  copses: (x, z) => toClearing(x, z, 76, 280),
  scattered: (x, z) => 20 * hills(x / 22, z / 22, 2, 300),
  hilltops: (x, z) => -dellAt(x, z).border * 105 + 4 * noise(x / 40, z / 40, 310),
  spurs: (x, z) => -toStrip(gullyAt(x, z) / 3, 81, x, z, 320) + 4 * noise(x / 33, z / 33, 321),
  hollows: (x, z) => toStrip((duneAt(x, z) + 0.15) / 2, 68, x, z, 330) + 6 * noise(x / 46, z / 46, 331),
  scarps: (x, z) => toStrip(scarpAt(x, z) + (1 - SCARP) / 2, 150, x, z, 340) + 4 * noise(x / 30, z / 30, 341),
  // Round every block of four fields, see map.js.
  hedges: (x, z) => {
    const [u, v] = [x * 0.94 + z * 0.342, z * 0.94 - x * 0.342]
    const bend = 9 * noise(x / 70, z / 70, 360)
    const [a, b] = [(u + bend) / 118, (v + bend) / 92]
    return (
      Math.min(Math.abs(a - Math.round(a)) * 118, Math.abs(b - Math.round(b)) * 92) + 3 * noise(x / 26, z / 26, 361)
    )
  },
}

// What a pattern has to reach for a region to get its share of open ground. Measured once, at
// spots spread evenly around the middles of the region.
const thresholds = new Map()
function thresholdFor(region) {
  if (!thresholds.has(region)) {
    const { woods, open, sites } = region
    const spots = Float64Array.from({ length: SAMPLES }, (_, k) => {
      const [x, z] = sites[k % sites.length]
      const [far, turn] = [AROUND * Math.sqrt((k + 0.5) / SAMPLES), k * 2.3999632]
      return PATTERNS[woods](x + far * Math.cos(turn), z + far * Math.sin(turn))
    })
    thresholds.set(region, spots.sort()[Math.floor((1 - open) * (SAMPLES - 1))])
  }
  return thresholds.get(region)
}

// From 0 under the trees to 1 in the open, for one region.
export const openShare = (region, x, z) => smooth(-SOFT, SOFT, PATTERNS[region.woods](x, z) - thresholdFor(region))
