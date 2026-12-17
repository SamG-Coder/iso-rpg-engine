import { CONTACT, EVASIONS, MOVES } from './duet.js'

// Memory lasts for one bout. Decisions use visible actions and past outcomes,
// never a participant's queue. Tests can replay a bout with a seeded generator.
export class Trainer {
  #wait = 0.45
  #seen = 0
  #responded = 0
  #linked = 0
  #last
  #repeats = 0
  #caution = 0
  #previousMove

  constructor(random) {
    this.random = random
  }

  #choose() {
    const options = MOVES.filter((move) => move !== this.#previousMove)
    this.#previousMove = options[Math.floor(this.random() * options.length)]
    return this.#previousMove
  }

  update(seconds, npc, hero) {
    this.#wait -= seconds
    if (hero.incoming && hero.elapsed >= 0.12 && hero.serial !== this.#seen) {
      this.#seen = hero.serial
      this.#repeats = hero.move === this.#last ? Math.min(2, this.#repeats + 1) : 0
      this.#last = hero.move
    }
    if (this.#wait > 0) return
    this.#wait = 0.08 + this.random() * 0.08

    if (npc.mode === 'reaction') {
      if (!npc.blocked) this.#caution = 0.15
      return
    }
    if (hero.incoming && hero.serial === this.#seen && hero.serial !== this.#responded && hero.elapsed >= 0.32) {
      this.#responded = hero.serial
      const chance = 0.43 + 0.16 * this.#repeats + this.#caution
      if ((npc.ready || npc.canFeint) && this.random() < chance) {
        if (npc.canFeint) npc.feint()
        this.#caution *= 0.5
        if (this.random() < 0.55 && npc.guard(hero.move)) return
        const dodge = EVASIONS[Math.floor(this.random() * EVASIONS.length)]
        if (npc.dodge(dodge) || npc.guard(hero.move)) return
      }
    }
    if (npc.incoming && npc.phase > 0.24 && npc.canFeint && hero.mode === 'guard' && this.random() < 0.35) {
      npc.feint()
      return
    }
    if (npc.mode === 'attack' && npc.phase >= CONTACT && npc.serial !== this.#linked) {
      this.#linked = npc.serial
      const chance = npc.lastOutcome === 'Hit' ? 0.58 : 0.2
      if (npc.afford(28) && this.random() < chance) npc.attack(this.#choose())
      return
    }
    if (!npc.ready || !npc.afford(18)) return
    if (hero.incoming && hero.serial !== this.#responded) return
    if (npc.attack(this.#choose())) this.#wait = 0.28 + this.random() * 0.16
  }
}
