// Spreads heavy work over many frames. Whoever has such work cuts it into pieces and asks before each
// one. How much fits into a frame is found out by watching whether frames come late, so a slow
// graphics card gets smaller helpings than a fast one.
const BUDGET = { first: 2000, least: 400, most: 6000, hurried: 120000 } // rough microseconds per frame
const LATE = 1.5 // times the usual gap between two frames
const PAUSE = 100 // milliseconds without a frame after which the gap says nothing

const nextFrame = () => new Promise(requestAnimationFrame)

export class Pace {
  isHurried = false // while there is nothing to see that could stutter
  #budget = BUDGET.first
  #left = BUDGET.first
  #usual = Infinity // milliseconds between frames that came on time
  #last = -Infinity
  #turn = Promise.resolve()

  // How many times larger than usual the pieces may be. Fewer large ones are done sooner.
  get helping() {
    return this.isHurried ? 16 : 1
  }

  // Resolves as soon as a piece of work of this size may start.
  spend(cost) {
    this.#turn = this.#turn.then(async () => {
      while (this.#left <= 0) this.#begin(await nextFrame())
      this.#left -= cost
    })
    return this.#turn
  }

  #begin(now) {
    const gap = now - this.#last
    this.#last = now
    if (gap < PAUSE) {
      const isLate = gap > this.#usual * LATE
      this.#usual = Math.min(gap, this.#usual * 1.01)
      this.#budget = Math.min(BUDGET.most, Math.max(BUDGET.least, this.#budget * (isLate ? 0.6 : 1.06)))
    }
    this.#left = this.isHurried ? BUDGET.hurried : this.#budget
  }
}
