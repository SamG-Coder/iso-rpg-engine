// The public face of the engine: set a world, add species, show the chunks around the camera, then
// move the sun, lantern and camera.
import { Actor } from './actors.js'
import { IsoCamera } from './camera.js'
import { requestGPU } from './gpu.js'
import { ImpostorBaker, TEXELS_PER_METRE } from './impostor.js'
import { Pace } from './pace.js'
import { Renderer } from './renderer.js'
import { CACHE_SLICES } from './sizes.js'
import { skyFor } from './sky.js'
import { World } from './world.js'

const STILL_FRAMES = 256 // samples after which a pixel rests. Keep in step with view.wgsl
const MOVING_FRAMES = 12 // history kept while the light changes
const DAYLIGHT_FRAMES = 96 // keep settled pixels above the denoising threshold in present.wgsl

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
  torch = null // moving attachment, sampled after posing the actor
  fires = [] // { x, y, z, strength } at ground level
  cut = null // { position, radius, strength }: a circle in which plants in front of it open up
  marker = null // { position: [x, z], radius, strength }: a ring on the ground, in metres
  softness = 0 // how far everything but the characters is blurred, as a share of the image height
  debugView = 0
  #sun = ''
  #lamp = ''
  #picture = ''
  #cutPlace = ''
  #sinceLight = 0
  #sinceCut = 0
  #sincePicture = 0
  #frame = ''

  static async create(canvas) {
    return new Engine(await requestGPU(), canvas)
  }

  constructor(device, canvas) {
    this.device = device
    this.canvas = canvas
    this.pace = new Pace()
    this.baker = new ImpostorBaker(device, this.pace)
  }

  // `ground` lists the soils, `water` is { level, absorption, tint, reflectivity, ripple }.
  // The world starts out empty. Chunks come in through `world.show`, see world.js and chunk.js.
  async setWorld(options) {
    this.world = new World(this.device, options)
    this.renderer = await Renderer.create(this.device, this.canvas, this.world)
  }

  // `model` holds mesh parts, the frame of its card and an optional voxel brick. Without a brick,
  // rays pass through. `closeDensity`, in texels per metre, adds a finer card for when the camera is
  // near. Returns the record that chunk.js needs for planting.
  async addSpecies(name, { parts, frame, brick }, { followsGround = false, closeDensity } = {}) {
    const densities = closeDensity ? [TEXELS_PER_METRE, closeDensity] : [TEXELS_PER_METRE]
    const [card, closeCard] = await this.baker.bake(parts, frame, densities)
    const moving = parts.map((part) => part.moving).filter(Boolean)
    return this.world.addSpecies(name, { card, closeCard, brick, followsGround, moving })
  }

  // Each part pairs a mesh with its tint, material and optional hair or drape settings.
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

  // Returns false once lighting is finished. Water, foliage and characters
  // keep moving in the presentation pass.
  render(time = performance.now() / 1000) {
    const { canvas, camera, renderer } = this
    const scale = window.devicePixelRatio
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((length) =>
      Math.max(2, 2 * Math.round((length * scale) / 2)),
    )
    renderer.resize(width, height)
    const view = { ...camera.project(height), heading: camera.heading }
    this.#trackChanges(view, width)
    const shadowsChanged = this.world.changes.some((change) => change.shadows)
    if (shadowsChanged) this.#sinceLight = 0
    const finished = this.#samples > STILL_FRAMES
    const frame = JSON.stringify([view.shift, this.marker, this.softness])
    if (finished && !renderer.waterInView && !renderer.leavesInView && !renderer.actors.actors.length &&
        !this.fires.some((fire) => fire.strength) && frame === this.#frame) return false
    this.#frame = frame

    renderer.render(view, {
      time,
      finished,
      sky: skyFor(this.sun),
      lantern: this.lantern ?? DARK,
      torch: this.torch,
      fires: this.fires,
      cut: { ...this.#cutOnScreen(), moved: this.#sinceCut < CUT_FRAMES },
      debugView: this.debugView,
      softness: this.softness * height,
      marker: this.marker,
      // A plain average would hold on to light from before a change. This weighs fresh samples
      // twice as much, so old light fades with the square of time.
      historyLimit: shadowsChanged ? 0 : Math.min(STILL_FRAMES, Math.max(MOVING_FRAMES, this.#sinceLight / 2)),
      cacheRefreshes: Math.floor(this.#sinceLight / CACHE_SLICES),
    })
    return !finished
  }

  #cutOnScreen() {
    const {
      position: [x, y, z],
      radius,
      strength,
    } = this.cut ?? NO_CUT
    return { position: [x, y + CHEST, z], radius, strength }
  }

  // Whether a tree or another tall plant stands between the camera and someone at this place.
  isHidden([x, y, z]) {
    return this.world.isCovered([x, y + CHEST, z], this.camera.basis)
  }

  // Samples in the oldest pixels on screen. They cannot be finished before the light has settled.
  get #samples() {
    return Math.min(this.#sincePicture, this.#sinceLight / 2) + 1
  }

  #trackChanges(view, width) {
    const sun = JSON.stringify([this.sun.elevation, this.sun.azimuth])
    const lamp = JSON.stringify(this.lantern)
    const cut = JSON.stringify(this.cut?.strength ? this.cut : null)
    const picture = JSON.stringify([
      { ...view, shift: null, target: null },
      width,
      this.debugView,
      sun,
      lamp,
      cut,
      this.world.version,
      this.world.motion,
    ])
    this.#sinceCut = cut === this.#cutPlace ? this.#sinceCut + 1 : 0
    this.#cutPlace = cut
    // Gradual solar motion needs new rays, but restarting the wide spatial
    // filter at each clock tick makes the entire landscape pulse out of focus.
    if (lamp !== this.#lamp) this.#sinceLight = 0
    else if (sun === this.#sun) this.#sinceLight++
    else this.#sinceLight = this.sun.gradual ? Math.min(this.#sinceLight + 1, 2 * DAYLIGHT_FRAMES) : 0
    this.#sincePicture = picture === this.#picture ? this.#sincePicture + 1 : 0
    this.#sun = sun
    this.#lamp = lamp
    this.#picture = picture
  }

  // World position of the ground under a canvas point given in CSS pixels. Walks down the view ray
  // from above the highest tree until it is below the ground, then closes in.
  pick(x, y) {
    const { canvas, camera, world } = this
    const { right, up, toEye } = camera.basis
    const pixelsPerMetre = canvas.clientHeight / camera.viewHeight
    const across = (x - canvas.clientWidth / 2) / pixelsPerMetre
    const rise = (canvas.clientHeight / 2 - y) / pixelsPerMetre
    const start = camera.target.map((value, i) => value + right[i] * across + up[i] * rise)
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
      cards: renderer.culling.total,
      waterInView: renderer.waterInView,
      species: this.world.species.length,
      cardBytes: this.world.species.reduce(
        (total, { card, closeCard }) => total + card.bytes + (closeCard?.bytes ?? 0),
        0,
      ),
      brickBytes: this.world.bricks.bytes,
    }
  }
}
