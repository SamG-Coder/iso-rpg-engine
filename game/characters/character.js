// A person assembled from the parts that tools/blender builds: a body, clothes, hair and a beard.
import { loadModel } from '../../engine/model.js'

// Vite lists the files and gives each its address, in development and in the published build.
const found = import.meta.glob('../assets/hero/*', { query: '?url', import: 'default', eager: true })
const addressOf = (file) => found[`../assets/hero/${file}`]

export const SKIN = { fair: [0.62, 0.39, 0.29], tan: [0.5, 0.29, 0.19], brown: [0.27, 0.14, 0.085], dark: [0.12, 0.062, 0.04] }
export const HAIR = { black: [0.03, 0.022, 0.018], brown: [0.113, 0.061, 0.033], red: [0.3, 0.095, 0.03], blond: [0.46, 0.3, 0.14], grey: [0.36, 0.35, 0.34] }

// Dyes multiply the colour a garment was painted with. They keep cloth readable in deep shade.
const DYES = { cloak: [2.1, 2.2, 2.1], hose: [2, 2, 2], tunic: [1.6, 1.35, 1.35], boots: [1.7, 1.7, 1.7], gloves: [1.7, 1.7, 1.7], belt: [1.6, 1.6, 1.6] }

export const DEFAULT_LOOK = {
  skin: 'tan',
  hair: 'brown',
  hairstyle: 'hair-tied',
  beard: 'beard-short',
  clothes: ['linen', 'hose', 'tunic', 'boots', 'belt', 'gloves', 'cloak'],
}

// Files are fetched once, however many people wear them.
const files = new Map()
function once(key, load) {
  if (!files.has(key)) files.set(key, load())
  return files.get(key)
}

const readParts = () => once('parts', async () => (await fetch(addressOf('parts.json'))).json())
const readHuman = () => once('human', () => loadModel(addressOf('human.glb')))
const readPart = (name) =>
  once(name, async () => Object.values((await loadModel(addressOf(`${name}.glb`), (await readHuman()).skeleton)).meshes)[0])

// What to draw for a look: { mesh, tint, hair } for every visible part.
export async function assemble({ skin, hair, hairstyle, beard, clothes }) {
  const [list, { meshes }] = await Promise.all([readParts(), readHuman()])
  const hidden = new Set(clothes.flatMap((name) => list.garments[name].hides))
  const body = Object.entries(list.body)
    .filter(([name]) => !hidden.has(name))
    .map(([name, tint]) => ({ mesh: meshes[name], tint: tint === 'skin' ? SKIN[skin] : undefined }))
  const worn = clothes.filter((name) => !hidden.has(name)).map(async (name) => ({ mesh: await readPart(name), tint: DYES[name] }))
  const grown = ['brows', hairstyle, beard].filter(Boolean).map(async (name) => ({ mesh: await readPart(name), tint: HAIR[hair], hair: true }))
  return [...body, ...(await Promise.all([...worn, ...grown]))]
}

export async function loadCharacter(look = DEFAULT_LOOK) {
  const [{ motions }, { skeleton }, parts] = await Promise.all([readParts(), readHuman(), assemble(look)])
  return { motions, skeleton, parts }
}
