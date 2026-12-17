import { CONTACT, EVASIONS, MOVES } from './duet.js'

// Memory lasts for one bout. Decisions use visible actions and past outcomes,
// never a participant's queue. Tests can replay a bout with a seeded generator.
export class Trainer {
  #wait
  #seen = 0
  #responded = 0
  #linked = 0
  #last
  #repeats = 0
  #caution = 0
  #previousMove

  constructor(random, delay = 0.45) {
    this.random = random
    this.#wait = delay
  }

  #choose() {
    const options = MOVES.filter((move) => move !== this.#previousMove)
    this.#previousMove = options[Math.floor(this.random() * options.length)]
    return this.#previousMove
  }

  update(seconds, actor, opponent) {
    this.#wait -= seconds
    if (opponent.incoming && opponent.elapsed >= 0.12 && opponent.serial !== this.#seen) {
      this.#seen = opponent.serial
      this.#repeats = opponent.move === this.#last ? Math.min(2, this.#repeats + 1) : 0
      this.#last = opponent.move
    }
    if (this.#wait > 0) return
    this.#wait = 0.08 + this.random() * 0.08

    if (actor.mode === 'reaction') {
      if (!actor.blocked) this.#caution = 0.15
      return
    }
    if (opponent.incoming && opponent.serial === this.#seen && opponent.serial !== this.#responded && opponent.elapsed >= 0.32) {
      this.#responded = opponent.serial
      const chance = 0.43 + 0.16 * this.#repeats + this.#caution
      if ((actor.ready || actor.canFeint) && this.random() < chance) {
        if (actor.canFeint) actor.feint()
        this.#caution *= 0.5
        if (this.random() < 0.55 && actor.guard(opponent.move)) return
        const dodge = EVASIONS[Math.floor(this.random() * EVASIONS.length)]
        if (actor.dodge(dodge) || actor.guard(opponent.move)) return
      }
    }
    if (actor.incoming && actor.phase > 0.24 && actor.canFeint && opponent.mode === 'guard' && this.random() < 0.35) {
      const reverse = MOVES.find((move) => move.side && move.side === -actor.move.side)
      if (reverse && !actor.queue.length) actor.attack(reverse)
      actor.feint()
      return
    }
    if (actor.mode === 'attack' && actor.phase >= CONTACT && actor.serial !== this.#linked) {
      this.#linked = actor.serial
      const chance = actor.lastOutcome === 'Hit' ? 0.58 : 0.2
      if (actor.afford(28) && this.random() < chance) actor.attack(this.#choose())
      return
    }
    if (!actor.ready || !actor.afford(18)) return
    if (opponent.incoming && opponent.serial !== this.#responded) return
    if (actor.attack(this.#choose())) this.#wait = 0.22 + this.random() * 0.16
  }
}
