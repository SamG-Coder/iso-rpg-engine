// Grows the species that are needed soon, keeps those that may be needed again for as long as there
// is room, and lets go of the rest.
import { growGrass, growPlant, growTree } from '../../content/treegen.js'
import { SPECIES, TURF } from './species.js'

const GROWERS = { tree: growTree, plant: growPlant, grass: growGrass }
const BUDGET = 1.0e9 // bytes of images that may be kept beyond what is needed

export class Flora {
  #grown = new Map() // species name to a promise that resolves once it can be planted
  #ready = new Set()
  #needed = new Set()
  #queue = Promise.resolve()

  // `announce` hears { name, record } when a species can be planted, and the name alone when it is
  // gone again.
  constructor(engine, announce) {
    Object.assign(this, { engine, announce })
  }

  // Resolves once all of these can be planted. With `pause`, the work is spread over many frames.
  need(names, pause) {
    return Promise.all([...names].map((name) => this.#grown.get(name) ?? this.#grow(name, pause)))
  }

  // `needed` are the species around the hero, `nearby` those a little further away. Both are
  // ordered by nothing in particular. Frees what is neither, and from the second as much as the
  // budget asks for.
  tend(needed, nearby, pause) {
    this.#needed = needed
    for (const name of [...this.#ready]) if (!needed.has(name) && !nearby.has(name)) this.#free(name)
    while (this.engine.stats.cardBytes > BUDGET && this.#freeOne());
    return this.need(needed, pause)
  }

  #grow(name, pause) {
    const { kind, recipe, light } = SPECIES[name] ?? TURF[name]
    const model = GROWERS[kind](light ? { ...recipe, light } : recipe)
    // Models are grown side by side, but turned into impostors one at a time.
    const grown = this.#queue.then(async () => this.#add(name, await model, { followsGround: kind === 'grass', pause }))
    this.#queue = grown.catch((error) => {
      console.error(`${name}: ${error.message}`)
      this.#grown.delete(name) // so that it is tried again
    })
    this.#grown.set(name, grown)
    return grown
  }

  async #add(name, model, options) {
    let record = await this.engine.addSpecies(name, model, options)
    while (!record && this.#freeOne()) record = await this.engine.addSpecies(name, model, options)
    if (!record) throw Error('there is no room left for it')
    this.#ready.add(name)
    this.announce({ name, record })
  }

  // Frees the species that has gone unused for longest. Returns false if all are needed.
  #freeOne() {
    const name = [...this.#ready].find((candidate) => !this.#needed.has(candidate))
    if (name) this.#free(name)
    return !!name
  }

  #free(name) {
    this.#ready.delete(name)
    this.#grown.delete(name)
    this.announce({ name })
    this.engine.removeSpecies(name)
  }
}
