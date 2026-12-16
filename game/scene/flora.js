// Grows the species that are needed soon and lets go of those left far behind.
import { growGrass, growPlant, growTree } from '../../content/treegen.js'
import { SPECIES, TURF } from './species.js'

const GROWERS = { tree: growTree, plant: growPlant, grass: growGrass }

export class Flora {
  #growing = new Map() // species name to a promise of its record
  #baking = Promise.resolve()
  #wanted = new Set()

  // `announce` hears about every species that is ready for planting.
  constructor(engine, announce) {
    Object.assign(this, { engine, announce })
  }

  // Resolves once all of these can be planted. With `pause`, the work is spread over many frames.
  need(names, pause) {
    return Promise.all([...names].map((name) => this.#growing.get(name) ?? this.#grow(name, pause)))
  }

  #grow(name, pause) {
    const { kind, recipe, light } = SPECIES[name] ?? TURF[name]
    const grown = GROWERS[kind](light ? { ...recipe, light } : recipe)
    // Models are grown side by side, but turned into impostors one at a time.
    const baked = (this.#baking = Promise.all([grown, this.#baking]).then(async ([model]) => {
      const record = await this.engine.addSpecies(name, model, { followsGround: kind === 'grass', pause })
      this.announce({ name, ...record })
    }))
    this.#growing.set(name, baked)
    return baked
  }

  // Frees everything that is not listed. The latest list counts, also for what is still growing.
  async keepOnly(names) {
    this.#wanted = names
    for (const [name, grown] of this.#growing) {
      if (names.has(name)) continue
      await grown
      if (this.#wanted.has(name) || this.#growing.get(name) !== grown) continue
      this.#growing.delete(name)
      this.engine.removeSpecies(name)
    }
  }
}
