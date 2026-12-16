import { Engine } from '../../engine/engine.js'
import { DEFAULT_LOOK, loadCharacter } from '../characters/character.js'
import { Walker } from '../characters/walker.js'
import { Wardrobe } from '../characters/wardrobe.js'
import { START } from '../scene/map.js'
import { Realm } from '../scene/realm.js'
import { Input } from './input/input.js'
import { CreationScreen, savedHero } from './screens/creation.js'

const ZOOM = { min: 11, max: 40, start: 20 } // metres of view height
const FOLLOW = 5 // how fast the camera follows, per second
const CUT = { radius: 2.7, rate: 7 } // the see-through circle in metres, and how fast it opens
const HOUR = 10

const DAY = { start: 5, end: 20.5, steepest: 1.02 } // hours, and noon height in radians
const WARM_UP = 8 // seconds that the world draws itself behind the first screen, so that its light has settled
const FADE = 800 // milliseconds in which the first screen gives way to the world
const PLACE = new URLSearchParams(location.search).get('at')?.split(',').map(Number) // ?at=x,z starts there at once
const ease = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

function sunAt(hour) {
  const progress = (hour - DAY.start) / (DAY.end - DAY.start)
  return {
    elevation: Math.max(0.02, Math.sin(progress * Math.PI) * DAY.steepest),
    azimuth: 0.4 + progress * Math.PI * 1.1,
  }
}

// The game itself: the hero walks, the world follows, and the camera keeps both in view.
function createGame(engine, realm, hero, walker, input) {
  const { camera } = engine
  const { land } = realm
  let zoom = ZOOM.start
  camera.viewHeight = zoom
  camera.target = [...hero.position]

  input.addEventListener('walk', ({ detail: { x, y } }) => {
    const [wx, , wz] = engine.pick(x, y)
    walker.path = land.findPath([hero.position[0], hero.position[2]], [wx, wz])
  })
  input.addEventListener('zoom', ({ detail }) => (zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * detail))))
  input.addEventListener('turn', ({ detail }) => camera.turn(detail))

  return (seconds) => {
    walker.steer = input.steer && camera.toGround(input.steer)
    walker.update(seconds)
    realm.follow([hero.position[0], hero.position[2]])

    camera.target = camera.target.map((value, i) => ease(value, hero.position[i], FOLLOW, seconds))
    camera.viewHeight = Math.abs(zoom - camera.viewHeight) < 0.02 ? zoom : ease(camera.viewHeight, zoom, 12, seconds)
    const open = engine.isHidden(hero.position) ? 1 : 0
    const strength = ease(engine.cut?.strength ?? 0, open, CUT.rate, seconds)
    engine.cut = {
      position: [...hero.position],
      radius: CUT.radius,
      strength: Math.abs(strength - open) < 0.01 ? open : strength,
    }
    engine.render()
  }
}

// Calls `step` with the seconds since the last frame, for as long as the page is open.
function everyFrame(step) {
  let last = performance.now()
  requestAnimationFrame(function frame(now) {
    step(Math.min(0.1, (now - last) / 1000), now / 1000)
    last = now
    requestAnimationFrame(frame)
  })
}

async function start(screen) {
  const canvas = document.getElementById('view')
  const engine = await Engine.create(canvas)
  engine.sun = sunAt(HOUR)
  const realm = new Realm(engine)
  const look = screen?.look ?? { ...DEFAULT_LOOK, ...savedHero().look }
  const [person] = await Promise.all([loadCharacter(look), realm.prepare()])
  const hero = engine.addActor(person.skeleton, person.parts)
  hero.sizes = person.sizes
  const walker = new Walker(hero, person.motions, realm.land, person.walkClip)
  const wardrobe = new Wardrobe(engine, walker, look)
  const input = new Input(canvas)
  let game = null // once the land is there
  let playing = !screen

  if (screen) {
    screen.onChange = (changes) => wardrobe.wear(changes).catch((error) => console.error(error))
    if (screen.look !== look) screen.onChange({ ...screen.look })
    screen.show(await engine.createPortrait(screen.canvas, hero))
    for (const name of ['focus', 'change', 'confirm'])
      input.addEventListener(name, ({ detail }) => playing || screen[name === 'focus' ? 'move' : name](detail))
  }
  let warm = 0
  const advance = (seconds, time) => {
    input.update(seconds)
    if (!playing) {
      input.steer = null
      screen.update(seconds, time)
    }
    if (!game) return
    if (playing || warm < WARM_UP) game(seconds)
    warm += seconds
  }
  everyFrame(advance)

  const [x, z] = PLACE ?? START
  await realm.enter([x, z], (share, label) => screen?.report(share, label))
  const [sx, sz] = realm.land.nearestFree(x, z) ?? [x, z]
  hero.position = [sx, realm.land.height(sx, sz), sz]
  game = createGame(engine, realm, hero, walker, input)
  Object.assign(window, { engine, hero, walker, land: realm.land, realm, advance, wardrobe }) // for the console

  if (!screen) return
  const { name } = await screen.finished
  document.title = `${name} · Isometric RPG`
  playing = true
  setTimeout(() => screen.remove(), FADE)
}

const screen = PLACE ? null : new CreationScreen()
start(screen).catch((error) => {
  console.error(error)
  screen?.fail(error.message)
})
