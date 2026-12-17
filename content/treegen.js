// A small worker pool in front of TreeGen. Every job gets the next free worker. A recipe marked
// `light` comes without a voxel brick, so rays pass through it.

const MAX_WORKERS = 6

// The highest detail TreeGen offers: close-up leaves, doubled curves and rings, 2K maps.
const MAX_DETAIL = { detail: 'closeup', curveRes: 2, ringRes: 2, resolution: 2048, barkResolution: 2048 }

const idle = []
const waiting = []
let started = 0

function run(job) {
  return new Promise((resolve, reject) => {
    waiting.push({ job, resolve, reject })
    dispatch()
  })
}

function dispatch() {
  if (!waiting.length) return
  let worker = idle.pop()
  if (!worker) {
    if (started >= Math.min(MAX_WORKERS, navigator.hardwareConcurrency - 1 || 1)) return
    started++
    worker = new Worker(new URL('./treegen.worker.js', import.meta.url), { type: 'module' })
  }
  const { job, resolve, reject } = waiting.shift()
  const settle = (callback) => (event) => {
    idle.push(worker)
    callback(event)
    dispatch()
  }
  worker.onmessage = settle(({ data }) => resolve(data))
  worker.onerror = settle((event) => reject(Error(`${job.kind}: ${event.message}`)))
  worker.postMessage(job)
}

export const growTree = (recipe) => run({ kind: 'plant', animated: true, recipe: { ...MAX_DETAIL, ...recipe } })
export const growPlant = (recipe) => run({ kind: 'plant', recipe: { detail: 'closeup', resolution: 1024, ...recipe } })
export const growGrass = (recipe) => run({ kind: 'grass', recipe: { quality: 'high', size: 3, ...recipe } })
export const makeGround = (recipe) => run({ kind: 'ground', recipe, size: 1024 })
