// The public face of the engine: add species, set a world, then move the sun, lantern and camera.
import { Actor } from './actors.js'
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

const CUT_FRAMES = 14 // frames a see-through circle counts as moving after it stopped
const CHEST = 0.9 // metres above the feet
const NO_CUT = { position: [0, 0, 0], radius: 1, strength: 0 }

const DARK = { position: [0, -100, 0], radius: 0.1, colour: [0, 0, 0] }

export class Engine {
  camera = new IsoCamera()
  sun = { elevation: 0.75, azimuth: 2.4 }
  lantern = null // { position, radius, colour }
  cut = null // { position, radius, strength }: a circle in which plants in front of it open up
  debugView = 0
  species = {}
  #lighting = ''
  #picture = ''
  #cutPlace = ''
  #sinceLight = 0
  #sinceCut = 0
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

  // Puts a skinned model into the world. `parts` lists { mesh, tint, hair }. See Actor for the rest.
  addActor(skeleton, parts) {
    const actor = new Actor(skeleton)
    this.setActorParts(actor, parts)
    this.renderer.actors.actors.push(actor)
    return actor
  }

  // Keep the current appearance until the replacement is ready to draw.
  setActorParts(actor, parts) {
    const next = []
    try {
      for (const { mesh, ...look } of parts) next.push(this.renderer.actors.createPart(mesh, look))
    } catch (error) {
      for (const part of next) part.destroy()
      throw error
    }
    for (const part of actor.parts) part.destroy()
    actor.parts = next
  }

  // Draws one frame. Returns false once the image is finished. From then on only water and
  // characters move, which costs next to nothing. Without either, nothing is drawn at all.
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
    if (finished && !renderer.waterInView && !renderer.actors.actors.length) return false

    const refreshes = Math.floor(this.#sinceLight / CACHE_SLICES)
    renderer.render(view, {
      time,
      finished,
      cacheResting: refreshes > CACHE_REFRESHES,
      sky: skyFor(this.sun),
      lantern: this.lantern ?? DARK,
      cut: { ...this.#cutOnScreen(), moved: this.#sinceCut < CUT_FRAMES },
      debugView: this.debugView,
      // A plain average would hold on to light from before a change. These weigh fresh samples two
      // and three times as much, so old light fades with the square and the cube of time.
      historyLimit: Math.min(STILL_FRAMES, Math.max(MOVING_FRAMES, this.#sinceLight / 2)),
      cacheBlend: Math.min(0.5, 3 / (refreshes + 3)),
    })
    return !finished
  }

  #cutOnScreen() {
    const { position: [x, y, z], radius, strength } = this.cut ?? NO_CUT
    return { position: [x, y + CHEST, z], feet: y, radius, strength }
  }

  // Whether a tree or another tall plant stands between the camera and someone at this place.
  isHidden([x, y, z]) {
    return this.renderer.isCovered(this.camera, [x, y + CHEST, z])
  }

  // Samples in the oldest pixels on screen. They cannot be finished before the light has settled.
  get #samples() {
    return Math.min(this.#sincePicture, this.#sinceLight / 2) + 1
  }

  #trackChanges(view, width) {
    const lighting = JSON.stringify([this.sun, this.lantern])
    const cut = JSON.stringify(this.cut?.strength ? this.cut : null)
    const picture = JSON.stringify([view, width, this.debugView, lighting, cut])
    this.#sinceCut = cut === this.#cutPlace ? this.#sinceCut + 1 : 0
    this.#cutPlace = cut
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
