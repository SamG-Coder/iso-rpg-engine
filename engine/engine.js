// The public face of the engine: set a world, add species, show the chunks around the camera, then
// move the sun, lantern and camera.
import { Actor } from './actors.js'
import { IsoCamera } from './camera.js'
import { requestGPU } from './gpu.js'
import { ImpostorBaker } from './impostor.js'
import { Renderer } from './renderer.js'
import { skyFor } from './sky.js'
import { World } from './world.js'

const STILL_FRAMES = 256 // samples after which a pixel rests. Keep in step with view.wgsl
const MOVING_FRAMES = 12 // history kept while the light changes
const CACHE_SLICES = 8

const CUT_FRAMES = 14 // frames a see-through circle counts as moving after it stopped
const CHEST = 0.9 // metres above the feet
const PICK_RANGE = 40 // metres above and below the camera's target in which to look for the ground
const PICK_STEP = 0.25
const NO_CUT = { position: [0, 0, 0], radius: 1, strength: 0 }

const DARK = { position: [0, -100, 0], radius: 0.1, colour: [0, 0, 0] }

export class Engine {
  camera = new IsoCamera()
  sun = { elevation: 0.75, azimuth: 2.4 }
  lantern = null // { position, radius, colour }
  cut = null // { position, radius, strength }: a circle in which plants in front of it open up
  debugView = 0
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

  // `ground` lists the soils, `water` is { level, absorption, tint, reflectivity, ripple }.
  // The world starts out empty. Chunks come in through `world.show`, see world.js and chunk.js.
  setWorld(options) {
    this.world = new World(this.device, options)
    this.renderer = new Renderer(this.device, this.canvas, this.world)
  }

  // `model` holds mesh parts, the frame of its card and an optional voxel brick. Without a brick,
  // rays pass through. `pause` is awaited between pieces of work. Returns the record that chunk.js
  // needs for planting, or null if there is no room for another brick.
  async addSpecies(name, { parts, frame, brick }, { followsGround = false, pause } = {}) {
    const place = brick && this.world.bricks.add(brick)
    if (brick && !place) return null
    const card = await this.baker.bake(parts, frame, pause)
    return this.world.addSpecies(name, { card, brick, place, followsGround })
  }

  // No chunk in the window may hold the species any more.
  removeSpecies(name) {
    this.world.removeSpecies(name)
  }

  // Puts a skinned model into the world. `parts` lists { mesh, tint, hair }. See Actor for the rest.
  addActor(skeleton, parts) {
    const { actors } = this.renderer
    const actor = new Actor(skeleton)
    actor.parts = parts.map(({ mesh, ...look }) => actors.createPart(mesh, look))
    actors.actors.push(actor)
    return actor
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

    renderer.render(view, {
      time,
      finished,
      sky: skyFor(this.sun),
      lantern: this.lantern ?? DARK,
      cut: { ...this.#cutOnScreen(), moved: this.#sinceCut < CUT_FRAMES },
      debugView: this.debugView,
      // A plain average would hold on to light from before a change. This weighs fresh samples
      // twice as much, so old light fades with the square of time.
      historyLimit: Math.min(STILL_FRAMES, Math.max(MOVING_FRAMES, this.#sinceLight / 2)),
      cacheRefreshes: Math.floor(this.#sinceLight / CACHE_SLICES),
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

  // World position of the ground under a canvas point given in CSS pixels. Walks down the view ray
  // from above the highest tree until it is below the ground, then closes in.
  pick(x, y) {
    const { canvas, camera, world } = this
    const { right, up, toEye, focus, pixelsPerMetre } = camera.project(canvas.clientHeight)
    const across = (x - canvas.clientWidth / 2) / pixelsPerMetre
    const rise = (canvas.clientHeight / 2 - y) / pixelsPerMetre
    const start = focus.map((value, i) => value + right[i] * across + up[i] * rise)
    const at = (height) => start.map((value, axis) => value + (toEye[axis] * (height - start[1])) / toEye[1])
    const isAbove = (height) => {
      const [px, , pz] = at(height)
      return !world.covers(px, pz) || height > world.height(px, pz)
    }
    let height = this.camera.target[1] + PICK_RANGE
    const lowest = this.camera.target[1] - PICK_RANGE
    while (height > lowest && isAbove(height)) height -= PICK_STEP
    for (let step = PICK_STEP / 2; step > 0.005; step /= 2) height += isAbove(height + step) ? 0 : step
    return at(height)
  }

  get stats() {
    const { renderer } = this
    return {
      gpuMilliseconds: renderer.timer.milliseconds,
      samples: Math.min(Math.floor(this.#samples), STILL_FRAMES),
      cards: renderer.visibleCount,
      waterInView: renderer.waterInView,
      species: this.world.species.filter(Boolean).length,
      cardBytes: this.world.species.reduce((total, species) => total + (species?.card.bytes ?? 0), 0),
    }
  }
}
