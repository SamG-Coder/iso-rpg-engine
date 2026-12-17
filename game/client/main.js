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
import { Daylight } from '../scene/daylight.js'
import { siteFor } from '../scene/firepits.js'
import { behindBuilding } from '../scene/goldacre.js'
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
import { chooseArea, coordinates } from './screens/starting.js'
import { loadTraining } from './training.js'

const ZOOM = { min: 11, max: 40, start: 20, rate: 16 } // metres of view height, and how fast it follows
const DRAW_BACK = 2.6 // the same when the game begins and the camera leaves the close view
const FOLLOW = 10 // how fast the camera follows, per second
const CUT = { radius: 2.7, rate: 7 } // the see-through circle in metres, and how fast it opens

// The game itself: the hero walks, the world follows, and the camera keeps both in view. Returns what
// has to be done every frame.
function createGame(engine, realm, hero, walker, input, npcs, daylight) {
  const { camera } = engine
  let zoom = ZOOM.start
  let rate = DRAW_BACK
  const scale = new Glide(Math.log(camera.viewHeight)) // zooming multiplies, so it glides in logarithms
  const look = camera.target.map((value) => new Glide(value))

  const guide = new Guide(engine, realm.land, walker)
  const sparring = new Sparring(walker, Math.random, loadTraining(hero.name))
  const scoreboard = new Scoreboard(sparring)
  const harvest = new Harvest(walker, realm)
  const { fires } = harvest
  const hud = new Hud(walker, sparring, harvest, daylight)
  const backpack = new Backpack(hero.rig)
  hud.bar.append(backpack.toggle)
  backpack.listen(input, sparring)
  const names = new Names(npcs, (npc, detail) => {
    const [x, , z] = npc.actor.position
    hud.choose(detail, () => guide.travel([x, z]), null, npc)
  })

  const choose = (detail, tap = false, point = engine.pick(detail.x, detail.y)) => {
    // Keep the ground target even if the camera follows the hero while choosing.
    const [x, y, z] = point
    const item = hero.rig.itemAt(x, z, y, camera.basis.toEye)
    const npc = names.at(detail)
    const source = !item && !npc && harvest.at([x, y, z], camera.basis.toEye)
    const ground = !item && !npc && !source
    if (tap && ground) guide.travel([x, z])
    else hud.choose(detail, () => guide.travel([x, z]), item, npc, ground ? siteFor(x, z, realm.land) : source)
  }
  input.addEventListener('walk', ({ detail }) => {
    if (input.device === 'touch') choose({ ...detail, left: detail.x, top: detail.y }, true)
    else guide.go(detail)
  })
  input.addEventListener('actions', ({ detail }) => choose(detail))
  input.addEventListener('interact', () => {
    if (backpack.open) return
    const detail = { left: innerWidth / 2, top: innerHeight / 2 }
    const pit = fires.ahead(hero)
    if (pit) return hud.choose(detail, null, null, null, pit)
    const x = hero.position[0] + Math.sin(hero.heading)
    const z = hero.position[2] + Math.cos(hero.heading)
    choose(detail, false, [x, realm.land.height(x, z), z])
  })
  input.addEventListener('focus', ({ detail }) => hud.focus(detail))
  input.addEventListener('confirm', (event) => hud.confirm(event))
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
    const browsing = input.device === 'controller' && (backpack.open || hud.open)
    walker.steer = browsing ? null : input.steer && camera.toGround(input.steer)
    guide.update(seconds, input.lead)
    walker.update(seconds)
    daylight.advance(seconds, walker.sleepSeconds, walker.moving)
    engine.sun = { ...daylight.light, gradual: !walker.sleepSeconds }
    fires.advance(daylight.elapsed)
    if (!walker.action) fires.resting = null
    sparring.update(seconds)
    for (const npc of npcs) npc.update(seconds, hero, sparring.target === npc)
    scoreboard.update()
    hud.update()
    backpack.update()
    realm.follow([hero.position[0], hero.position[2]])

    const camp = fires.resting
    const height = camp ? Math.max(3.6, 3.4 * innerHeight / innerWidth) : zoom
    camera.viewHeight = Math.exp(scale.toward(Math.log(height), camp ? DRAW_BACK : rate, seconds, 1e-5))
    const rests = !walker.moving && !scale.velocity
    const [x, y, z] = hero.position
    const centre = camp ? [(x + camp.x) / 2, y + 0.12, (z + camp.z) / 2] : hero.position
    const goal = rests ? camera.snap(centre) : centre
    camera.target = look.map((glide, i) => glide.toward(goal[i], FOLLOW, seconds))
    names.update(engine)
    const open = engine.isHidden(hero.position) || behindBuilding(hero.position, camera.basis) ? 1 : 0
    engine.cut = {
      position: [...hero.position],
      radius: CUT.radius,
      strength: settle(engine.cut?.strength ?? 0, open, CUT.rate, seconds, 0.01),
    }
    engine.softness = settle(engine.softness, 0, DRAW_BACK * 2, seconds, 1e-5)
    engine.render()
  }
}

async function start() {
  const canvas = document.getElementById('view')
  const input = new Input(canvas)
  let view = null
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

  const point = coordinates(location.search)
  const loading = document.getElementById('loading')
  if (!point) loading.remove()
  const area = point ? null : await chooseArea(input)
  const place = point ?? area.at
  const screen = area && new CreationScreen(area.title)
  const saved = point && savedHero()
  const engine = await Engine.create(canvas)
  const daylight = new Daylight()
  engine.sun = daylight.sun
  const realm = new Realm(engine)
  const look = screen?.look ?? { ...DEFAULT_LOOK, ...saved.look }
  if (point) loading.textContent = 'Preparing terrain and hero'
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

  const stand = () => {
    const spot = realm.land.nearestFree(...place)
    if (!spot) throw Error('No free ground near this location')
    const [x, z] = spot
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

  const report = (share) => {
    if (screen) screen.report(share)
    else loading.textContent = `Loading world · ${Math.round(share * 100)}%`
  }
  await realm.enter(place, report, screen && openScreen)
  if (screen) {
    hero.name = (await screen.finished).name
    document.title = `${hero.name} · Isometric RPG`
  } else {
    hero.name = saved.name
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
  view = createGame(engine, realm, hero, walker, input, npcs, daylight)
  loading.remove()
  Object.assign(window, { engine, hero, walker, land: realm.land, realm, advance, wardrobe }) // for the console
}

start().catch((error) => {
  console.error(error)
  const message = document.createElement('main')
  message.className = 'starting'
  message.role = 'alert'
  const retry = document.createElement('a')
  retry.href = location.pathname
  retry.textContent = 'Choose a starting area'
  message.append(error.message, retry)
  document.body.replaceChildren(message)
})
