import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Matrix4, Vector3 } from 'three'
import { compose, loadModel, VERTEX_BYTES } from '../../engine/model.js'
import { lowerBark, resourceAt, resourceKey } from '../scene/resources.js'
import { viewBasis } from '../../engine/camera.js'
import { Land } from '../scene/land.js'
import { siteFor } from '../scene/firepits.js'
import { Daylight } from '../scene/daylight.js'
import { chop, Work } from './work.js'
import { otherHand } from './inventory.js'
import { Fighter } from './fighter.js'
import { MOVES } from './duet.js'
import { Hands, PROPS } from './hands.js'
import { Walker } from './walker.js'
import { Harvest } from './harvest.js'
import { axe, craft, knife, recipes, stick, stone, wood } from './crafting.js'

const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))
const tree = { key: 'apple', kind: 'tree', x: 0, z: 1, radius: 0.24, size: 1 }
const bush = { ...tree, key: 'hazel', kind: 'bush' }
const rock = { ...tree, key: 'granite', kind: 'rock' }

function scene(random = 0, terrain) {
  const actor = { position: [0, 0, 0], heading: 0, skeleton: { names: [] } }
  const land = terrain ?? {
    height: () => 0, depth: () => 0, isFree: () => true,
    findPath: (_, goal) => [goal], slide: (_, goal) => goal,
  }
  const layer = { createPart: (_, options) => ({ ...options, destroy() {} }) }
  const engine = { renderer: { rigid: { place() {} } }, world: { tilt() {}, invalidate() {} } }
  const walker = new Walker(actor, motions, land)
  const hands = actor.rig = new Hands(walker, layer, { stick, stone, wood, axe, knife, ...PROPS })
  const realm = { engine, daylight: new Daylight(), fell(source) { this.removed = source } }
  const harvest = new Harvest(walker, realm, () => random)
  const { inventory } = hands
  const count = (prop) => [...inventory.bag].filter((item) => item.prop === prop).length
  const run = (source, index = 0, hz = 60) => {
    const choice = harvest.choices(source)[index]
    assert.ok(!choice.reason && choice.start())
    for (let i = 0; i < 45 * hz && (walker.approaching || walker.work); i++) walker.update(1 / hz)
    assert.ok(!walker.approaching && !walker.work)
  }
  return { walker, hands, harvest, inventory, count, run, realm }
}

function clearing() {
  const world = { covers: () => true, groundHeight: () => 0, height: () => 0 }
  const land = new Land(() => world)
  const site = siteFor(0, 2, land)
  return { ...scene(0, land), world, land, site }
}

test('building needs six bag stones, dry ground and an uninterrupted reach', () => {
  const { site, land, world, walker, inventory, count, harvest, hands } = clearing()
  const build = () => harvest.choices(site)[0]
  for (let i = 0; i < 5; i++) inventory.add(stone)
  hands.wear(inventory.add(stone), 'R')
  assert.equal(build().start(), false)
  hands.stow('R')
  world.height = () => 0.04
  assert.equal(build().start(), false)
  world.height = world.groundHeight = (x) => x * 0.4
  assert.equal(build().start(), false)
  world.height = world.groundHeight = () => 0
  land.add(0, 0, new Float32Array([0.3, 2, 0.2]))
  assert.equal(build().start(), false)
  // The ring itself fits, but a boulder blocks the fourth kneeling position.
  land.add(0, 0, new Float32Array([0, 2.9, 0.1]))
  assert.equal(build().start(), false)
  land.add(0, 0, new Float32Array())
  assert.ok(build().start())
  for (let i = 0; i < 300 && !walker.work; i++) walker.update(1 / 60)
  walker.update(walker.work.action.contact - 1 / 60)
  assert.equal(walker.actor.attachments.length, 1)
  walker.steer = [1, 0]
  for (let i = 0; i < 60; i++) walker.update(1 / 60)
  assert.equal(walker.actor.attachments.length, 0)
  assert.equal(count(stone), 6)
  assert.equal(harvest.fires.pits.size, 0)
})

test('an alternate approach checks the original stone positions at contact', () => {
  const { site, land, walker, harvest, inventory, count } = clearing()
  for (let i = 0; i < 6; i++) inventory.add(stone)
  // A rock sits between two planned stances on the far side. The path
  // to the first stone is only reachable from a diagonal.
  land.add(0, 0, new Float32Array([0.55, 2.98, 0.1]))
  const path = land.findPath.bind(land)
  land.findPath = (from, goal) => Math.abs(goal[0]) < 0.01 ? [] : path(from, goal)
  assert.ok(harvest.choices(site)[0].start())
  for (let i = 0; i < 300 && !walker.work; i++) walker.update(1 / 60)
  assert.ok(Math.abs(walker.actor.position[0]) > 0.3)
  walker.update(walker.work.action.contact)
  assert.equal(count(stone), 5)
  const [pit] = harvest.fires.pits
  assert.equal(pit.start, Math.PI)
})

test('interrupting the ring spends only placed stones and permits resuming or packing up', () => {
  for (const resume of [true, false]) {
    const { site, walker, harvest, inventory, count, run, realm } = clearing()
    for (let i = 0; i < 6; i++) inventory.add(stone)
    inventory.add(wood)
    assert.ok(harvest.choices(site)[0].start())
    for (let n = 0; n < 600 && count(stone) > 4; n++) walker.update(1 / 60)
    walker.steer = [0, -1]
    walker.update(1 / 60)
    walker.steer = null
    for (let n = 0; n < 90; n++) walker.update(1 / 60)
    const [pit] = harvest.fires.pits
    assert.equal(harvest.fires.ahead(walker.actor), pit)
    assert.equal(pit.stones.length, 2)
    assert.equal(count(stone), 4)
    assert.equal(harvest.choices(pit).length, 2)
    if (resume) {
      run(pit)
      assert.equal(pit.stones.length, 6)
      assert.equal(count(stone), 0)
      assert.deepEqual(harvest.choices(pit).map(({ label }) => label),
        ['Add wood · +4h', 'Rest by firepit', 'Pack up firepit', 'Rest until dawn · 05:00'])
    }
    run(pit, resume ? 2 : 1)
    assert.equal(count(stone), 6)
    assert.equal(count(wood), 1)
    assert.deepEqual(realm.engine.fires, [])
  }
})

test('adding wood from the same stance can be cancelled before release', () => {
  const { site, walker, harvest, inventory, count, run } = clearing()
  for (let i = 0; i < 6; i++) inventory.add(stone)
  inventory.add(wood)
  inventory.add(wood)
  run(site)
  const [pit] = harvest.fires.pits
  run(pit)
  const position = [...walker.actor.position]
  assert.equal(harvest.fires.ahead(walker.actor), pit)
  assert.ok(harvest.choices(pit)[0].start())
  for (let i = 0; i < 120 && !walker.work; i++) walker.update(1 / 60)
  assert.deepEqual(walker.actor.position, position)
  walker.update(walker.work.action.contact - 1 / 60)
  walker.path = [[2, 2]]
  walker.update(1)
  assert.equal(count(wood), 1)
  assert.equal(pit.fuel, 240)
  assert.equal(walker.actor.attachments.length, 0)
})

function atCamp(hz) {
  const scene = clearing()
  const { inventory, walker, harvest, site, run, realm } = scene
  const { daylight } = realm
  const { fires } = harvest
  for (let i = 0; i < 6; i++) inventory.add(stone)
  run(site, 0, hz)
  const [pit] = fires.pits
  inventory.add(wood)
  run(pit, 0, hz)
  function tick() {
    walker.update(1 / hz)
    daylight.advance(1 / hz, walker.sleepSeconds)
    fires.advance(daylight.elapsed)
  }
  function start(label) {
    const choice = harvest.choices(pit).find((item) => item.label.startsWith(label))
    assert.ok(choice.start())
    for (let i = 0; i < 10 * hz && walker.approaching; i++) tick()
  }
  return { pit, walker, fires, daylight, tick, start, harvest }
}

test('an expired fire cannot start a timed rest from an old menu', () => {
  const { pit, harvest, fires, walker } = atCamp(60)
  const rest = harvest.choices(pit).find(({ label }) => label === 'Rest until fire goes out')
  fires.advance(pit.fuel)
  assert.equal(rest.start(), false)
  assert.equal(walker.approaching, false)
})

test('dawn during the approach or descent does not schedule another night', () => {
  const { walker, tick, start, daylight } = atCamp(60)
  daylight.advance(daylight.nextDawn - daylight.minutes - 1)
  start('Rest until dawn')
  for (let i = 0; i < 300; i++) {
    tick()
    assert.equal(walker.sleepSeconds, 0)
  }
  assert.equal(walker.action, null)
  assert.equal(walker.camp, null)
})

test('moving wakes the camper early and clears the alarm before ordinary rest', () => {
  const { walker, tick, start, daylight } = atCamp(60)
  start('Rest until fire')
  for (let i = 0; i < 300; i++) tick()
  assert.equal(walker.action, 'sleep')
  walker.steer = [1, 0]
  tick()
  walker.steer = null
  assert.equal(walker.action, 'rise')
  assert.equal(walker.sleepSeconds, 0)
  for (let i = 0; i < 300; i++) tick()
  assert.equal(walker.camp, null)
  assert.ok(walker.rest())
  for (let i = 0; i < 1200; i++) tick()
  assert.ok(daylight.minutes > 21 * 60)
  assert.equal(walker.action, 'sleep')
})

for (const hz of [10, 60, 144]) {
  test(`fire expiry wakes the sleeper at the last warm minute at ${hz} Hz`, () => {
    const { pit, walker, daylight, tick, start } = atCamp(hz)
    start('Rest until fire')
    walker.stamina = 0
    let slept = 0
    let frames = 0
    while (walker.action !== 'rise' && frames < 20 * hz) {
      tick()
      slept += walker.sleepSeconds
      frames++
    }
    assert.equal(walker.action, 'rise')
    assert.equal(daylight.time, '21:00')
    assert.equal(pit.fuel, 0)
    assert.ok(Math.abs(walker.stamina - slept / 20 - (frames / hz - slept) / 90) < 1e-8)
    for (let i = 0; i < 10 * hz; i++) tick()
    assert.equal(walker.camp, null)
  })

  test(`dawn rest continues after the fire cools and wakes across midnight at ${hz} Hz`, () => {
    const { pit, walker, daylight, tick, start } = atCamp(hz)
    start('Rest until dawn')
    for (let i = 0; i < 15 * hz; i++) tick()
    assert.equal(pit.fuel, 0)
    assert.equal(walker.action, 'sleep')
    walker.stamina = 0
    for (let i = 0; i < 3 * hz; i++) tick()
    assert.ok(Math.abs(walker.stamina - 0.1) < 1e-8)
    for (let i = 0; i < 20 * hz && walker.action === 'sleep'; i++) tick()
    assert.equal(walker.action, 'rise')
    assert.equal(daylight.time, '05:00')
    assert.ok(daylight.minutes - 1740 < 1 / hz + 1e-8)
  })

  test(`a camp survives streaming, burns on the sleep clock and can be relit at ${hz} Hz`, () => {
    const { site, land, walker, inventory, count, harvest, run, realm } = clearing()
    const { fires } = harvest
    for (let i = 0; i < 6; i++) inventory.add(stone)
    run(site, 0, hz)
    assert.equal(count(stone), 0)
    const [pit] = fires.pits
    assert.equal(pit.stones.length, 6)
    land.forget([8, 8])
    land.add(0, 0, new Float32Array())
    assert.equal(land.isFree(0, 2), false)
    assert.equal(harvest.choices(pit)[0].start(), false)
    for (let i = 0; i < 3; i++) inventory.add(wood)
    run(pit, 0, hz)
    run(pit, 0, hz)
    assert.equal(count(wood), 1)
    assert.equal(pit.fuel, 480)
    for (let i = 0; i < 8; i++) {
      const eye = viewBasis(i).toEye
      const point = [pit.x, 0.6, pit.z].map((v, axis) => v - 0.6 * eye[axis] / eye[1])
      assert.equal(fires.at(point, eye), pit)
    }
    walker.stamina = 0.1
    run(pit, 1, hz)
    assert.equal(walker.action, 'lie-down')
    const clock = realm.daylight
    for (let i = 0; i < hz * 30; i++) {
      walker.update(1 / hz)
      clock.advance(1 / hz, walker.sleepSeconds)
      fires.advance(clock.elapsed)
    }
    assert.equal(walker.action, 'sleep')
    assert.ok(walker.stamina > 0.8)
    assert.equal(pit.fuel, 0)
    assert.equal(pit.wood.length, 0)
    walker.wake()
    for (let i = 0; i < hz * 10; i++) walker.update(1 / hz)
    run(pit, 0, hz)
    assert.equal(pit.fuel, 240)
    assert.equal(count(wood), 0)
    fires.advance(240)
    run(pit, 2, hz)
    assert.equal(land.isFree(0, 2), true)
    assert.equal(count(stone), 6)
    assert.equal(fires.pits.size, 0)
  })
}

test('a bush and rocks supply the bag, tools keep their identity and only bag ingredients are spent', () => {
  const { hands, harvest, inventory, run, count, realm } = scene()
  assert.ok(harvest.choices(tree)[1].reason)
  run(bush)
  assert.equal(count(stick), 2)
  assert.ok(harvest.choices(bush)[0].reason)
  run(rock)
  run({ ...rock, key: 'basalt' })
  const first = [...inventory.bag][0]
  hands.wear(first, 'R')
  assert.equal(craft(inventory, recipes[0]), undefined)
  assert.equal(count(stone), 4)
  hands.stow('R')
  const tool = craft(inventory, recipes[0])
  assert.equal(tool.prop, axe)
  assert.ok(hands.wear(tool, 'L'))
  assert.ok(harvest.choices(tree)[0].reason)
  run(tree, 1)
  assert.equal(realm.removed, tree)
  assert.equal(harvest.fallen.piles.size, 3)
  for (const pile of harvest.fallen.piles) run(pile)
  assert.equal(count(wood), 6)
  assert.equal(craft(inventory, recipes[2]), undefined)
  run({ ...bush, key: 'gorse' })
  run({ ...rock, key: 'gneiss' })
  const blade = craft(inventory, recipes[1])
  assert.equal(blade.prop, knife)
  hands.wear(blade, 'R')
  assert.equal(craft(inventory, recipes[2]).prop, PROPS.sword)
  assert.equal(count(wood), 4)
  assert.equal(inventory.at('L').instance, tool)
  assert.equal(inventory.at('R').instance, blade)
})

test('the felling stance follows the scaled, rotated bark while climbing uses the walking radius', () => {
  const { walker, hands, inventory, harvest } = scene()
  const bark = lowerBark({
    positions: [0.15, 0, -1, 0.15, 2, 0, 0.15, 0, 1],
    index: [0, 1, 2],
  }, 0.55)
  const source = { ...tree, radius: 0.66, size: 1.2, base: 0, rotation: Math.PI / 2, bark }
  assert.ok(harvest.choices(source)[0].start())
  assert.ok(Math.abs(walker.path[0][1] - (1 - 0.46 - source.radius)) < 1e-6)
  walker.stop()
  hands.wear(inventory.add(axe), 'R')
  assert.ok(harvest.choices(source)[1].start())
  assert.ok(Math.abs(walker.path[0][1] - (1 - 0.74 - 0.15 * source.size)) < 1e-6)
})

test('the trunk takes the blow before the crown, falls after the last hit and rebounds', () => {
  let treePose
  const motion = chop({ side: 'R', sign: -1 }, false, (pose) => { treePose = pose })
  const at = (t, fade = 0) => {
    motion.sample({ hands: {} }, t, { actor: {}, work: {} }, fade)
    return treePose
  }
  const first = 68 / 60
  assert.equal(at(first), null)
  const hit = at(first + 0.04)
  assert.ok(hit.shake > 0)
  assert.equal(hit.bend, 0)
  assert.ok(at(first + 0.12).bend > 0)
  assert.equal(at(first + 0.12, 1), null)
  assert.equal(at(motion.contact).fall, 0)
  const impact = motion.contact + 1.45
  assert.ok(at(impact - 0.6).fall > 0)
  assert.ok(Math.abs(at(impact).fall - Math.PI / 2) < 1e-9)
  assert.ok(at(impact + 0.1).fall < at(impact).fall)
  assert.ok(Math.abs(at(motion.duration).fall - Math.PI / 2) < 0.005)
})

test('movement releases a late chop in place and preserves each committed reward once', () => {
  const { walker, hands, inventory, harvest, realm, count } = scene()
  const tool = inventory.add(axe)
  hands.wear(tool, 'L')
  for (const logs of [false, true]) {
    const source = logs ? [...harvest.fallen.piles][0] : tree
    for (const committed of [false, true]) {
      assert.ok(harvest.choices(source)[logs ? 0 : 1].start())
      for (let i = 0; i < 300 && walker.approaching; i++) walker.update(1 / 60)
      const work = walker.work
      const frames = logs ? 154 : 208
      for (let i = 0; i < frames - 1; i++) walker.update(1 / 60)
      assert.equal(work.committed, false)
      if (committed) walker.update(1 / 60)
      assert.equal(work.committed, committed)
      const elapsed = work.elapsed
      walker.path = [[1, 1]]
      walker.update(0.2)
      if (!committed) {
        assert.equal(work.elapsed, elapsed)
        assert.ok(work.pose.hands.L.weight < 1)
      }
      walker.update(committed ? 2 : 0.25)
      assert.equal(walker.work, null)
      assert.equal(inventory.at('L').instance, tool)
      assert.equal(realm.removed, logs || committed ? tree : undefined)
      assert.equal(count(wood), logs && committed ? 2 : 0)
      if (logs) assert.equal(harvest.fallen.piles.has(source), !committed)
    }
  }
})

function mountedBounds(mesh, mount) {
  const vertices = new Float32Array(mesh.vertices)
  const transform = new Matrix4().fromArray(mount)
  const bounds = new Box3()
  const point = new Vector3()
  for (let i = 0; i < vertices.length; i += VERTEX_BYTES / 4) {
    bounds.expandByPoint(point.fromArray(vertices, i).applyMatrix4(transform))
  }
  return bounds
}

function ankles(skeleton) {
  return ['foot.L', 'foot.R'].flatMap((name) => {
    const offset = skeleton.names.indexOf(name) * 16 + 12
    return [...skeleton.world.slice(offset, offset + 3)]
  })
}

test('both walk rigs plant through every chop and the mounted mesh reaches each contact', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => new Response(readFileSync(url)))
  const { skeleton } = await loadModel(new URL('../assets/hero/human.glb', import.meta.url))
  const { meshes } = await loadModel(new URL('../assets/props/woodland.glb', import.meta.url))
  const place = new Float32Array(16)
  compose(place, 0, [0, 0, 0], 0, [0, 0, 0, 1], 0)
  for (const clip of ['walk', 'walk-female']) {
    for (const side of ['L', 'R']) {
      const { walker, hands, inventory } = scene()
      const scale = side === 'L' ? 0.9 : 1.1
      const sizes = skeleton.sizesFor({ arms: scale, legs: scale, torso: scale })
      Object.assign(walker.actor, { skeleton, sizes })
      walker.setWalkClip(clip)
      hands.wear(inventory.add(axe), side)
      const other = otherHand(side)
      const held = inventory.add(stone)
      hands.wear(held, other)
      const slot = inventory.at(side)
      for (const logs of [false, true]) {
        const frames = logs ? [76, 154] : [68, 134, 208]
        new Work(walker, { ...chop(slot, logs, () => {}), commit() {} })
        let planted
        for (let frame = 1; frame <= frames.at(-1) + 18; frame++) {
          walker.update(1 / 60)
          skeleton.pose(walker.actor.motion, place, sizes, hands)
          assert.ok(skeleton.world.every(Number.isFinite))
          if (frame < 24) continue
          const feet = ankles(skeleton)
          planted ??= feet
          assert.ok(feet.every((value, i) => Math.abs(value - planted[i]) < 0.001))
          if (!frames.includes(frame)) continue
          const bounds = mountedBounds(meshes.axe, slot.part.mount)
          if (logs) assert.ok(Math.abs(bounds.min.y - 0.317) < 0.001)
          else assert.ok(Math.abs(bounds.max.z - 0.74 * scale) < 0.01)
        }
        walker.update(2)
        assert.equal(inventory.at(other).instance, held)
      }
    }
  }
})

test('a tree on a steep bank only drops logs where all the wood can be collected', () => {
  const { walker, hands, harvest, inventory, run, count } = scene()
  hands.wear(inventory.add(axe), 'R')
  // Dry log centres, but both broadside and diagonal stances are too high.
  walker.land.height = (x, z) => z > tree.z && Math.abs(x) > 0.4 ? 1 : 0
  run(tree, 1)
  for (const pile of harvest.fallen.piles) run(pile)
  assert.equal(count(wood), 6)
})

test('felling tries another direction when the initial approach leaves no cutting stance', () => {
  const { walker, hands, harvest, inventory, run, count } = scene()
  hands.wear(inventory.add(axe), 'L')
  // A narrow path leads straight to the tree. Only the clearing to the
  // sides has room to stand beside a log.
  walker.land.isFree = (x, z) => Math.abs(x) < 0.1 || (Math.abs(x) > 0.8 && z > 0.3)
  run(tree, 1)
  assert.equal(harvest.fallen.piles.size, 3)
  for (const pile of harvest.fallen.piles) {
    assert.ok(Math.abs(pile.x) > 0.8)
    run(pile)
  }
  assert.equal(count(wood), 6)
})

test('the tree stays standing when even the fallback log has no cutting stance', () => {
  const { walker, hands, harvest, inventory } = scene()
  hands.wear(inventory.add(axe), 'L')
  walker.land.isFree = (x) => Math.abs(x) < 0.1
  assert.equal(harvest.choices(tree)[1].start(), false)
  assert.equal(walker.approaching, false)
})

test('a crafted knife works in either hand in sparring and survives every wooden recipe', () => {
  for (const side of ['L', 'R']) {
    const { hands, inventory, walker, run } = scene()
    run(bush)
    run(rock)
    const item = craft(inventory, recipes.find(({ output }) => output === knife))
    assert.ok(hands.wear(item, side))
    const player = new Fighter(walker, 'Hero')
    const opponent = new Fighter(scene().walker, 'Edmund')
    assert.equal(player.pose.lead.instance, item)
    assert.ok(player.attack(MOVES[0]))
    for (let i = 0; i < 120 && !player.atContact; i++) player.advance(1 / 120)
    assert.ok(player.atContact)
    player.contact(opponent, false)
    assert.equal(player.score, 1)
    for (const recipe of recipes.filter(({ tool }) => tool === knife)) {
      const [[material, cost]] = recipe.costs
      assert.equal(material, wood)
      for (let i = 0; i < cost; i++) inventory.add(wood)
      assert.equal(craft(inventory, recipe).prop, recipe.output)
      assert.equal(inventory.at(side).instance, item)
    }
  }
})

test('climb, shake, land and gather all 4–10 sticks independently of frame rate', () => {
  for (const hz of [10, 60, 144]) {
    for (let n = 4; n <= 10; n++) {
      const { run, harvest, count, walker } = scene((n - 3.9) / 7)
      run(tree, 0, hz)
      assert.equal(walker.actor.position[1], 0)
      assert.equal(harvest.fallen.piles.size, 0)
      assert.equal(count(stick), n)
      assert.ok(harvest.choices(tree)[0].reason)
    }
  }
})

test('movement reverses a reach or queues a landing, keeping dropped sticks collectible exactly once', () => {
  const { walker, harvest, count, run } = scene()
  const interrupt = (source, seconds) => {
    assert.ok(harvest.choices(source)[0].start())
    for (let i = 0; i < 300 && walker.approaching; i++) walker.update(1 / 60)
    assert.ok(walker.work)
    walker.update(seconds)
    walker.path = [[1, 1]]
    for (let i = 0; i < 300 && walker.work; i++) walker.update(1 / 60)
    assert.equal(walker.actor.position[1], 0)
  }
  interrupt(bush, 0.5)
  interrupt(tree, 1.5)
  assert.equal(harvest.gathered.size, 0)
  interrupt(tree, 2.7)
  assert.equal(count(stick), 0)
  assert.equal(harvest.fallen.piles.size, 3)
  for (const pile of harvest.fallen.piles) run(pile)
  assert.equal(count(stick), 4)
})

test('a grounded reach can reverse before contact and stows the lifted bundle once after contact', () => {
  for (const side of ['L', 'R']) {
    const { hands, walker, harvest, count } = scene()
    hands.equip(side, stone)
    const pile = { kind: 'stick', x: 0, z: 1, radius: 0, heading: 0 }
    harvest.fallen.scatter([pile], 3, walker.land)
    harvest.fallen.animate([pile], 1)
    for (const contact of [false, true]) {
      assert.ok(harvest.choices(pile)[0].start())
      for (let i = 0; i < 300 && walker.approaching; i++) walker.update(1 / 60)
      walker.update(walker.work.action.contact - (contact ? 0 : 0.05))
      assert.equal(harvest.fallen.piles.has(pile), !contact)
      assert.equal(walker.actor.attachments.length, contact ? 4 : 1)
      assert.equal(count(stick), 0)
      walker.path = [[1, 1]]
      walker.update(2)
      assert.equal(walker.work, null)
      assert.equal(count(stick), contact ? 3 : 0)
      assert.equal(walker.actor.attachments.length, 1)
      assert.equal(hands.held(side), stone)
    }
  }
})

test('unreachable, submerged or interrupted approaches cannot grant an item', () => {
  const { walker, harvest, inventory } = scene()
  walker.land.depth = () => 1
  assert.equal(harvest.choices(rock)[0].start(), false)
  walker.land.depth = (x, z) => x === rock.x && z === rock.z ? 1 : 0
  assert.equal(harvest.choices(rock)[0].start(), false)
  walker.land.depth = () => 0
  walker.land.findPath = () => [[0.1, 0.1]]
  assert.equal(harvest.choices(rock)[0].start(), false)
  walker.land.findPath = () => []
  assert.equal(harvest.choices(rock)[0].start(), false)
  walker.land.findPath = (_, goal) => [goal]
  assert.ok(harvest.choices(rock)[0].start())
  walker.steer = [1, 0]
  walker.update(1)
  assert.equal(walker.approaching, false)
  assert.equal(inventory.bag.size, 0)
})

test('the free hand gathers while the occupied hand keeps its item', () => {
  for (const side of ['L', 'R']) {
    const { walker, harvest, hands, inventory, count } = scene()
    const item = inventory.add(stick)
    hands.wear(item, side)
    const free = side === 'L' ? 'R' : 'L'
    for (const source of [bush, rock]) {
      assert.ok(harvest.choices(source)[0].start())
      for (let i = 0; i < 300 && walker.approaching; i++) walker.update(1 / 60)
      walker.update(walker.work.action.contact)
      if (source === bush) assert.deepEqual(Object.keys(walker.work.pose.hands), [free])
      else assert.equal(walker.actor.motion.at(-1).clip, free === 'L' ? 'kneel-left' : 'kneel-right')
      walker.update(2)
      assert.equal(inventory.at(side).instance, item)
    }
    assert.equal(count(stone), 2)
    assert.equal(count(stick), 2)
  }
})

test('a stale choice cannot gather twice or use a tool that was stowed', () => {
  const { hands, harvest, inventory, run } = scene()
  const old = harvest.choices(bush)[0]
  run(bush)
  assert.equal(old.start(), false)
  assert.equal(harvest.choices(bush)[0].start(), false)
  assert.equal(harvest.choices(tree)[1].start(), false)
  hands.wear(inventory.add(axe), 'R')
  const cut = harvest.choices(tree)[1]
  assert.equal(harvest.choices(tree)[0].start(), false)
  hands.stow('R')
  assert.equal(cut.start(), false)
})

test('gathered items and tools can be stowed, dropped and recovered with either hand', () => {
  for (const prop of [stick, stone, wood, knife, axe]) {
    for (const side of ['L', 'R']) {
      const { hands, walker, inventory } = scene()
      walker.land.restSlope = () => [0, 0]
      hands.layer.ground = new Set()
      const item = inventory.add(prop)
      assert.ok(hands.wear(item, side))
      const player = new Fighter(walker, 'Hero')
      assert.equal(player.pose.lead.instance, item)
      assert.ok(player.attack(MOVES[0]))
      assert.ok(hands.putDown(side))
      walker.update(hands.kneelTime)
      const [drop] = hands.layer.ground
      assert.equal(drop.instance, item)
      assert.ok(hands.pickUp(drop, side))
      for (let i = 0; i < 360 && walker.approaching; i++) walker.update(1 / 60)
      assert.equal(walker.action, 'pickup')
      walker.update(hands.kneelTime)
      assert.equal(inventory.at(side).instance, item)
      assert.ok(hands.stow(side))
      assert.ok(inventory.bag.has(item))
      assert.equal(hands.layer.ground.size, 0)
    }
  }
})

test('right-clicks find the same packed resource from eight headings across a chunk boundary', () => {
  for (const [name, kind] of [['oak', 'tree'], ['hazel', 'bush'], ['riverstone', 'rock']]) {
    const chunk = {
      i: -1, j: 0, draws: [{ species: 0, first: 1, count: 1 }],
      instances: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, -0.1, 1, 0.2, 1, 0, 0, 0, 0]),
    }
    const world = { chunks: [null, chunk], species: [{ name }] }
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4
      const eye = [Math.sin(angle), Math.SQRT1_2, Math.cos(angle)]
      const distance = kind === 'tree' ? 3 : 0.4
      const point = [-0.1 - distance * eye[0], 1, 0.2 - distance * eye[2]]
      const source = resourceAt(world, point, eye)
      assert.equal(source.kind, kind)
      assert.equal(source.index, 1)
      assert.equal(source.key, resourceKey(-0.1, 0.2))
      const offRay = [point[0] + 3 * eye[2], 1, point[2] - 3 * eye[0]]
      assert.equal(resourceAt(world, offRay, eye), undefined)
    }
  }
})

test('oak clicks reach the scaled top across chunk boundaries and miss above it', () => {
  for (const scale of [0.85, 1, 1.15]) {
    const chunk = {
      i: -1, j: 0, draws: [{ species: 0, first: 0, count: 1 }],
      instances: new Float32Array([-0.1, 1, 0.2, scale, 0, 0, 0, 0]),
    }
    const world = { chunks: [chunk], species: [{ name: 'oak' }] }
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4
      const eye = [Math.sin(angle), Math.SQRT1_2, Math.cos(angle)]
      const pick = (height) => {
        const distance = height / eye[1]
        return resourceAt(world, [-0.1 - distance * eye[0], 1, 0.2 - distance * eye[2]], eye)
      }
      assert.equal(pick(6)?.kind, 'tree')
      assert.equal(pick(13 * scale)?.kind, 'tree')
      assert.equal(pick(13 * scale + 1), undefined)
    }
  }
})
