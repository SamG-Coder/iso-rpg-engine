// Builds chunks of the world off the main thread.
import { CHUNK, packChunk } from '../../engine/chunk.js'
import { Planter } from './planter.js'
import { SPECIES } from './species.js'

const planter = new Planter()
const known = new Map() // what the engine said about each species

function build(i, j) {
  const patch = planter.patch(i, j)
  const grown = (plants) =>
    plants.flatMap((plant) => (known.has(plant.species) ? { ...plant, species: known.get(plant.species) } : []))
  const own = planter.plants(i, j)
  const chunk = packChunk({
    ...patch.texels(),
    corner: [i * CHUNK, j * CHUNK],
    heightAt: (x, z) => patch.heightAt(x, z),
    plants: grown(own),
    around: grown(planter.around(i, j)),
  })
  const trunks = own.filter(({ species }) => SPECIES[species]?.trunk)
  const obstacles = Float32Array.from(
    trunks.flatMap(({ species, x, z, scale }) => [x, z, SPECIES[species].trunk * scale]),
  )
  return { i, j, ...chunk, obstacles }
}

onmessage = ({ data: { species, i, j } }) => {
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
