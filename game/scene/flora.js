// Grows species when the hero comes near the places where they live. Packed as they are, all those
// of the map fit into memory together, so none is ever thrown away or grown twice.
import { growGrass, growPlant, growTree } from '../../content/treegen.js'
import { SPECIES, TURF } from './species.js'

const GROWERS = { tree: growTree, plant: growPlant, grass: growGrass }

export class Flora {
  #grown = new Map() // species name to a promise that resolves once it can be planted
  #queue = Promise.resolve()

  // `announce` hears { name, record } when a species can be planted.
  constructor(engine, announce) {
    Object.assign(this, { engine, announce })
  }

  // Resolves once all of these can be planted. With `pause`, the work is spread over many frames.
  need(names, pause) {
    return Promise.all([...names].map((name) => this.#grown.get(name) ?? this.#grow(name, pause)))
  }

  #grow(name, pause) {
    const { kind, recipe, light } = SPECIES[name] ?? TURF[name]
    const model = GROWERS[kind](light ? { ...recipe, light } : recipe)
    // Models are grown side by side, but turned into impostors one at a time.
    const grown = this.#queue.then(async () => {
      const record = await this.engine.addSpecies(name, await model, { followsGround: kind === 'grass', pause })
      this.announce({ name, record })
    })
    this.#queue = grown.catch((error) => {
      console.error(`${name}: ${error.message}`)
      this.#grown.delete(name) // so that it is tried again
    })
    this.#grown.set(name, grown)
    return grown
  }
}
