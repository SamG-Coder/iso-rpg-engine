// The view while a hero is created. It is the world and the camera of the game, only nearer: the hero
// stands in the garden where the game begins and can be turned around.
import { settle } from './ease.js'

const WHOLE = { metres: 4.3, height: 0.95 } // shown from top to bottom, and what is in the middle
const FACE = { metres: 2.5, height: 1.22 }
const FINEST = 420 // pixels per metre, as close as a character can be drawn
const RATE = 4 // how fast the camera follows, per second
const TURN = 9
const SOFTNESS = 0.0032 // of the world around the hero, as a share of the image height

// `screen` says which part of the canvas is free and what the player wants to see. Returns what has to
// be done every frame.
export function createCloseUp(engine, hero, walker, screen) {
  const { camera, canvas } = engine
  let metres = WHOLE.metres
  let height = WHOLE.height
  const facing = (camera.heading * Math.PI) / 4 // toward the camera

  const aim = () => {
    const free = screen.freeArea
    const [wide, high] = [canvas.clientWidth, canvas.clientHeight]
    camera.viewHeight = Math.max((metres * high) / free.height, (high * devicePixelRatio) / FINEST)
    const perPixel = camera.viewHeight / high
    const aside = (free.x + free.width / 2 - wide / 2) * perPixel
    const below = (free.y + free.height / 2 - high / 2) * perPixel
    const { right, up } = camera.basis
    const [x, y, z] = hero.position
    camera.target = [x, y + height, z].map((value, i) => value - right[i] * aside + up[i] * below)
  }

  hero.heading = facing + screen.heading
  return (seconds) => {
    const wanted = screen.showsFace ? FACE : WHOLE
    metres = settle(metres, wanted.metres * screen.zoom, RATE, seconds)
    height = settle(height, wanted.height, RATE, seconds)
    hero.heading = settle(hero.heading, facing + screen.heading, TURN, seconds)
    walker.steer = null
    walker.update(seconds)
    engine.softness = SOFTNESS
    aim()
    engine.render()
  }
}
