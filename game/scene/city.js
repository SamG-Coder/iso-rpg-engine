import { Matrix4 } from 'three'
import { buildings } from './goldacre.js'

function library() {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./city.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      worker.terminate()
      if (data.error) reject(Error(data.error))
      else resolve(data)
    }
    worker.onerror = ({ message }) => {
      worker.terminate()
      reject(Error(message))
    }
    worker.postMessage({})
  })
}

export async function loadCity(engine, workers) {
  const { meshes, bricks } = await library()
  const city = {}
  for (const [name, brick] of Object.entries(bricks)) {
    const { min, voxel, size, filled } = brick
    city[name] = { brick: { min, voxel, size, filled, directory: engine.world.bricks.add(brick) } }
  }
  for (const worker of workers) worker.postMessage({ city })
  for (const [name, mesh] of Object.entries(meshes)) {
    const transforms = buildings.filter((b) => b.name === name).map(({ x, y, z, heading }) =>
      new Matrix4().makeRotationY(heading * Math.PI / 4).setPosition(x, y, z))
    engine.renderer.rigid.placeStatic(mesh, transforms)
  }
}
