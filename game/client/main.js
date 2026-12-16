import { Engine } from '../../engine/engine.js'
import { DEFAULT_LOOK, loadCharacter } from '../characters/character.js'
import { Walker } from '../characters/walker.js'
import { Wardrobe } from '../characters/wardrobe.js'
import { START } from '../scene/map.js'
import { Realm } from '../scene/realm.js'
import { createCloseUp } from './closeup.js'
import { ease, settle } from './ease.js'
import { Input } from './input/input.js'
import { CreationScreen, savedHero } from './screens/creation.js'

const ZOOM = { min: 11, max: 40, start: 20, rate: 12 } // metres of view height, and how fast it follows
const DRAW_BACK = 1.4 // the same when the game begins and the camera leaves the close view
const FOLLOW = 5 // how fast the camera follows, per second
const CUT = { radius: 2.7, rate: 7 } // the see-through circle in metres, and how fast it opens
const HOUR = 9
const DAY = { start: 5, end: 20.5, steepest: 1.02 } // hours, and noon height in radians
const PLACE = new URLSearchParams(location.search).get('at')?.split(',').map(Number) // ?at=x,z starts there at once

function sunAt(hour) {
  const progress = (hour - DAY.start) / (DAY.end - DAY.start)
  return {
    elevation: Math.max(0.02, Math.sin(progress * Math.PI) * DAY.steepest),
    azimuth: 0.4 + progress * Math.PI * 1.1,
  }
}

// The game itself: the hero walks, the world follows, and the camera keeps both in view. Returns what
// has to be done every frame.
function createGame(engine, realm, hero, walker, input) {
  const { camera } = engine
  const { land } = realm
  let zoom = ZOOM.start
  let rate = DRAW_BACK

  input.addEventListener('walk', ({ detail: { x, y } }) => {
    const [wx, , wz] = engine.pick(x, y)
    walker.path = land.findPath([hero.position[0], hero.position[2]], [wx, wz])
  })
  input.addEventListener('zoom', ({ detail }) => {
    zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * detail))
    rate = ZOOM.rate
  })
  input.addEventListener('turn', ({ detail }) => camera.turn(detail))

  return (seconds) => {
    walker.steer = input.steer && camera.toGround(input.steer)
    walker.update(seconds)
    realm.follow([hero.position[0], hero.position[2]])

    camera.target = camera.target.map((value, i) => ease(value, hero.position[i], FOLLOW, seconds))
    camera.viewHeight = settle(camera.viewHeight, zoom, rate, seconds, 0.02)
    const open = engine.isHidden(hero.position) ? 1 : 0
    engine.cut = {
      position: [...hero.position],
      radius: CUT.radius,
      strength: settle(engine.cut?.strength ?? 0, open, CUT.rate, seconds, 0.01),
    }
    engine.softness = settle(engine.softness, 0, DRAW_BACK * 2, seconds, 1e-5)
    engine.render()
  }
}

async function start(screen) {
  const canvas = document.getElementById('view')
  const engine = await Engine.create(canvas)
  engine.sun = sunAt(HOUR)
  const realm = new Realm(engine)
  const place = PLACE ?? START
  const look = screen?.look ?? { ...DEFAULT_LOOK, ...savedHero().look }
  const [person] = await Promise.all([loadCharacter(look), realm.prepare(place)])
  const hero = engine.addActor(person.skeleton, person.parts)
  hero.sizes = person.sizes
  const walker = new Walker(hero, person.motions, realm.land, person.walkClip)
  const wardrobe = new Wardrobe(engine, walker, look)
  const input = new Input(canvas)
  let view = null // what is done every frame, once there is something to see

  const stand = () => {
    const [x, z] = realm.land.nearestFree(...place) ?? place
    hero.position = [x, realm.land.height(x, z), z]
  }

  const openScreen = () => {
    stand()
    screen.onChange = (changes) => wardrobe.wear(changes).catch((error) => console.error(error))
    if (screen.look !== look) screen.onChange({ ...screen.look })
    screen.listen(input)
    view = createCloseUp(engine, hero, walker, screen)
    screen.open()
  }

  const advance = (seconds) => {
    input.update(seconds)
    view?.(seconds)
  }
  let last = performance.now()
  requestAnimationFrame(function frame(now) {
    advance(Math.min(0.1, (now - last) / 1000))
    last = now
    requestAnimationFrame(frame)
  })

  await realm.enter(place, (share) => screen?.report(share), screen && openScreen)
  if (screen) document.title = `${(await screen.finished).name} · Isometric RPG`
  else {
    stand()
    Object.assign(engine.camera, { target: [...hero.position], viewHeight: ZOOM.start })
  }
  view = createGame(engine, realm, hero, walker, input)
  Object.assign(window, { engine, hero, walker, land: realm.land, realm, advance, wardrobe }) // for the console
}

const screen = PLACE ? null : new CreationScreen()
start(screen).catch((error) => {
  console.error(error)
  screen?.fail(error.message)
})
