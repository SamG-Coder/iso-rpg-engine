// A person assembled from the parts that tools/blender builds: a body, clothes, hair and a beard.
import { loadModel, reshape } from '../../engine/model.js'
import { RACES, buildOf } from './races.js'

// Vite lists the files and gives each its address, in development and in the published build.
const found = import.meta.glob('../assets/hero/*', { query: '?url', import: 'default', eager: true })
const addressOf = (file) => found[`../assets/hero/${file}`]

export const HAIR = {
  black: [0.03, 0.022, 0.018],
  brown: [0.113, 0.061, 0.033],
  red: [0.3, 0.095, 0.03],
  blond: [0.46, 0.3, 0.14],
  grey: [0.36, 0.35, 0.34],
  white: [0.72, 0.7, 0.66],
}

// Dyes multiply the colour a garment was painted with. They keep cloth readable in deep shade.
const DYES = {
  cloak: [2.1, 2.2, 2.1],
  hose: [2, 2, 2],
  tunic: [1.6, 1.35, 1.35],
  boots: [1.7, 1.7, 1.7],
  gloves: [1.7, 1.7, 1.7],
  belt: [1.6, 1.6, 1.6],
}

// Rest heights in metres. The shoulder panels move independently of the train.
const DRAPE = {
  cloak: { pin: 1.22, edge: 0.26, train: true },
  tunic: { pin: 0.99, edge: 0.6 },
  'hair-long': { pin: 1.61, edge: 1.29 },
  'hair-tied': { pin: 1.61, edge: 1.29 },
  'hair-plait': { pin: 1.61, edge: 1.29 },
  'hair-waves': { pin: 1.61, edge: 1.29 },
}

export const DEFAULT_LOOK = {
  race: 'human',
  body: 'male',
  height: 1,
  weight: 1,
  era: null,
  skin: 'tan',
  hair: 'brown',
  hairstyle: 'hair-tied',
  beard: 'beard-short',
  clothes: ['linen', 'hose', 'tunic', 'boots', 'belt', 'gloves', 'cloak'],
}

// Each era fills the same tunic slot. Individual layers can still be swapped.
const OUTFITS = {
  greek: ['tunic'],
  roman: ['tunic', 'belt'],
  medieval: ['hose', 'tunic', 'belt', 'boots'],
}

// Files are fetched once, however many people wear them.
const files = new Map()
function once(key, load) {
  if (!files.has(key)) {
    const file = load().catch((error) => {
      files.delete(key)
      throw error
    })
    files.set(key, file)
  }
  return files.get(key)
}

const readParts = () =>
  once('parts', async () => {
    const response = await fetch(addressOf('parts.json'))
    if (!response.ok) throw Error(`Hero parts: ${response.status}`)
    return response.json()
  })

function readModel(name) {
  return once(name, async () => {
    const skeleton = name === 'human' ? undefined : (await readModel('human')).skeleton
    return loadModel(addressOf(`${name}.glb`), skeleton)
  })
}

// The head of a race, shaped once from the one that Blender built.
const heads = new Map()
function headOf(race, model, mesh) {
  const { head } = RACES[race]
  if (!head) return mesh
  const key = `${race} ${model}`
  if (!heads.has(key)) heads.set(key, reshape(mesh, head))
  return heads.get(key)
}

// Resolve each visible part and its surface and movement settings.
export async function assemble({
  race = DEFAULT_LOOK.race,
  body = DEFAULT_LOOK.body,
  skin = DEFAULT_LOOK.skin,
  hair = DEFAULT_LOOK.hair,
  hairstyle,
  beard,
  era,
  clothes = OUTFITS[era] ?? DEFAULT_LOOK.clothes,
}) {
  const list = await readParts()
  if (!Object.hasOwn(list.bodies, body)) throw Error(`Unknown body: ${body}`)
  const { model, fitted, outfits } = list.bodies[body]
  if (era != null && !Object.hasOwn(OUTFITS, era)) throw Error(`Unknown era: ${era}`)
  const cut = era != null && clothes.includes('tunic') ? outfits[era] : null
  if (hairstyle && !list.hair.includes(hairstyle)) throw Error(`Unknown hairstyle: ${hairstyle}`)
  if (beard && !list.beards.includes(beard)) throw Error(`Unknown beard: ${beard}`)
  if (!Object.hasOwn(RACES, race)) throw Error(`Unknown race: ${race}`)
  if (!Object.hasOwn(RACES[race].skin, skin) || !Object.hasOwn(HAIR, hair)) throw Error('Unknown skin or hair colour')
  for (const name of clothes) {
    if (!Object.hasOwn(list.garments, name)) throw Error(`Unknown garment: ${name}`)
  }
  const readPart = async (name) => Object.values((await readModel(fitted[name] ?? name)).meshes)[0]
  const hidden = new Set(clothes.flatMap((name) => list.garments[name].hides))
  const outfit = cut && readModel(cut.model)
  if (cut?.arms) hidden.delete('arms')
  const worn = clothes
    .filter((name) => !hidden.has(name))
    .map(async (name) => {
      const garment = name === 'tunic' ? cut : null
      return {
        mesh: garment ? (await outfit).meshes[garment.model] : await readPart(name),
        tint: DYES[name],
        drape: garment ? { ...DRAPE.tunic, edge: garment.edge } : DRAPE[name],
        material: ['boots', 'belt', 'gloves'].includes(name) ? 'leather' : 'cloth',
      }
    })
  const grown = ['brows', hairstyle, beard].filter(Boolean).map(async (name) => ({
    mesh: await readPart(name),
    tint: HAIR[hair],
    hair: true,
    drape: DRAPE[fitted[name] ?? name],
    hood: clothes.includes('cloak'),
  }))
  const [{ meshes }, parts, fittedOutfit] = await Promise.all([
    readModel(model),
    Promise.all([...worn, ...grown]),
    outfit,
  ])
  const bodyParts = { ...meshes, head: headOf(race, model, meshes.head) }
  if (cut?.arms) bodyParts.arms = fittedOutfit.meshes[cut.arms]
  const exposed = Object.entries(list.body)
    .filter(([name]) => !hidden.has(name))
    .map(([name, tint]) => ({
      mesh: bodyParts[name],
      tint: tint === 'skin' ? RACES[race].skin[skin] : undefined,
      material: tint,
    }))
  return [...exposed, ...parts]
}

// Everything it takes to put a person into the world: see Engine.addActor and Walker.
export async function loadCharacter(look = DEFAULT_LOOK) {
  const [{ motions, bodies }, { skeleton }, parts] = await Promise.all([
    readParts(),
    readModel('human'),
    assemble(look),
  ])
  const sizes = skeleton.sizesFor(buildOf({ ...DEFAULT_LOOK, ...look }))
  return { motions, skeleton, parts, sizes, walkClip: bodies[look.body ?? DEFAULT_LOOK.body].walk }
}
