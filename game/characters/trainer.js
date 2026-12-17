import { CONTACT, EVASIONS, MOVES } from './duet.js'
import { GOAL } from './fighter.js'

// Memory lasts for one bout. Decisions use visible actions and past outcomes,
// never a participant's queue. Tests can replay a bout with a seeded generator.
export class Trainer {
  #wait
  #seen = 0
  #responded = 0
  #linked = 0
  #last
  #penultimate
  #repeats = 0
  #caution = 0
  #previousMove
  #nextToLastMove

  constructor(random, delay = 0.45) {
    this.random = random
    this.#wait = delay
  }

  regroup(recovery) {
    this.#wait = recovery + 0.12 + this.random() * 0.48
  }

  #choose(actor) {
    const options = MOVES.filter((move) => move !== this.#previousMove)
    let choice = options[Math.floor(this.random() * options.length)]
    if (actor.blocksFaced >= 2 && actor.passives.has('Adapt')) {
      choice = options.reduce((a, b) => a.seconds <= b.seconds ? a : b)
    } else if (actor.focus === 'Strength' && !this.#previousMove?.high && this.random() < 0.2) {
      choice = options.find((move) => move.high)
    } else if (actor.focus === 'Technique' && choice === this.#nextToLastMove) {
      choice = options[(options.indexOf(choice) + 1) % options.length]
    }
    this.#nextToLastMove = this.#previousMove
    this.#previousMove = choice
    return choice
  }

  #observe(actor, opponent) {
    if (opponent.incoming && opponent.elapsed >= 0.12 && opponent.serial !== this.#seen) {
      this.#seen = opponent.serial
      const alternating = actor.passives.has('Read Patterns') && opponent.move === this.#penultimate
      this.#repeats = opponent.move === this.#last || alternating ? Math.min(2, this.#repeats + 1) : 0
      this.#penultimate = this.#last
      this.#last = opponent.move
    }
    // Resolve registers a conceded point even when the regroup delay
    // outlasts the reaction and there is no decision during it.
    if (actor.mode !== 'reaction' || actor.blocked) return
    if (actor.passives.has('Resolve')) this.#caution = 0.18
    else if (this.#wait <= 0) this.#caution = 0.15
  }

  #defend(actor, opponent) {
    if (!opponent.incoming || opponent.serial !== this.#seen || opponent.serial === this.#responded) return false
    // A short guard raised on the first visible cue expires before a long
    // move arrives. Time the decision from the observed move's animation.
    const respondAt = Math.max(0.32, CONTACT * opponent.move.seconds - actor.guardDuration + 0.03)
    if (opponent.elapsed < respondAt) return false
    this.#responded = opponent.serial
    let chance = 0.43 + 0.16 * this.#repeats + this.#caution
    if (actor.focus === 'Defence') chance += 0.04
    if (opponent.score === GOAL - 1 && actor.passives.has('Last Stand')) chance += 0.08
    if ((!actor.ready && !actor.canFeint) || this.random() >= chance) return false
    if (actor.canFeint) actor.feint()
    this.#caution *= 0.5
    if (this.random() < 0.55 && actor.guard(opponent.move)) return true
    const dodge = EVASIONS[Math.floor(this.random() * EVASIONS.length)]
    return actor.dodge(dodge) || actor.guard(opponent.move)
  }

  update(seconds, actor, opponent) {
    this.#wait -= seconds
    this.#observe(actor, opponent)
    if (actor.mode === 'reaction' && actor.blocked && actor.passives.has('Counter')) {
      this.#wait = 0
      return
    }
    if (this.#wait > 0) return
    this.#wait = 0.08 + this.random() * 0.08
    if (actor.mode === 'reaction' || this.#defend(actor, opponent)) return
    if (actor.incoming && actor.phase > 0.24 && actor.canFeint && opponent.mode === 'guard' && this.random() < 0.35) {
      const reverse = MOVES.find((move) => move.side && move.side === -actor.move.side)
      if (reverse && !actor.queue.length) actor.attack(reverse)
      actor.feint()
      return
    }
    if (actor.mode === 'attack' && actor.phase >= CONTACT && actor.serial !== this.#linked) {
      this.#linked = actor.serial
      const follow = actor.passives.has('Flow') ? 0.75 : 0.58
      const chance = actor.lastOutcome === 'Hit' ? follow : 0.2
      if (actor.afford(28) && this.random() < chance) actor.attack(this.#choose(actor))
      return
    }
    if (!actor.ready || !actor.afford(18)) return
    if (opponent.incoming && opponent.serial !== this.#responded) return
    if (actor.attack(this.#choose(actor))) this.#wait = 0.22 + this.random() * 0.16
  }
}
