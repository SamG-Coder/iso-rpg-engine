import { Engine } from '../../engine/engine.js'
import { loadModel } from '../../engine/model.js'
import { DEFAULT_LOOK, loadCharacter } from '../characters/character.js'
import { Hands, PROPS } from '../characters/hands.js'
import { Harvest } from '../characters/harvest.js'
import { Npc, patrolNear } from '../characters/npc.js'
import { Sparring } from '../characters/sparring.js'
import props from '../assets/props/props.glb?url'
import woodland from '../assets/props/woodland.glb?url'
import { Walker } from '../characters/walker.js'
import { Wardrobe } from '../characters/wardrobe.js'
import { START } from '../scene/map.js'
import { Realm } from '../scene/realm.js'
import { createCloseUp } from './closeup.js'
import { Glide, settle } from './ease.js'
import { Guide } from './guide.js'
import { Input } from './input/input.js'
import { CreationScreen, savedHero } from './screens/creation.js'
import { Backpack } from './screens/backpack.js'
import { Hud } from './screens/hud.js'
import { Names } from './screens/names.js'
import { Scoreboard } from './screens/scoreboard.js'
import { loadTraining } from './training.js'

const ZOOM = { min: 11, max: 40, start: 20, rate: 16 } // metres of view height, and how fast it follows
const DRAW_BACK = 2.6 // the same when the game begins and the camera leaves the close view
const FOLLOW = 10 // how fast the camera follows, per second
const CUT = { radius: 2.7, rate: 7 } // the see-through circle in metres, and how fast it opens
const HOUR = 17 // the sun stands beyond the land then, seen from the usual side, and glitters on water
const DAY = { start: 5, end: 20.5, steepest: 1.02 } // hours, and noon height in radians
const PLACE = new URLSearchParams(location.search).get('at')?.split(',').map(Number) // ?at=x,z starts there at once

function sunAt(hour) {
  const progress = (hour - DAY.start) / (DAY.end - DAY.start)
  return {
    elevation: Math.max(0.02, Math.sin(progress * Math.PI) * DAY.steepest),
    azimuth: 6.72 - progress * Math.PI * 1.1,
  }
}

// The game itself: the hero walks, the world follows, and the camera keeps both in view. Returns what
// has to be done every frame.
function createGame(engine, realm, hero, walker, input, npcs) {
  const { camera } = engine
  let zoom = ZOOM.start
  let rate = DRAW_BACK
  const scale = new Glide(Math.log(camera.viewHeight)) // zooming multiplies, so it glides in logarithms
  const look = camera.target.map((value) => new Glide(value))

  const guide = new Guide(engine, realm.land, walker)
  const sparring = new Sparring(walker, Math.random, loadTraining(hero.name))
  const scoreboard = new Scoreboard(sparring)
  const harvest = new Harvest(walker, realm)
  const hud = new Hud(walker, sparring, harvest)
  const backpack = new Backpack(hero.rig)
  hud.bar.append(backpack.toggle)
  backpack.listen(input, sparring)
  const names = new Names(npcs, (npc, detail) => {
    const [x, , z] = npc.actor.position
    hud.choose(detail, () => guide.travel([x, z]), null, npc)
  })

  const choose = (detail, tap = false) => {
    // Keep the ground target even if the camera follows the hero while choosing.
    const [x, y, z] = engine.pick(detail.x, detail.y)
    const item = hero.rig.itemAt(x, z, y, camera.basis.toEye)
    const npc = names.at(detail)
    const source = !item && !npc && harvest.at([x, y, z], camera.basis.toEye)
    if (tap && !npc && !item && !source) guide.travel([x, z])
    else hud.choose(detail, () => guide.travel([x, z]), item, npc, source)
  }
  input.addEventListener('walk', ({ detail }) => {
    if (input.device === 'touch') choose({ ...detail, left: detail.x, top: detail.y }, true)
    else guide.go(detail)
  })
  input.addEventListener('actions', ({ detail }) => choose(detail))
  input.addEventListener('back', () => {
    hud.dismiss()
    backpack.panel.hidePopover()
  })
  input.addEventListener('page', ({ detail }) => {
    hud.dismiss()
    if (detail === 'inventory' || detail === 'character') backpack.togglePage(detail === 'character')
    else backpack.panel.hidePopover()
  })
  input.addEventListener('pace', () => hud.toggle())
  input.addEventListener('zoom', ({ detail }) => {
    zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * detail))
    rate = ZOOM.rate
  })
  input.addEventListener('turn', ({ detail }) => camera.turn(detail))

  return (seconds) => {
    const browsing = input.device === 'controller' && backpack.open
    walker.steer = browsing ? null : input.steer && camera.toGround(input.steer)
    guide.update(seconds, input.lead)
    walker.update(seconds)
    sparring.update(seconds)
    for (const npc of npcs) npc.update(seconds, hero, sparring.target === npc)
    scoreboard.update()
    hud.update()
    backpack.update()
    realm.follow([hero.position[0], hero.position[2]])

    camera.viewHeight = Math.exp(scale.toward(Math.log(zoom), rate, seconds, 1e-5))
    const rests = !walker.moving && !scale.velocity
    const goal = rests ? camera.snap(hero.position) : hero.position
    camera.target = look.map((glide, i) => glide.toward(goal[i], FOLLOW, seconds))
    names.update(engine)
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
  const [person, equipment, goods] = await Promise.all([
    loadCharacter(look), loadModel(props), loadModel(woodland), realm.prepare(place),
  ])
  const meshes = { ...equipment.meshes, ...goods.meshes }
  const hero = engine.addActor(person.skeleton, person.parts)
  hero.sizes = person.sizes
  const walker = new Walker(hero, person.motions, realm.land, person.walkClip)
  hero.rig = new Hands(walker, engine.renderer.actors, meshes)
  for (const prop of Object.values(PROPS)) hero.rig.inventory.add(prop)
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
  if (screen) {
    hero.name = (await screen.finished).name
    document.title = `${hero.name} · Isometric RPG`
  } else {
    hero.name = savedHero().name
    stand()
    Object.assign(engine.camera, { target: [...hero.position], viewHeight: ZOOM.start })
  }
  const npcs = []
  const route = patrolNear(realm.land, hero.position)
  if (route) {
    const trainer = await loadCharacter({ race: 'english', hair: 'grey', skin: 'brown' })
    npcs.push(
      Npc.spawn(engine, realm.land, meshes, trainer, {
        name: 'Edmund',
        route,
        gear: [['R', 'sword'], ['L', 'shield']],
      }),
    )
  }
  view = createGame(engine, realm, hero, walker, input, npcs)
  Object.assign(window, { engine, hero, walker, land: realm.land, realm, advance, wardrobe }) // for the console
}

const screen = PLACE ? null : new CreationScreen()
start(screen).catch((error) => {
  console.error(error)
  screen?.fail(error.message)
})
