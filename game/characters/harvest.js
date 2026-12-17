import { SIDES } from './inventory.js'
import { barkDistance, resourceAt } from '../scene/resources.js'
import { Fallen } from '../scene/fallen.js'
import { BURN_HOURS, Firepits, OFFSET, REACH, STONES } from '../scene/firepits.js'
import { axe, consume, ingredients, stick, stone, wood } from './crafting.js'
import { Work, gatherLow, placeMaterial, pluck, scoop, climb, chop, LOG_REACH, TREE_REACH, TREE_HEIGHT } from './work.js'

const ROCK = { costs: [[stone, 1]] }
const FUEL = { costs: [[wood, 1]] }

// Approach logs broadside so the hero's feet stay clear of their ends.
function headings(source, toward) {
  if (source.kind === 'log') {
    const side = Math.sin(toward - source.heading) >= 0 ? 1 : -1
    const across = source.heading + side * Math.PI / 2
    return [0, 4, 1, -1, 3, -3].map((step) => across + step * Math.PI / 4)
  }
  return [0, 1, -1, 2, -2, 3, -3, 4].map((step) => toward + step * Math.PI / 4)
}

// Test a ring of stances. An incomplete path must never
// grant the reward, even if its endpoint lies close to the target.
function* stancesFor(walker, source, distance, sideOffset = 0, from) {
  const { actor, land } = walker
  if (land.depth(source.x, source.z) > 0.01) return
  const [x, z] = from ?? [actor.position[0], actor.position[2]]
  const toward = Math.atan2(source.x - x, source.z - z)
  const scale = actor.sizes?.legs ?? 1
  // The kneeling clip reaches diagonally. Align its fingertips with the
  // nearest edge of a rock, including large boulders.
  const size = scale + source.radius / Math.hypot(distance, sideOffset)
  // Work from outside the rim. Account for the off-centre hand so a
  // second log can be added without walking around the pit.
  const inward = source.inward ?? (source.kind === 'firepit' ? toward : null)
  const aim = inward === null ? toward : inward - Math.atan2(sideOffset, distance)
  for (const heading of headings(source, aim)) {
    const sin = Math.sin(heading)
    const cos = Math.cos(heading)
    let reach = distance * size
    if (source.bark && distance === TREE_REACH) {
      const height = land.height(source.x - reach * sin, source.z - reach * cos) - source.base
      reach = distance * scale + barkDistance(source, heading, height + TREE_HEIGHT * scale)
    }
    const goal = [
      source.x - reach * sin - sideOffset * size * cos,
      source.z - reach * cos + sideOffset * size * sin,
    ]
    if (!land.isFree(...goal) || land.depth(...goal) > 0.01) continue
    const floor = land.height(...goal)
    const span = source.inward == null ? reach : Math.hypot(reach, sideOffset * size)
    if (Math.abs(land.height(source.x, source.z) - floor) > 0.23 * (span + 0.1)) continue
    const path = land.findPath([x, z], goal)
    const last = path.at(-1)
    if (last && Math.hypot(last[0] - goal[0], last[1] - goal[1]) < 0.001) yield { goal, heading, path }
  }
}

export class Harvest {
  gathered = new Set()
  felled = new Set()

  constructor(walker, realm, random = Math.random) {
    this.walker = walker
    this.realm = realm
    this.random = random
    this.fallen = new Fallen(realm.engine, walker.actor.rig.meshes)
    this.fires = new Firepits(realm.engine, walker.actor.rig.meshes, walker.land)
  }

  at(point, eye) {
    const pile = this.fallen.at(point, eye)
    if (pile) return pile
    const pit = this.fires.at(point, eye)
    if (pit) return pit
    const source = resourceAt(this.realm.engine.world, point, eye)
    if (!this.felled.has(source?.key)) return source
  }

  choices(source) {
    const revision = this.walker.actor.rig.inventory.revision
    return this.#options(source).map(({ label, reason, start }) => ({
      label,
      reason,
      start: () => {
        if (reason || revision !== this.walker.actor.rig.inventory.revision) return false
        if (this.walker.action || this.walker.sparring) return false
        if (source.kind === 'site') {
          if (!this.fires.canBuild(source, this.walker.actor)) return false
        } else if (source.kind === 'firepit') {
          if (!this.fires.pits.has(source)) return false
        } else if (source.key ? this.felled.has(source.key) : !this.fallen.piles.has(source)) return false
        return start()
      },
    }))
  }

  #options(source) {
    const { walker } = this
    const hands = walker.actor.rig
    const side = SIDES.find((s) => !hands.held(s))
    if (source.kind === 'site' || source.kind === 'firepit') return this.#camp(source, side)
    if (source.kind === 'stick') {
      return [{
        label: 'Gather ' + source.count + (source.count === 1 ? ' stick' : ' sticks'),
        reason: side ? '' : 'Hands full',
        start: () => this.#collect([source], side),
      }]
    }
    if (source.kind === 'tree' || source.kind === 'log') {
      const slot = [...hands.inventory.slots.values()].find(({ prop }) => prop === axe)
      const logs = source.kind === 'log'
      const cut = {
        label: logs ? 'Cut log into wood' : 'Fell tree',
        reason: slot ? '' : 'Equip stone axe',
        start: () => this.#cut(source, slot, logs),
      }
      if (logs) return [cut]
      const reason = this.gathered.has(source.key) ? 'Gathered' : hands.inventory.slots.size ? 'Free both hands' : ''
      return [{ label: 'Climb and shake', reason, start: () => this.#shake(source) }, cut]
    }
    const label = source.kind === 'rock' ? 'Gather stones' : 'Gather sticks'
    const reason = this.gathered.has(source.key) ? 'Gathered' : !side ? 'Hands full' : ''
    return [{ label, reason, start: () => this.#gather(source, side) }]
  }

  #camp(source, side) {
    const { walker, fires } = this
    const hands = walker.actor.rig
    const empty = source.kind === 'site'
    const missing = STONES - (source.stones?.length ?? 0)
    const recipe = missing ? { costs: [[stone, missing]] } : FUEL
    const cost = missing ? missing + (missing === 1 ? ' stone' : ' stones') : 'wood'
    let reason = ''
    if (!ingredients(hands.inventory, recipe)) reason = 'Need ' + cost
    else if (!side) reason = 'Hands full'
    else if (empty && !fires.canBuild(source, walker.actor)) reason = fires.full ? 'Pack up a firepit' : 'Find level, dry ground'
    const place = {
      label: missing ? (empty ? 'Build firepit' : 'Finish firepit') : 'Add wood',
      reason,
      start: () => this.#place(source, side),
    }
    if (!reason) place.label += missing ? ' · ' + cost : ' · +' + BURN_HOURS + 'h'
    if (empty) return [place]
    const choices = [place]
    if (!missing) {
      choices.push({ label: 'Rest by firepit', start: () => this.#rest(source) })
      if (source.fuel) choices.push({
        label: 'Rest until fire goes out',
        start: () => source.fuel > 0 && this.#rest(source, this.realm.daylight.minutes + source.fuel),
      })
    }
    if (!source.fuel && side) choices.push({
      label: 'Pack up firepit',
      start: () => this.#start(source, 0.15, () => ({
        ...gatherLow(side), label: 'Packing up',
        commit: () => {
          fires.remove(source)
          for (let i = 0; i < source.stones.length; i++) hands.inventory.add(stone)
        },
      }), side === 'L' ? 0.42 : -0.42),
    })
    if (!missing) choices.push({
      label: 'Rest until dawn · 05:00',
      start: () => this.#rest(source, this.realm.daylight.nextDawn),
    })
    return choices
  }

  #rest(pit, until = Infinity) {
    const { walker } = this
    const { daylight } = this.realm
    const scale = walker.actor.sizes?.legs ?? 1
    // Leave space for gear laid on the ground in front of the sleeper.
    const footprint = walker.actor.rig.footprint()
    const reach = Math.max(0.79, ...footprint.map(([, z]) => z + 0.32 / scale))
    for (const plan of stancesFor(walker, pit, reach)) {
      const [x, z] = plan.goal
      const stance = [x, walker.land.height(x, z), z]
      if (!walker.land.restSlope(stance, plan.heading, scale, footprint)) continue
      return walker.approach(plan, () => {
        if (daylight.minutes < until) walker.rest({ pit, daylight, until })
      })
    }
    return false
  }

  #place(source, side) {
    const { walker, fires } = this
    const hands = walker.actor.rig
    const count = source.stones?.length ?? 0
    const building = count < STONES
    const scale = walker.actor.sizes?.legs ?? 1
    // Keep the feet outside the stones but bring the end of a 39 cm
    // billet over the bed before letting go.
    const target = building ? fires.nextStone(source, walker.actor.position)
      : { ...source, radius: Math.max(0.19, 0.74 - Math.hypot(REACH, OFFSET) * scale) }
    return this.#start(target, REACH, ({ goal }) => {
      const height = (target.y - walker.land.height(...goal) + (building ? 0 : 0.23)) / scale
      let pit
      return {
        ...placeMaterial(side, height, hands, building ? stone : wood,
          () => building ? [target.matrix] : fires.nextWood(source)),
        label: building ? 'Placing stone ' + (count + 1) + '/' + STONES : 'Adding wood',
        commit: () => {
          if (source.kind === 'site' && !fires.canBuild(source, walker.actor, target.start)) return
          if (!consume(hands.inventory, building ? ROCK : FUEL)) return
          if (building) pit = fires.placeStone(source, target)
          else fires.feed(source)
        },
        next: () => {
          if (pit && pit.stones.length < STONES) this.#place(pit, side)
        },
      }
    }, side === 'L' ? OFFSET : -OFFSET)
  }

  #gather(source, side) {
    if (this.gathered.has(source.key)) return false
    if (source.kind === 'bush') {
      const height = Math.min(1.05, Math.max(0.58, source.size * 1.3))
      return this.#start(source, 0.49, () => this.#sticks(pluck(side, height), side, source))
    }
    return this.#start(source, 0.15, () => ({
      ...gatherLow(side),
      label: 'Gathering stones',
      commit: () => {
        this.gathered.add(source.key)
        for (let i = 0; i < 2; i++) this.walker.actor.rig.inventory.add(stone)
      },
    }), side === 'L' ? 0.42 : -0.42)
  }

  #sticks(motion, side, source) {
    const hands = this.walker.actor.rig
    const count = source.count ?? 2
    let carrying = false
    const stow = () => {
      hands.stowBundle()
      for (let i = 0; i < count; i++) hands.inventory.add(stick)
      carrying = false
    }
    return {
      ...motion, label: 'Gathering sticks',
      sample(pose, t, walker) {
        motion.sample(pose, t, walker)
        if (carrying && pose.hands[side].weight < 1) stow()
      },
      commit: () => {
        hands.liftBundle(stick, count, source.pieces)
        if (source.kind === 'bush') this.gathered.add(source.key)
        else this.fallen.remove(source)
        carrying = true
      },
      finish() {
        if (carrying) stow()
      },
    }
  }

  #shake(source) {
    if (this.gathered.has(source.key)) return false
    return this.#start(source, 0.46, (plan) => {
      const { world } = this.realm.engine
      const piles = this.fallen.sites(source, plan, false, this.walker.land)
      if (!piles.length) return
      let landed = false
      const motion = climb((pose) => world.tilt(source.chunk, source.index, plan.heading + Math.PI / 2, pose))
      return {
        ...motion,
        sample: (pose, t, walker) => {
          motion.sample(pose, t, walker)
          if (walker.work.committed && !landed) {
            const flight = (t - motion.contact) / 0.79
            this.fallen.animate(piles, flight)
            landed = flight >= 1
          }
        },
        commit: () => {
          this.gathered.add(source.key)
          const count = 4 + Math.floor(this.random() * 7)
          this.fallen.scatter(piles, count, this.walker.land)
          this.fallen.animate(piles, (this.walker.work.elapsed - motion.contact) / 0.79)
        },
        next: () => this.#collect(piles, 'L'),
      }
    })
  }

  #collect(piles, side) {
    const [pile, ...remaining] = piles
    return this.#start(pile, 0.38, ({ goal }) => {
      const scale = this.walker.actor.sizes?.legs ?? 1
      const ground = (pile.pieces[0].y - this.walker.land.height(...goal)) / scale
      const action = this.#sticks(scoop(side, ground), side, pile)
      action.next = () => {
        if (remaining.length) this.#collect(remaining, side)
      }
      return action
    }, side === 'L' ? 0.36 : -0.36)
  }

  #cut(source, slot, logs) {
    return this.#start(source, logs ? LOG_REACH : TREE_REACH, (plan) => {
      const { world } = this.realm.engine
      const canCut = (pile) => !stancesFor(this.walker, pile, LOG_REACH, 0, plan.goal).next().done
      const sites = logs ? null : this.fallen.sites(source, plan, true, this.walker.land, canCut)
      if (!logs && !sites.length) return
      const logCentre = logs ? source.pieces.at(-1).y - this.walker.land.height(...plan.goal) : 0
      const scale = this.walker.actor.sizes?.legs ?? 1
      const cut = this.walker.land.height(...plan.goal) - (source.base ?? 0) + TREE_HEIGHT * scale
      const motion = chop(slot, logs, (pose) => {
        world.tilt(source.chunk, source.index, plan.heading, pose && { ...pose, cut, radius: source.radius })
      }, logCentre)
      return {
        ...motion,
        commit: () => {
          if (logs) {
            this.fallen.remove(source)
            for (let i = 0; i < source.count * 2; i++) this.walker.actor.rig.inventory.add(wood)
          }
        },
        finish: () => {
          if (logs) return
          this.felled.add(source.key)
          this.realm.fell(source)
          this.fallen.scatter(sites, 3, this.walker.land)
        },
      }
    })
  }

  #start(source, reach, build, offset) {
    const { walker } = this
    if (walker.action || walker.sparring) return false
    const { inventory } = walker.actor.rig
    const revision = inventory.revision
    for (const plan of stancesFor(walker, source, reach, offset)) {
      // A reachable stance can still leave nowhere to drop the logs.
      const action = build(plan)
      if (!action) continue
      return walker.approach(plan, () => {
        if (inventory.revision !== revision || !walker.land.isFree(...plan.goal)) return
        if (walker.land.depth(...plan.goal) > 0.01 || walker.land.depth(source.x, source.z) > 0.01) return
        new Work(walker, action)
      })
    }
    return false
  }
}
