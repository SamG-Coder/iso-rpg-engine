// A person assembled from the parts that tools/blender builds: a body, clothes, hair and a beard.
import { loadModel } from '../../engine/model.js'

// Vite lists the files and gives each its address, in development and in the published build.
const found = import.meta.glob('../assets/hero/*', { query: '?url', import: 'default', eager: true })
const addressOf = (file) => found[`../assets/hero/${file}`]

export const SKIN = { fair: [0.62, 0.39, 0.29], tan: [0.5, 0.29, 0.19], brown: [0.27, 0.14, 0.085], dark: [0.12, 0.062, 0.04] }
export const HAIR = { black: [0.03, 0.022, 0.018], brown: [0.113, 0.061, 0.033], red: [0.3, 0.095, 0.03], blond: [0.46, 0.3, 0.14], grey: [0.36, 0.35, 0.34] }

// Dyes multiply the colour a garment was painted with. They keep cloth readable in deep shade.
const DYES = { cloak: [2.1, 2.2, 2.1], hose: [2, 2, 2], tunic: [1.6, 1.35, 1.35], boots: [1.7, 1.7, 1.7], gloves: [1.7, 1.7, 1.7], belt: [1.6, 1.6, 1.6] }

// Rest heights in metres. The shoulder panels move independently of the train.
const DRAPE = {
  cloak: { pin: 1.22, edge: 0.26, train: true },
  tunic: { pin: 0.99, edge: 0.60 },
  'hair-long': { pin: 1.61, edge: 1.29 },
  'hair-tied': { pin: 1.61, edge: 1.29 },
  'hair-plait': { pin: 1.61, edge: 1.29 },
  'hair-waves': { pin: 1.61, edge: 1.29 },
}

export const DEFAULT_LOOK = {
  body: 'male',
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

const readParts = () => once('parts', async () => {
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

// Resolve each visible part and its surface and movement settings.
export async function assemble({
  body = DEFAULT_LOOK.body, skin = DEFAULT_LOOK.skin, hair = DEFAULT_LOOK.hair,
  hairstyle, beard, era, clothes = OUTFITS[era] ?? DEFAULT_LOOK.clothes,
}) {
  const list = await readParts()
  if (!Object.hasOwn(list.bodies, body)) throw Error(`Unknown body: ${body}`)
  const { model, fitted, outfits } = list.bodies[body]
  if (era != null && !Object.hasOwn(OUTFITS, era)) throw Error(`Unknown era: ${era}`)
  const cut = era != null && clothes.includes('tunic') ? outfits[era] : null
  if (hairstyle && !list.hair.includes(hairstyle)) throw Error(`Unknown hairstyle: ${hairstyle}`)
  if (beard && !list.beards.includes(beard)) throw Error(`Unknown beard: ${beard}`)
  if (!Object.hasOwn(SKIN, skin) || !Object.hasOwn(HAIR, hair)) throw Error('Unknown skin or hair colour')
  for (const name of clothes) {
    if (!Object.hasOwn(list.garments, name)) throw Error(`Unknown garment: ${name}`)
  }
  const readPart = async (name) => Object.values((await readModel(fitted[name] ?? name)).meshes)[0]
  const hidden = new Set(clothes.flatMap((name) => list.garments[name].hides))
  const outfit = cut && readModel(cut.model)
  if (cut?.arms) hidden.delete('arms')
  const worn = clothes.filter((name) => !hidden.has(name)).map(async (name) => {
    const garment = name === 'tunic' ? cut : null
    return {
      mesh: garment ? (await outfit).meshes[garment.model] : await readPart(name),
      tint: DYES[name],
      drape: garment ? { ...DRAPE.tunic, edge: garment.edge } : DRAPE[name],
      material: ['boots', 'belt', 'gloves'].includes(name) ? 'leather' : 'cloth',
    }
  })
  const grown = ['brows', hairstyle, beard].filter(Boolean).map(async (name) => ({
    mesh: await readPart(name), tint: HAIR[hair], hair: true,
    drape: DRAPE[fitted[name] ?? name], hood: clothes.includes('cloak'),
  }))
  const [{ meshes }, parts, fittedOutfit] = await Promise.all([readModel(model), Promise.all([...worn, ...grown]), outfit])
  const bodyParts = cut?.arms ? { ...meshes, arms: fittedOutfit.meshes[cut.arms] } : meshes
  const exposed = Object.entries(list.body)
    .filter(([name]) => !hidden.has(name))
    .map(([name, tint]) => ({ mesh: bodyParts[name], tint: tint === 'skin' ? SKIN[skin] : undefined, material: tint }))
  return [...exposed, ...parts]
}

export async function loadCharacter(look = DEFAULT_LOOK) {
  const [{ motions, bodies }, { skeleton }, parts] = await Promise.all([readParts(), readModel('human'), assemble(look)])
  return { motions, skeleton, parts, walkClip: bodies[look.body ?? DEFAULT_LOOK.body].walk }
}
