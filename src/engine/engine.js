// The public face of the engine: add species, set a world, then move the sun, lantern and camera.
import { IsoCamera } from './camera.js'
import { requestGPU } from './gpu.js'
import { ImpostorBaker } from './impostor.js'
import { Renderer } from './renderer.js'
import { skyFor } from './sky.js'
import { createWorld } from './world.js'

const STILL_FRAMES = 256 // samples after which a pixel rests. Keep in step with view.wgsl
const MOVING_FRAMES = 12 // history kept while the light changes
const CACHE_SLICES = 8
const CACHE_REFRESHES = 256 // after which the cache rests too, until the light changes

const DARK = { position: [0, -100, 0], radius: 0.1, colour: [0, 0, 0] }

export class Engine {
  camera = new IsoCamera()
  sun = { elevation: 0.75, azimuth: 2.4 }
  lantern = null // { position, radius, colour }
  debugView = 0
  species = {}
  #lighting = ''
  #picture = ''
  #sinceLight = 0
  #sincePicture = 0

  static async create(canvas, options) {
    return new Engine(await requestGPU(), canvas, options)
  }

  constructor(device, canvas, options) {
    this.device = device
    this.canvas = canvas
    this.baker = new ImpostorBaker(device, options)
  }

  // `model` holds mesh parts and an optional voxel brick. Without a brick, rays pass through.
  addSpecies(name, { parts, brick }, { followsGround = false } = {}) {
    this.species[name] = { name, brick, followsGround, card: this.baker.bake(parts) }
  }

  // `height` is the solid ground. `water` adds { level, absorption, tint, reflectivity, ripple }.
  setWorld(world) {
    const level = world.water?.level ?? -Infinity
    this.height = (x, z) => Math.max(level, world.height(x, z))
    this.renderer = new Renderer(
      this.device,
      this.canvas,
      createWorld(this.device, { ...world, species: this.species }),
    )
  }

  // Draws one frame. Returns false once the image is finished. From then on only water moves,
  // which costs next to nothing, and without water on screen nothing is drawn at all.
  render(time = performance.now() / 1000) {
    const { canvas, camera, renderer } = this
    const scale = window.devicePixelRatio
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((length) =>
      Math.max(2, 2 * Math.round((length * scale) / 2)),
    )
    renderer.resize(width, height)
    const view = { ...camera.project(height), heading: camera.heading }
    this.#trackChanges(view, width)
    const finished = this.#samples > STILL_FRAMES
    if (finished && !renderer.waterInView) return false

    const refreshes = Math.floor(this.#sinceLight / CACHE_SLICES)
    renderer.render(view, {
      time,
      finished,
      cacheResting: refreshes > CACHE_REFRESHES,
      sky: skyFor(this.sun),
      lantern: this.lantern ?? DARK,
      debugView: this.debugView,
      // A plain average would hold on to light from before a change. These weigh fresh samples two
      // and three times as much, so old light fades with the square and the cube of time.
      historyLimit: Math.min(STILL_FRAMES, Math.max(MOVING_FRAMES, this.#sinceLight / 2)),
      cacheBlend: Math.min(0.5, 3 / (refreshes + 3)),
    })
    return !finished
  }

  // Samples in the oldest pixels on screen. They cannot be finished before the light has settled.
  get #samples() {
    return Math.min(this.#sincePicture, this.#sinceLight / 2) + 1
  }

  #trackChanges(view, width) {
    const lighting = JSON.stringify([this.sun, this.lantern])
    const picture = JSON.stringify([view, width, this.debugView, lighting])
    this.#sinceLight = lighting === this.#lighting ? this.#sinceLight + 1 : 0
    this.#sincePicture = picture === this.#picture ? this.#sincePicture + 1 : 0
    this.#lighting = lighting
    this.#picture = picture
  }

  // World position of the ground under a canvas point given in CSS pixels.
  pick(x, y) {
    const { canvas, camera } = this
    const { right, up, toEye, focus, pixelsPerMetre } = camera.project(canvas.clientHeight)
    const across = (x - canvas.clientWidth / 2) / pixelsPerMetre
    const rise = (canvas.clientHeight / 2 - y) / pixelsPerMetre
    const start = focus.map((value, i) => value + right[i] * across + up[i] * rise)
    let ground = 0
    let point = start
    for (let i = 0; i < 6; i++) {
      const t = (ground - start[1]) / toEye[1]
      point = start.map((value, axis) => value + toEye[axis] * t)
      ground = this.height(point[0], point[2])
    }
    return point
  }

  get stats() {
    const { renderer } = this
    return {
      gpuMilliseconds: renderer.timer.milliseconds,
      samples: Math.min(Math.floor(this.#samples), STILL_FRAMES),
      cards: renderer.visibleCount,
      waterInView: renderer.waterInView,
      cardBytes: Object.values(this.species).reduce((total, { card }) => total + card.bytes, 0),
    }
  }
}
