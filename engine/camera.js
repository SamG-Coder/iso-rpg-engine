// A fixed-pitch orthographic camera. The path tracer only ever sees it on whole pixels, which lets it
// keep its samples while scrolling. What is left of a pixel moves the finished image, see final.wgsl.

const DEPTH_STEP = 64 // metres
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
  target = [0, 0, 0] // what the camera looks at, in metres
  heading = 1
  viewHeight = 34 // metres of screen-plane shown top to bottom
  #pixels = 1080 // of the screen, from top to bottom

  get basis() {
    return viewBasis(this.heading)
  }

  turn(steps) {
    this.heading = (this.heading + steps + HEADINGS) % HEADINGS
  }

  // Turns a direction on screen, right and up, into one on the ground, x and z.
  toGround([right, up]) {
    const { basis } = this
    const run = Math.cos(ELEVATION)
    return [0, 2].map((axis) => basis.right[axis] * right - (basis.toEye[axis] / run) * up)
  }

  // The nearest place to look at from which the image needs no shift and is as sharp as it can be.
  snap(target) {
    const { right, up } = this.basis
    const pixelsPerMetre = this.#pixels / this.viewHeight
    const gaps = [right, up].map((axis) => {
      const place = dot(target, axis) * pixelsPerMetre
      return (Math.round(place) - place) / pixelsPerMetre
    })
    return target.map((value, i) => value + right[i] * gaps[0] + up[i] * gaps[1])
  }

  // `origin` is the screen centre in whole world-pixels and `shift` what is missing to the exact one.
  project(screenHeight) {
    this.#pixels = screenHeight
    const basis = this.basis
    const pixelsPerMetre = screenHeight / this.viewHeight
    const exact = [basis.right, basis.up].map((axis) => dot(this.target, axis) * pixelsPerMetre)
    const origin = exact.map(Math.round)
    const shift = exact.map((place, i) => place - origin[i])
    // The depth of the focus moves in steps, because finished pixels remember heights relative to it.
    const depth = Math.round(dot(this.target, basis.toEye) / DEPTH_STEP) * DEPTH_STEP
    const focus = [0, 1, 2].map(
      (i) => (basis.right[i] * origin[0] + basis.up[i] * origin[1]) / pixelsPerMetre + basis.toEye[i] * depth,
    )
    return { ...basis, pixelsPerMetre, origin, shift, focus, target: [...this.target] }
  }
}
