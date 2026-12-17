import { Fighter, GOAL } from './fighter.js'
import { Trainer } from './trainer.js'
import { DISTANCE } from './duet.js'

const STEP = 1 / 120

// Test a small ring around the NPC, starting on the player's side.
function approach(walker, target) {
  const { land } = walker
  const [x, , z] = walker.actor.position
  const [tx, , tz] = target.position
  const toward = Math.atan2(tx - x, tz - z)
  for (const step of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const heading = toward + step * Math.PI / 4
    const goal = [tx - DISTANCE * Math.sin(heading), tz - DISTANCE * Math.cos(heading)]
    if (!land.isFree(...goal) || land.depth(...goal) > 0.01 || !Number.isFinite(land.lineCost(goal, [tx, tz]))) continue
    const path = land.findPath([x, z], goal)
    const last = path.at(-1)
    if (last && Math.hypot(last[0] - goal[0], last[1] - goal[1]) < 0.001) return { goal, heading, path }
  }
}

export class Sparring {
  target = null
  result = ''
  #elapsed = 0
  #path
  #finish = 0
  #trainer

  constructor(walker, random = Math.random) {
    this.walker = walker
    this.random = random
  }

  start(npc) {
    if (this.target || this.walker.action || npc.actor.hidden || npc.walker.action) return false
    const plan = approach(this.walker, npc.actor)
    if (!plan) return false
    this.target = npc
    this.players = [new Fighter(this.walker, 'You'), new Fighter(npc.walker, npc.name)]
    this.#path = plan.path
    this.#elapsed = 0
    this.#trainer = new Trainer(this.random)
    this.#finish = 0
    this.result = ''
    npc.walker.stop()
    this.walker.approach(plan, () => {
      this.#path = null
      for (const player of this.players) player.walker.sparring = true
    })
    return true
  }

  get active() {
    return !!this.target && !this.#path && !this.#finish
  }

  get status() {
    if (!this.target) return this.result
    if (this.#path) return 'Approaching ' + this.target.name
    const [hero, npc] = this.players
    return describe(hero) + ' · ' + describe(npc)
  }

  stop(result = '') {
    if (this.#path && this.#path === this.walker.path) this.walker.stop()
    this.#path = null
    this.result = result
    this.#elapsed = 0
    if (!this.target) return
    for (const { walker } of this.players) {
      walker.sparring = false
      walker.actor.rig.gesture = null
    }
    this.target = null
  }

  update(seconds) {
    if (!this.target) {
      if (this.result && (this.#elapsed += seconds) >= 3) this.result = ''
      return
    }
    for (const { walker, revision } of this.players) {
      if (walker.action || walker.steer || walker.actor.rig.inventory.revision !== revision) return this.stop()
    }
    const { walker } = this
    if (this.#path) {
      if (walker.path !== this.#path || !walker.approaching) this.stop()
      return
    }
    const [x, , z] = walker.actor.position
    const [tx, , tz] = this.target.actor.position
    if (walker.path.length || walker.approaching || Math.abs(Math.hypot(tx - x, tz - z) - DISTANCE) > 0.1)
      return this.stop()

    // Keep both clocks on the same fixed tick, including simultaneous contacts.
    this.#elapsed += seconds
    while (this.target && this.#elapsed + 1e-10 >= STEP) {
      this.#elapsed -= STEP
      this.#step()
    }
  }

  #step() {
    const [hero, npc] = this.players
    if (!this.#finish) this.#trainer.update(STEP, npc, hero)
    hero.advance(STEP)
    npc.advance(STEP)
    hero.sample(npc)
    npc.sample(hero)
    if (this.#finish) {
      this.#finish -= STEP
      if (this.#finish <= 0) this.stop(hero.score >= GOAL ? 'You win' : npc.name + ' wins')
      return
    }
    const a = hero.atContact
    const b = npc.atContact
    if (a) hero.contact(npc, b)
    if (b) npc.contact(hero, a)
    if (hero.score >= GOAL || npc.score >= GOAL) {
      hero.queue.length = npc.queue.length = 0
      this.#finish = 0.8
    }
  }
}

function describe(player) {
  let action = player.mode
  if (player.mode === 'attack') action = player.lastOutcome || player.move.name
  if (player.mode === 'reaction') action = player.blocked ? 'Guarded' : 'Recovering'
  if (player.mode === 'dodge') action = player.evasion.name
  if (player.mode === 'idle') action = 'Ready'
  return player.name + ' · ' + action
}
