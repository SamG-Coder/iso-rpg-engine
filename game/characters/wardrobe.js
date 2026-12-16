// Changes how a hero looks. Changes may come faster than new clothes can be fetched, so they wait in
// line, and the hero keeps the old look until the new one is complete.
import { loadCharacter } from './character.js'
import { buildOf } from './races.js'

const SIZES = ['height', 'weight']

export class Wardrobe {
  #pending = Promise.resolve()

  // `look` is what the hero wears now, see DEFAULT_LOOK.
  constructor(engine, walker, look) {
    Object.assign(this, { engine, walker, look })
  }

  // `changes` holds any part of a look. A new era brings its usual clothes.
  wear(changes) {
    const done = this.#pending.then(() => this.#change(changes))
    this.#pending = done.catch(() => {})
    return done
  }

  async #change(changes) {
    const { actor } = this.walker
    const next = { ...this.look, ...changes }
    if ('era' in changes && !('clothes' in changes)) delete next.clothes
    if (Object.keys(changes).every((key) => SIZES.includes(key))) {
      actor.sizes = actor.skeleton.sizesFor(buildOf(next))
    } else {
      const { parts, sizes, walkClip } = await loadCharacter(next)
      this.engine.setActorParts(actor, parts)
      actor.sizes = sizes
      this.walker.setWalkClip(walkClip)
    }
    this.look = next
  }
}
