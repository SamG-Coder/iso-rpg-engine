// What water does to whoever walks through it. Legs push waves ahead, clothes soak, then they drip,
// leave wet footprints and dry.
const BANDS = 8 // of wetness, from the soles up
export const BAND = 0.22 // metres of the standing body that each of them covers
const SOAK = 5 // of full wetness per second while under water
const HOLDS = 0.6 // share of the water that cloth keeps. The rest runs down and drips off
const RUNS_DOWN = 0.55 // of what is too much, per second
const CREEPS_UP = 0.2 // between neighbours, per second
const DRIES = 1 / 75 // per second, standing still
const DRIPS = 130 // drops for all the water in one band
const STEP_HEIGHT = 0.135 // metres of the ankle above the ground while a foot is down
const PRINT = { radius: 0.085, takes: 0.05 } // metres, and the wetness each footprint takes along
const LEG = { radius: 0.1, push: 0.035 }
const TRUNK = { radius: 0.24, push: 0.04 }
const SPLASH_SPEED = 0.9 // metres per second at which a foot has to come down to splash

const random = (low, high) => low + (high - low) * Math.random()

// The water in someone's clothes and on their skin.
export class Soak {
  bands = new Float32Array(BANDS)
  depth = 0 // metres of water they stand in
  #drip = 0

  get isDry() {
    return this.depth <= 0 && this.bands.every((wet) => wet < 0.01)
  }

  // Wetness at a height above the soles.
  at(height) {
    const band = Math.min(BANDS - 1, Math.max(0, height / BAND - 0.5))
    const low = Math.floor(band)
    return this.bands[low] + (this.bands[Math.min(BANDS - 1, low + 1)] - this.bands[low]) * (band - low)
  }

  // Returns how many drops fall.
  update(seconds, depth, speed, immersed = depth) {
    const { bands } = this
    this.depth = depth
    let lost = 0
    for (let i = 0; i < BANDS; i++) {
      const under = Math.min(1, Math.max(0, immersed / BAND - i))
      if (under > 0) bands[i] += (Math.max(bands[i], under) - bands[i]) * Math.min(1, SOAK * seconds)
      if (under === 1) continue
      const spare = Math.max(0, bands[i] - HOLDS) * Math.min(1, RUNS_DOWN * seconds)
      bands[i] -= spare
      if (i && immersed < i * BAND) bands[i - 1] = Math.min(1, bands[i - 1] + spare * 0.5)
      lost += i ? spare * 0.5 : spare
      const above = i + 1 < BANDS ? bands[i] - bands[i + 1] : 0
      if (above > 0.3) bands[i + 1] += (above - 0.3) * CREEPS_UP * seconds
      bands[i] = Math.max(0, bands[i] - DRIES * (1 + 0.25 * speed) * seconds)
    }
    this.#drip += lost * DRIPS
    const drops = Math.floor(this.#drip)
    this.#drip -= drops
    return drops
  }
}

export class Wading {
  #known = new WeakMap() // what is remembered about each actor from the frame before

  constructor(world, wake, drops) {
    Object.assign(this, { world, wake, drops })
  }

  // Call once per frame for everyone, right after their skeleton was posed.
  follow(actor, time) {
    const { world, wake, drops } = this
    const [x, y, z] = actor.position
    const joints = jointsOf(actor.skeleton)
    const before = this.#known.get(actor)
    this.#known.set(actor, { time, position: [x, y, z], joints })
    actor.soak ??= new Soak()
    const seconds = before ? time - before.time : 0
    if (!(seconds > 0 && seconds < 0.25) || Math.hypot(x - before.position[0], z - before.position[2]) > 1.5) return
    const level = world.height(x, z)
    const depth = Math.max(0, level - y)
    const velocity = [0, 1, 2].map((i) => (actor.position[i] - before.position[i]) / seconds)
    const speed = Math.hypot(velocity[0], velocity[2])
    // Bands follow rest-pose vertices. Wet the shoulders as the chest goes
    // under, keeping the actual water depth for refraction.
    const immersed = depth + (1.52 - depth) * (actor.afloat ?? 0)
    const count = actor.soak.update(seconds, depth, speed, immersed)
    if (depth > 0.03) this.#stir(joints, before.joints, level, seconds, time, actor.afloat)
    else if (actor.soak.at(0) > 0.04) this.#printFeet(actor, joints, before.joints)
    for (let i = 0; i < count; i++) this.#drip(actor, joints, velocity, time)
    for (const { place, size, speed: fall } of drops.landed(time))
      wake.mark(place, random(0.04, 0.055) + size, { splash: -0.03 * fall, wet: 0.8 })
  }

  // Waves from legs, and from the trunk where it is deep enough.
  #stir(joints, before, level, seconds, time, afloat) {
    const { wake, drops } = this
    for (const side of ['L', 'R']) {
      if (afloat) {
        const [hand, last] = [joints, before].map((set) => set['hand.' + side])
        const surface = Math.max(0, 1 - Math.abs(hand[1] - level) / 0.3)
        if (surface) wake.mark([hand[0], hand[2]], 0.115, { from: [last[0], last[2]], push: 0.05 * surface * afloat })
      }
      const [now, was] = [joints, before].map((set) => crossing(set, side, level))
      if (now && was) {
        const { radius, push } = now.isTrunk ? TRUNK : LEG
        wake.mark([now.x, now.z], radius, { from: [was.x, was.z], push })
      }
      const [foot, last] = [joints, before].map((set) => set['foot.' + side])
      const down = (last[1] - foot[1]) / seconds
      if (last[1] > level && foot[1] <= level && down > SPLASH_SPEED) {
        wake.mark([foot[0], foot[2]], 0.12, { splash: -0.5 * Math.min(3, down) })
        for (let i = 0; i < 9; i++) {
          const turn = random(0, 2 * Math.PI)
          const out = random(0.3, 1.1)
          const start = [foot[0] + Math.sin(turn) * 0.09, level, foot[2] + Math.cos(turn) * 0.09]
          const throwing = [Math.sin(turn) * out, random(0.8, 2.1) * Math.min(1.3, down / 1.5), Math.cos(turn) * out]
          drops.throw(start, throwing, level, time, random(0.004, 0.011))
        }
      }
    }
  }

  // A foot that comes down leaves a print and takes a little water along.
  #printFeet({ soak, position }, joints, before) {
    for (const side of ['L', 'R']) {
      const [foot, last] = [joints, before].map((set) => set['foot.' + side])
      const ground = this.world.groundHeight(foot[0], foot[2])
      if (foot[1] - ground > STEP_HEIGHT || last[1] - ground <= STEP_HEIGHT) continue
      const toe = joints['toe.' + side]
      const wet = Math.min(0.85, soak.at(0) * 1.3)
      this.wake.mark([foot[0], foot[2]], PRINT.radius * 0.8, { wet })
      this.wake.mark([toe[0], toe[2]], PRINT.radius, { wet })
      soak.bands[0] = Math.max(0, soak.bands[0] - PRINT.takes)
    }
  }

  // From the hem of the clothes mostly, or from a hand.
  #drip({ position, parts, soak }, joints, velocity, time) {
    const hem = Math.min(...parts.map(({ drape }) => (drape && !drape.train ? drape.edge : 1)), 0.7)
    let start
    if (soak.at(0.8) > 0.2 && Math.random() < 0.25) start = joints[Math.random() < 0.5 ? 'hand.L' : 'hand.R']
    else {
      const turn = random(0, 2 * Math.PI)
      const high = soak.at(hem) > 0.1 ? hem : 0.2
      const out = high === hem ? 0.2 : 0.09
      start = [position[0] + Math.sin(turn) * out, position[1] + high, position[2] + Math.cos(turn) * out]
    }
    const speed = [velocity[0] * 0.7 + random(-0.1, 0.1), 0, velocity[2] * 0.7 + random(-0.1, 0.1)]
    this.drops.throw(start, speed, this.world.height(start[0], start[2]), time, random(0.0045, 0.0075))
  }
}

const NAMES = ['thigh.L', 'thigh.R', 'shin.L', 'shin.R', 'foot.L', 'foot.R', 'toe.L', 'toe.R', 'hand.L', 'hand.R']

// Where the joints are in the world, as they were posed last.
function jointsOf({ names, world }) {
  return Object.fromEntries(
    NAMES.map((name) => {
      const at = names.indexOf(name) * 16 + 12
      return [name, [world[at], world[at + 1], world[at + 2]]]
    }),
  )
}

// Where a leg comes out of the water, or the trunk if it reaches that high.
function crossing(joints, side, level) {
  const [hip, knee, foot] = ['thigh.', 'shin.', 'foot.'].map((name) => joints[name + side])
  if (level < foot[1]) return null
  if (level >= hip[1] - 0.08) return { x: hip[0], z: hip[2], isTrunk: true }
  const [low, high] = level < knee[1] ? [foot, knee] : [knee, hip]
  const share = Math.min(1, Math.max(0, (level - low[1]) / Math.max(0.01, high[1] - low[1])))
  return { x: low[0] + (high[0] - low[0]) * share, z: low[2] + (high[2] - low[2]) * share }
}
