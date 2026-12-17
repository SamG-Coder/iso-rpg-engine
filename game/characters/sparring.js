import { Fighter, GOAL } from './fighter.js'
import { Trainer } from './trainer.js'
import { CONTACT, DISTANCE } from './duet.js'
import { Skills } from './skills.js'

const STEP = 1 / 120
const REACH = DISTANCE + 0.18
const MAX_HEIGHT_DIFFERENCE = 0.55

// Both the opening approach and pursuit need a stance within scoring range.
function approach(walker, target) {
  const { land } = walker
  const [x, , z] = walker.actor.position
  const [tx, ty, tz] = target.position
  const toward = Math.atan2(tx - x, tz - z)
  for (const step of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const heading = toward + step * Math.PI / 4
    const goal = [tx - DISTANCE * Math.sin(heading), tz - DISTANCE * Math.cos(heading)]
    if (!land.isFree(...goal) || land.depth(...goal) > 0.01) continue
    if (Math.abs(land.height(...goal) - ty) >= MAX_HEIGHT_DIFFERENCE) continue
    if (!Number.isFinite(land.lineCost(goal, [tx, tz]))) continue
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
  #replan = 0
  #inRange = false

  constructor(walker, random = Math.random, skills = new Skills()) {
    this.walker = walker
    this.random = random
    this.skills = skills
  }

  start(npc) {
    if (this.target || this.walker.action || npc.actor.hidden || npc.walker.action) return false
    const plan = approach(this.walker, npc.actor)
    if (!plan) return false
    const hands = this.walker.actor.rig
    if (hands.torch) hands.stow(hands.torch.side)
    this.target = npc
    this.players = [new Fighter(this.walker, 'You', this.skills), new Fighter(npc.walker, npc.name, npc.skills)]
    this.reward = null
    this.#path = plan.path
    this.#elapsed = 0
    // Offset the opening decisions so either participant can take the lead.
    this.players[0].trainer = new Trainer(this.random, 0.23 + this.random() * 0.48)
    this.players[1].trainer = new Trainer(this.random)
    this.#replan = 0
    this.#finish = 0
    this.result = ''
    npc.walker.stop()
    this.walker.approach(plan, () => this.#engage())
    return true
  }

  #engage() {
    this.#path = null
    this.walker.sparring = this.target.actor
    this.target.walker.sparring = this.walker.actor
  }

  get active() {
    return !!this.target && !this.#path && !this.#finish
  }

  get status() {
    if (!this.target) return this.result
    if (this.#path) return 'Approaching ' + this.target.name
    if (!this.#inRange) return 'Out of reach'
    const [hero, npc] = this.players
    return describe(hero) + ' · ' + describe(npc)
  }

  stop(result = '') {
    if (this.#path && this.#path === this.walker.path) this.walker.stop()
    this.#path = null
    this.result = result
    this.#elapsed = 0
    if (!this.target) return
    this.target.walker.stop()
    for (const { walker } of this.players) {
      walker.sparring = null
      walker.actor.rig.gesture = null
    }
    this.target = null
  }

  update(seconds) {
    if (!this.target) {
      if (this.result && (this.#elapsed += seconds) >= 6) this.result = ''
      return
    }
    for (const { walker, revision } of this.players) {
      if (walker.action || walker.actor.afloat || walker.actor.rig.inventory.revision !== revision) return this.stop()
    }
    const { walker } = this
    if (this.#path) {
      if (walker.path === this.#path && walker.approaching) return
      if (walker.approaching) return this.stop()
      this.#engage()
    }
    if (walker.approaching || this.target.actor.hidden) return this.stop()
    const [x, y, z] = walker.actor.position
    const [tx, ty, tz] = this.target.actor.position
    const distance = Math.hypot(tx - x, tz - z)
    this.#inRange = distance <= REACH && Math.abs(ty - y) < MAX_HEIGHT_DIFFERENCE &&
      Number.isFinite(walker.land.lineCost([x, z], [tx, tz]))
    this.#follow(seconds, distance)

    // Keep both clocks on the same fixed tick, including simultaneous contacts.
    this.#elapsed += seconds
    while (this.target && this.#elapsed + 1e-10 >= STEP) {
      this.#elapsed -= STEP
      this.#step()
    }
  }

  #follow(seconds, distance) {
    const npc = this.target.walker
    this.#replan -= seconds
    if (this.#finish || (this.#inRange && Math.abs(distance - DISTANCE) < 0.13)) {
      if (npc.path.length) npc.stop()
      this.#replan = 0
      return
    }
    if (this.#replan > 0) return
    this.#replan = 0.2
    const plan = approach(npc, this.walker.actor)
    npc.path = plan?.path ?? []
  }

  #step() {
    const [hero, npc] = this.players
    if (!this.#finish && this.#inRange) {
      hero.trainer?.update(STEP, hero, npc)
      npc.trainer.update(STEP, npc, hero)
    } else {
      hero.queue.length = npc.queue.length = 0
    }
    hero.advance(STEP)
    npc.advance(STEP)
    hero.sample(npc)
    npc.sample(hero)
    if (this.#finish) {
      this.#finish -= STEP
      if (this.#finish <= 0) {
        this.reward = this.skills.award(hero.practice, hero.focus)
        this.stop(hero.score >= GOAL ? 'You win' : npc.name + ' wins')
      }
      return
    }
    const a = hero.atContact
    const b = npc.atContact
    if (a) hero.contact(npc, b, this.#inRange)
    if (b) npc.contact(hero, a, this.#inRange)
    if (hero.score >= GOAL || npc.score >= GOAL) {
      hero.queue.length = npc.queue.length = 0
      this.#finish = 0.8
      return
    }
    const scorer = a ? hero : b ? npc : null
    if (scorer?.lastOutcome === 'Hit') {
      // Allow an occasional second move, then give both trainers a fresh
      // opening. Only decisions pause, so movement and recovery continue.
      let follow = 0.2
      if (scorer.passives.has('Momentum') && scorer.move.high) follow += 0.1
      if (scorer.passives.has('Flow')) follow += 0.08
      if (scorer.depth > 1 || this.random() >= follow) {
        const recovery = (1 - CONTACT) * scorer.move.seconds
        for (const player of this.players) player.trainer?.regroup(recovery)
      }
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
