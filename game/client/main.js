import { Engine } from '../../engine/engine.js'
import { DEFAULT_LOOK, loadCharacter } from '../characters/character.js'
import { Walker } from '../characters/walker.js'
import { START } from '../scene/map.js'
import { Realm } from '../scene/realm.js'
import { Input } from './input/input.js'

const ZOOM = { min: 11, max: 40, start: 20 } // metres of view height
const FOLLOW = 5 // how fast the camera follows, per second
const CUT = { radius: 2.7, rate: 7 } // the see-through circle in metres, and how fast it opens
const HOUR = 10

const DAY = { start: 5, end: 20.5, steepest: 1.02 } // hours, and noon height in radians
const $ = (id) => document.getElementById(id)
const ease = (from, to, rate, seconds) => from + (to - from) * (1 - Math.exp(-rate * seconds))

function sunAt(hour) {
  const progress = (hour - DAY.start) / (DAY.end - DAY.start)
  return {
    elevation: Math.max(0.02, Math.sin(progress * Math.PI) * DAY.steepest),
    azimuth: 0.4 + progress * Math.PI * 1.1,
  }
}

async function start() {
  const canvas = $('view')
  const engine = await Engine.create(canvas)
  const realm = new Realm(engine)
  const { land } = realm
  const place = new URLSearchParams(location.search).get('at')?.split(',').map(Number) // ?at=x,z to start elsewhere
  const [x, z] = place ?? START
  const [person] = await Promise.all([
    loadCharacter(),
    realm.enter([x, z], (share, label) => {
      $('bar').value = share
      $('loading-label').textContent = `Growing the land: ${label}`
    }),
  ])
  const hero = engine.addActor(person.skeleton, person.parts)
  const [sx, sz] = land.nearestFree(x, z) ?? [x, z]
  hero.position = [sx, land.height(sx, sz), sz]
  const walker = new Walker(hero, person.motions, land, person.walkClip)
  let look = DEFAULT_LOOK
  let pending = Promise.resolve()
  // Apply partial changes in order, even when several new pieces need to load.
  function setLook(changes) {
    const update = pending.then(async () => {
      const next = { ...look, ...changes }
      if (Object.hasOwn(changes, 'era') && !Object.hasOwn(changes, 'clothes')) delete next.clothes
      const { parts, walkClip } = await loadCharacter(next)
      engine.setActorParts(hero, parts)
      walker.setWalkClip(walkClip)
      look = next
    })
    pending = update.catch(() => {})
    return update
  }
  const { camera } = engine
  engine.sun = sunAt(HOUR)
  camera.target = [...hero.position]
  camera.viewHeight = ZOOM.start
  let zoom = ZOOM.start

  const input = new Input(canvas)
  input.addEventListener('walk', ({ detail: { x, y } }) => {
    const [wx, , wz] = engine.pick(x, y)
    walker.path = land.findPath([hero.position[0], hero.position[2]], [wx, wz])
  })
  input.addEventListener('zoom', ({ detail }) => (zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * detail))))
  input.addEventListener('turn', ({ detail }) => camera.turn(detail))
  $('loading').hidden = true
  function advance(seconds) {
    input.update(seconds)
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
  Object.assign(window, { engine, hero, walker, land, realm, advance, setLook }) // for the console

  let last = performance.now()
  requestAnimationFrame(function frame(now) {
    advance(Math.min(0.1, (now - last) / 1000))
    last = now
    requestAnimationFrame(frame)
  })
}

start().catch((error) => {
  console.error(error)
  $('loading-label').textContent = error.message
  $('bar').hidden = true
})
