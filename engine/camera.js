// A fixed-pitch orthographic camera that only ever sits on whole pixels.
// Whole-pixel panning is what lets the path tracer keep its samples while scrolling.

export const HEADINGS = 8 // camera and trees turn in steps of 45 degrees
export const ELEVATION = Math.atan(Math.SQRT1_2) // true isometric, 35.26 degrees

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function viewBasis(heading) {
  const turn = (heading / HEADINGS) * 2 * Math.PI
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
  const [rise, run] = [Math.sin(ELEVATION), Math.cos(ELEVATION)]
  return {
    right: [cos, 0, -sin],
    up: [-sin * rise, run, -cos * rise],
    toEye: [sin * run, rise, cos * run],
  }
}

export class IsoCamera {
  target = [0, 0] // ground position, x and z in metres
  heading = 1
  viewHeight = 34 // metres of screen-plane shown top to bottom
  reach = Infinity // how far the target may leave the world centre

  get basis() {
    return viewBasis(this.heading)
  }

  turn(steps) {
    this.heading = (this.heading + steps + HEADINGS) % HEADINGS
  }

  // Moves by a screen-space distance in metres.
  pan(right, up) {
    const { basis } = this
    const depth = up / Math.sin(ELEVATION)
    const run = Math.cos(ELEVATION)
    this.target[0] += basis.right[0] * right - (basis.toEye[0] / run) * depth
    this.target[1] += basis.right[2] * right - (basis.toEye[2] / run) * depth
    const distance = Math.hypot(...this.target)
    if (distance > this.reach) this.target = this.target.map((value) => (value * this.reach) / distance)
  }

  // Turns a direction on screen, right and up, into one on the ground, x and z.
  toGround([right, up]) {
    const { basis } = this
    const run = Math.cos(ELEVATION)
    return [0, 2].map((axis) => basis.right[axis] * right - (basis.toEye[axis] / run) * up)
  }

  // Snaps to the pixel grid: `origin` is the screen centre in whole world-pixels.
  project(screenHeight) {
    const basis = this.basis
    const pixelsPerMetre = screenHeight / this.viewHeight
    const ground = [this.target[0], 0, this.target[1]]
    const origin = [basis.right, basis.up].map((axis) => Math.round(dot(ground, axis) * pixelsPerMetre))
    const focus = [0, 1, 2].map(
      (i) => (basis.right[i] * origin[0] + basis.up[i] * origin[1]) / pixelsPerMetre,
    )
    return { ...basis, pixelsPerMetre, origin, focus }
  }
}
