// The peoples a hero can belong to. All share one skeleton, one set of clothes and every hairstyle.
// What sets them apart is the length and width of their bones, the shape of the head and the skin.
//
// `build` goes to Skeleton.sizesFor. `head` moves the points of the head, in metres: x to the left,
// y up and z to the front, at rest.

const smooth = (low, high, value) => {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)))
  return t * t * (3 - 2 * t)
}
const bump = (value, middle, reach) => smooth(reach, 0, Math.abs(value - middle))

// Ears stick out beyond the rest of the head. Their upper half is drawn out, up and back to a point,
// far enough to show through any hairstyle.
function pointedEars(length) {
  return (point) => {
    const ear =
      smooth(0.0695, 0.0755, Math.abs(point[0])) * bump(point[2], 0.002, 0.055) * smooth(1.694, 1.688, point[1])
    const up = smooth(1.64, 1.685, point[1]) * ear
    const tip = up * up * bump(point[2], -0.002, 0.034)
    point[0] += Math.sign(point[0]) * length * (0.12 * up + 0.5 * tip)
    point[1] += length * (0.1 * up + 0.62 * tip)
    point[2] -= length * (0.1 * up + 0.62 * tip)
  }
}

// A heavy brow, a broad flat nose and a jaw to match.
function heavyFace(point) {
  const front = smooth(0.03, 0.09, point[2])
  const jaw = bump(point[1], 1.552, 0.045) * smooth(-0.02, 0.05, point[2])
  const brow = bump(point[1], 1.678, 0.016) * front
  const nose = bump(point[1], 1.628, 0.026) * smooth(0.085, 0.11, point[2]) * bump(point[0], 0, 0.028)
  point[0] *= 1 + 0.14 * jaw + 0.35 * nose
  point[2] += 0.007 * brow + 0.006 * jaw - 0.005 * nose
}

// A round, strong nose and full cheeks.
function broadFace(point) {
  const nose = bump(point[1], 1.63, 0.026) * smooth(0.085, 0.11, point[2]) * bump(point[0], 0, 0.028)
  const cheeks = bump(point[1], 1.612, 0.04) * smooth(0.02, 0.08, point[2])
  point[0] *= 1 + 0.05 * cheeks + 0.4 * nose
  point[2] += 0.007 * nose
}

export const RACES = {
  human: {
    title: 'Human',
    story: 'Farmers, sailors and soldiers of the river lands. They settle anywhere and stay.',
    build: {},
    skin: { fair: [0.62, 0.39, 0.29], tan: [0.5, 0.29, 0.19], brown: [0.27, 0.14, 0.085], dark: [0.12, 0.062, 0.04] },
  },
  elf: {
    title: 'Elf',
    story: 'Tall and light of foot. Their songs are older than the chestnuts of the Elderwood.',
    build: { legs: 1.07, torso: 1.02, arms: 1.05, head: 0.97, shoulders: 0.95, girth: 0.92, limbs: 0.9 },
    head: pointedEars(0.085),
    skin: { moon: [0.7, 0.53, 0.45], gold: [0.58, 0.39, 0.22], copper: [0.4, 0.2, 0.12], dusk: [0.23, 0.22, 0.31] },
  },
  dwarf: {
    title: 'Dwarf',
    story: 'Broad as a door and as hard to move. They know every vein of the Greyback.',
    build: { legs: 0.68, torso: 0.87, arms: 0.8, head: 1.05, shoulders: 1.08, girth: 1.17, limbs: 1.2 },
    head: broadFace,
    skin: { ruddy: [0.6, 0.31, 0.22], tan: [0.48, 0.28, 0.18], brown: [0.28, 0.15, 0.09], stone: [0.34, 0.3, 0.27] },
  },
  orc: {
    title: 'Orc',
    story: 'Born in the Withered March, where only the stubborn live. They owe nobody a thing.',
    build: { legs: 1.04, torso: 1.1, arms: 1.12, head: 1.03, shoulders: 1.16, girth: 1.17, limbs: 1.18 },
    head: heavyFace,
    skin: { moss: [0.13, 0.15, 0.07], olive: [0.19, 0.16, 0.07], ash: [0.17, 0.175, 0.165], rust: [0.25, 0.11, 0.065] },
  },
}

// The sizes of a hero: those of the race, then taller or shorter, leaner or heavier.
export function buildOf({ race, height = 1, weight = 1 }) {
  const { legs = 1, torso = 1, arms = 1, head = 1, shoulders = 1, girth = 1, limbs = 1 } = RACES[race].build
  return {
    legs: legs * height,
    torso: torso * height,
    arms: arms * height,
    head: head * Math.sqrt(height),
    shoulders: shoulders * height * Math.sqrt(weight),
    girth: girth * height * weight,
    limbs: limbs * height * weight,
  }
}
