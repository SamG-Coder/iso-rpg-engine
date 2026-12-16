// Capture the engine's packed meshes, drape settings and 60 Hz animation for period_frames.py.
// Run from the repo root: node tools/blender/sample_period.mjs <output directory>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { Cloth } from '../../engine/cloth.js'
import { compose } from '../../engine/model.js'

const folder = process.argv[2]
if (!folder) throw Error('Specify an output directory for the period samples')
mkdirSync(folder, { recursive: true })
const fps = 60
const origin = new Float32Array(16)
compose(origin, 0, [0, 0, 0], 0, [0, 0, 0, 1], 0)
const styles = { greek: 'hair-cropped', roman: 'hair-curly', english: 'hair-tied' }

function sample({ skeleton, motions }, clip) {
  const { seconds, speed } = motions[clip]
  const frames = Math.round(seconds * fps)
  const cloth = new Cloth()
  const values = new Float32Array(12)
  const rows = []
  // Warm up the springs for three loops. Only the cloth sees the actor's travel.
  for (let i = -3 * frames; i < frames; i++) {
    const phase = ((i + 3 * frames) % frames) / frames
    const motion = [{ clip, phase, weight: 1 }]
    const pose = skeleton.pose(motion, origin)
    cloth.update({ skeleton, heading: 0, position: [0, 0, i * speed / fps], motion }, i / fps, pose)
    if (i < 0) continue
    cloth.write(values, 0)
    rows.push(...values, ...pose)
  }
  return new Float32Array(rows)
}

// Resolve the same import.meta.glob asset addresses as the game.
const vite = await createServer({ server: { middlewareMode: true, ws: false, hmr: false, watch: null } })
try {
  globalThis.fetch = async url => new Response(readFileSync(join(process.cwd(), url)))
  const { loadCharacter } = await vite.ssrLoadModule('/game/characters/character.js')
  const { bodies } = JSON.parse(readFileSync('game/assets/hero/parts.json', 'utf8'))
  for (const [body, { outfits }] of Object.entries(bodies)) {
    for (const [race, { model }] of Object.entries(outfits)) {
      const beard = body === 'male' && race !== 'roman' ? 'beard-short' : null
      const actor = await loadCharacter({ body, race, hairstyle: styles[race], beard })
      const parts = actor.parts.map(({ mesh, ...settings }, index) => {
        const file = model + '-' + index
        writeFileSync(join(folder, file + '.v'), new Uint8Array(mesh.vertices))
        writeFileSync(join(folder, file + '.i'), mesh.indices)
        return { file, ...settings }
      })
      for (const gait of ['walk', 'run']) {
        const clip = body === 'female' ? gait + '-female' : gait
        writeFileSync(join(folder, model + '-' + gait + '.skel'), sample(actor, clip))
      }
      const manifest = { joints: actor.skeleton.names.length, parts }
      writeFileSync(join(folder, model + '.json'), JSON.stringify(manifest))
    }
  }
} finally {
  await vite.close()
}
