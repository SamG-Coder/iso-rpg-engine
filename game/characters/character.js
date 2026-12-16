// A person assembled from the parts that tools/blender builds: a body, clothes, hair and a beard.
import { loadModel } from '../../engine/model.js'
import { RACES } from './races.js'

// Vite lists the files and gives each its address, in development and in the published build.
const found = import.meta.glob('../assets/hero/*', { query: '?url', import: 'default', eager: true })
const addressOf = (file) => found[`../assets/hero/${file}`]

export const SKIN = {
  pale: [0.7, 0.49, 0.4],
  fair: [0.62, 0.39, 0.29],
  tan: [0.5, 0.29, 0.19],
  olive: [0.39, 0.24, 0.145],
  brown: [0.27, 0.14, 0.085],
  dark: [0.12, 0.062, 0.04],
}

export const HAIR = {
  black: [0.03, 0.022, 0.018],
  brown: [0.113, 0.061, 0.033],
  red: [0.3, 0.095, 0.03],
  blond: [0.46, 0.3, 0.14],
  grey: [0.36, 0.35, 0.34],
  white: [0.72, 0.7, 0.66],
}

// Multiplies the colour a garment was painted with.
const DYES = {
  hose: [1.5, 1.5, 1.5],
  tunic: [1.12, 1.06, 1.04],
  boots: [1.25, 1.25, 1.25],
  gloves: [1.25, 1.25, 1.25],
  belt: [1.2, 1.2, 1.2],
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
  race: 'greek',
  body: 'male',
  height: 1,
  weight: 1,
  skin: 'tan',
  hair: 'brown',
  hairstyle: 'hair-cropped',
  beard: 'beard-short',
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

// Finds the parts of a look, each with its surface and the way it moves. `clothes` replaces the
// layers that people of this race usually wear.
export async function assemble(look) {
  const { race, body, skin, hair, hairstyle, beard, ...rest } = { ...DEFAULT_LOOK, ...look }
  const list = await readParts()
  if (!Object.hasOwn(RACES, race)) throw Error(`Unknown race: ${race}`)
  if (!Object.hasOwn(list.bodies, body)) throw Error(`Unknown body: ${body}`)
  if (!Object.hasOwn(SKIN, skin) || !Object.hasOwn(HAIR, hair)) throw Error('Unknown skin or hair colour')
  if (hairstyle && !list.hair.includes(hairstyle)) throw Error(`Unknown hairstyle: ${hairstyle}`)
  if (beard && !list.beards.includes(beard)) throw Error(`Unknown beard: ${beard}`)
  const { clothes = RACES[race].clothes } = rest
  for (const name of clothes) {
    if (!Object.hasOwn(list.garments, name)) throw Error(`Unknown garment: ${name}`)
  }
  const { model, fitted, outfits } = list.bodies[body]
  const cut = clothes.includes('tunic') ? outfits[race] : null
  const readPart = async (name) => Object.values((await readModel(fitted[name] ?? name)).meshes)[0]
  const hidden = new Set(clothes.flatMap((name) => list.garments[name].hides))
  const tailored = cut && readModel(cut.model)
  if (cut?.arms) hidden.delete('arms')
  const worn = clothes
    .filter((name) => !hidden.has(name))
    .map(async (name) => {
      const garment = name === 'tunic' ? cut : null
      return {
        mesh: garment ? (await tailored).meshes[garment.model] : await readPart(name),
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
  const [{ meshes }, parts, own] = await Promise.all([readModel(model), Promise.all([...worn, ...grown]), tailored])
  const bare = cut?.arms ? { ...meshes, arms: own.meshes[cut.arms] } : meshes
  const exposed = Object.entries(list.body)
    .filter(([name]) => !hidden.has(name))
    .map(([name, tint]) => ({
      mesh: bare[name],
      tint: tint === 'skin' ? SKIN[skin] : undefined,
      material: tint,
    }))
  return [...exposed, ...parts]
}

// The measures of a hero for Skeleton.sizesFor: taller or shorter, leaner or heavier.
export function buildOf({ height, weight }) {
  const [long, wide] = [height, height * weight]
  return {
    ...{ legs: long, torso: long, arms: long, head: Math.sqrt(height) },
    ...{ shoulders: height * Math.sqrt(weight), girth: wide, limbs: wide },
  }
}

// Everything it takes to put a person into the world: see Engine.addActor and Walker.
export async function loadCharacter(look) {
  const whole = { ...DEFAULT_LOOK, ...look }
  const [{ motions, bodies }, { skeleton }, parts] = await Promise.all([
    readParts(),
    readModel('human'),
    assemble(whole),
  ])
  const { walk } = bodies[whole.body]
  return { motions, skeleton, parts, sizes: skeleton.sizesFor(buildOf(whole)), walkClip: walk }
}
