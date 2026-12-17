// Builds chunks of the world off the main thread.
import { CHUNK, packChunk } from '../../engine/chunk.js'
import { Planter } from './planter.js'
import { SPECIES } from './species.js'
import { resourceKey } from './resources.js'

const planter = new Planter()
const known = new Map() // what the engine said about each species
const felled = new Set()
const standing = ({ species, x, z }) => SPECIES[species]?.kind !== 'tree' || !felled.has(resourceKey(x, z))

function build(i, j) {
  const patch = planter.patch(i, j)
  const grown = (plants) =>
    plants.flatMap((plant) => (known.has(plant.species) ? { ...plant, species: known.get(plant.species) } : []))
  const own = planter.plants(i, j).filter(standing)
  const chunk = packChunk({
    ...patch.texels(),
    corner: [i * CHUNK, j * CHUNK],
    heightAt: (x, z) => patch.heightAt(x, z),
    plants: grown(own),
    around: grown(planter.around(i, j).filter(standing)),
  })
  const trunks = own.filter(({ species }) => SPECIES[species]?.trunk)
  const obstacles = Float32Array.from(
    trunks.flatMap(({ species, x, z, scale }) => [x, z, SPECIES[species].trunk * scale]),
  )
  return { i, j, ...chunk, obstacles }
}

onmessage = ({ data: { species, i, j, remove } }) => {
  if (remove) return felled.add(remove)
  if (species) return known.set(species.name, species.record)
  try {
    const chunk = build(i, j)
    const { heights, soil, instances, parts, cells, obstacles } = chunk
    postMessage(
      chunk,
      [heights, soil, instances, parts, cells, obstacles].map(({ buffer }) => buffer),
    )
  } catch (error) {
    postMessage({ i, j, error: error.message })
  }
}
