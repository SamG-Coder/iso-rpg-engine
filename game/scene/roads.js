// The roads that join the named places.
import { farmTrack } from './goldacre.js'
import { Course } from './course.js'
import { noise } from './noise.js'
import { PLACES } from './places.js'

const at = (name) => PLACES[name].at
const STEPS = [1290, 960] // the crossing below Sunward Steps
const HAGWATER = [1512, -1040] // on the near shore

// Where a road meets a stream it runs through a ford. Everywhere else it keeps dry.
export const ROADS = [
  // The old highway from west to east.
  [at('shore'), [-430, 120], [-220, 130], [0, 60], at('ford'), [300, 110], at('green')],
  [at('green'), [760, 60], [1050, -160], at('stones'), [1440, -620], [1400, -880], HAGWATER],
  // The western woods.
  [at('shore'), [-760, 190], [-980, 40], [-1230, -120], at('hollow'), [-1420, -480], [-1180, -700], at('burn')],
  [at('burn'), [-820, -1060], [-640, -1220], [-400, -1300], at('tarn')],
  [[-760, 190], [-900, 330], [-1120, 480], at('dell'), [-1280, 900], [-1030, 1230], [-780, 1440], at('beach')],
  [at('hollow'), [-1600, 40], [-1560, 340], at('dell')],
  [at('shore'), [-500, 300], [-480, 520], at('down'), [-520, 1100], [-480, 1360], at('beach')],
  // Across the fen and round the sunny south-east.
  [at('down'), [-330, 830], [-80, 960], [130, 985], at('causeway')],
  [at('green'), [520, 420], [430, 660], [480, 850], at('causeway'), [560, 1130], [860, 1090], STEPS],
  [STEPS, [1420, 1150], [1290, 1310], at('cove')],
  [STEPS, [1500, 760], [1600, 420], [1460, 110], at('stones')],
  [at('beach'), [-240, 1490], [60, 1500], [280, 1480], [560, 1450], [880, 1440], at('cove')],
  // The north, over the pass.
  [at('green'), [560, -130], [500, -420], at('glade'), [700, -1090], [600, -1330], at('pass')],
  [at('tarn'), [40, -1380], [280, -1450], at('pass'), [800, -1440], [1120, -1330], [1330, -1180], HAGWATER],
  [[-430, 120], [-360, -120], [-330, -400], [-200, -600], [60, -690], [330, -740], at('glade')],
].map((points) => new Course(points, 60))

export const ROAD_WIDTH = 1.5 // metres to either side

export function roadDistance(x, z) {
  const [wx, wz] = [x + 7 * noise(x / 60, z / 60, 80), z + 7 * noise(x / 60, z / 60, 81)]
  let nearest = farmTrack(x, z)
  for (const road of ROADS) nearest = Math.min(nearest, road.near(wx, wz).distance)
  return nearest
}
