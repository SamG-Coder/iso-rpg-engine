// Grows species when the hero comes near the places where they live. Packed as they are, all those
// of the map fit into memory together, so none is ever thrown away or grown twice.
import { growGrass, growPlant, growTree } from '../../content/treegen.js'
import { PLACES } from './places.js'
import { SPECIES } from './species.js'
import { lowerBark } from './resources.js'
import { TRODDEN, TURF, grassesOf } from './turf.js'

// Plants of the garden at the start are seen from close by, so they get a finer card as well.
const CLOSE_DENSITY = 340 // texels per metre
export const SEEN_CLOSE = new Set([
  ...PLACES.garden.features.map(({ species }) => species),
  ...grassesOf('meadow'),
  TRODDEN,
])

const GROWERS = { tree: growTree, plant: growPlant, grass: growGrass }

export class Flora {
  #models = new Map() // species name to the promise of a model that nobody has used yet
  #grown = new Map() // species name to a promise that resolves once it can be planted
  #queue = Promise.resolve()

  // `announce` hears { name, record } when a species can be planted.
  constructor(engine, announce) {
    Object.assign(this, { engine, announce })
  }

  // Resolves once all of these can be planted.
  need(names) {
    return Promise.all([...names].map((name) => this.#grown.get(name) ?? this.#grow(name)))
  }

  // Starts to grow models, the slowest part by far. This needs no world yet.
  sow(names) {
    for (const name of names) {
      if (this.#models.has(name) || this.#grown.has(name)) continue
      const { kind, recipe, light } = SPECIES[name] ?? TURF[name]
      const model = GROWERS[kind](light ? { ...recipe, light } : recipe)
      model.catch(() => {}) // need() reports it
      this.#models.set(name, model)
    }
  }

  #grow(name) {
    const { kind } = SPECIES[name] ?? TURF[name]
    this.sow([name])
    const model = this.#models.get(name)
    this.#models.delete(name)
    // Models are grown side by side, but turned into impostors one at a time.
    const grown = this.#queue.then(async () => {
      const followsGround = kind === 'grass'
      const closeDensity = SEEN_CLOSE.has(name) ? CLOSE_DENSITY : undefined
      const grownModel = await model
      const record = await this.engine.addSpecies(name, grownModel, { followsGround, closeDensity })
      if (kind === 'tree') {
        const bark = grownModel.parts.find((part) => !part.leaf)
        if (bark) this.engine.world.species[record.index].bark = lowerBark(bark, SPECIES[name].trunk)
      }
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
