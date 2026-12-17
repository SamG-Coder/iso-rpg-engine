import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Hands, PROPS } from './hands.js'
import { Walker } from './walker.js'
import { VERTEX_BYTES } from '../../engine/model.js'
import { ActorLayer, MAX_ACTORS } from '../../engine/actors.js'

const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))

// The controller owns transfers even when the renderer skips a frame.
function scene() {
  const actor = { position: [0, 0, 0], heading: 0, skeleton: { names: [] } }
  const land = {
    height: () => 0,
    depth: () => 0,
    restSlope: () => [0, 0],
    findPath: (_, goal) => [goal],
    slide: (_, goal) => goal,
  }
  const ground = new Set()
  const layer = { ground, createPart: (_, options) => options }
  const walker = new Walker(actor, motions, land)
  const hands = new Hands(walker, layer, { tool: {}, shield: {}, torch: {} })
  actor.rig = hands
  const tool = { ...PROPS.sword, mesh: 'tool' }
  hands.equip('R', tool, { material: 'leather' })
  const [part] = actor.attachments
  assert.ok(hands.putDown('R'))
  walker.update(hands.kneelTime)
  const [item] = ground
  assert.equal(item.part, part)
  assert.equal(hands.itemAt(item.position[0], item.position[2]), item)
  return { actor, hands, ground, item, walker }
}

for (const side of ['L', 'R']) {
  test(`use the free ${side} hand and preserve both items when travel interrupts after contact`, () => {
    const { actor, hands, ground, item, walker } = scene()
    const other = side === 'L' ? 'R' : 'L'
    hands.equip(other, 'shield')
    const [occupied] = actor.attachments
    actor.position = [3, 0, 2]
    assert.ok(hands.pickUp(item))
    for (let frame = 0; frame < 360 && !walker.action; frame++) walker.update(1 / 60)
    assert.equal(walker.action, 'pickup')
    walker.update(2.6)
    walker.path = [[5, 0]]
    walker.update(3)
    assert.equal(walker.action, null)
    assert.equal(ground.size, 0)
    assert.equal(hands.held(side), item.prop)
    assert.deepEqual(actor.attachments, [occupied, item.part])
    assert.equal(item.part.material, 'leather')
  })
}

test('the torch shortcut uses a free hand and follows the same torch through hand and ground transfers', () => {
  const { hands, ground, walker, actor } = scene()
  actor.position = [3, 0, 0]
  hands.layer.createPart = (_, options) => ({ ...options, destroy() {} })
  const torch = hands.inventory.add(PROPS.torch)
  hands.equip('L', 'shield')
  hands.equip('R', 'shield')
  assert.equal(hands.torchChoice().reason, 'Hands full')
  assert.ok(hands.inventory.bag.has(torch))
  hands.stow('R')
  assert.ok(hands.torchChoice().start())
  assert.equal(hands.torch.side, 'R')
  assert.equal(hands.held('L'), PROPS.shield)
  assert.ok(hands.wear(torch, 'L'))
  assert.equal(hands.torch.side, 'L')
  assert.ok(hands.putDown('L'))
  assert.equal(hands.litTorch, null)
  walker.update(hands.kneelTime)
  assert.equal(hands.torchChoice().reason, 'Pick up your torch')
  const dropped = [...ground].find((item) => item.instance === torch)
  assert.ok(hands.pickUp(dropped, 'L'))
  walker.update(0)
  walker.update(hands.kneelTime)
  assert.equal(hands.torch.instance, torch)
  assert.ok(hands.litTorch)
  assert.ok(hands.torchChoice().start())
  assert.ok(hands.inventory.bag.has(torch))
  assert.equal(hands.litTorch, null)
})

test('the torch stays lit when the other hand picks up and puts down an item', () => {
  const { hands, walker, item } = scene()
  hands.equip('L', 'torch')
  assert.ok(hands.pickUp(item, 'R'))
  walker.update(0)
  assert.equal(walker.action, 'pickup')
  assert.ok(hands.litTorch)
  walker.update(hands.kneelTime)
  assert.ok(hands.putDown('R'))
  assert.ok(hands.litTorch)
})

test('the flame follows the current grip and suspends through rest and swimming', () => {
  const { hands, walker } = scene()
  hands.equip('L', 'torch')
  const light = hands.litTorch
  const { mount } = hands.torch.part
  mount[5] = 1
  mount[13] = 1
  assert.deepEqual(light.position, [0, 1.425, 0])
  assert.ok(walker.rest())
  assert.equal(hands.litTorch, null)
  walker.update(motions['lie-down'].seconds + hands.transferTime)
  assert.equal(walker.action, 'sleep')
  assert.equal(hands.litTorch, null)
  walker.wake()
  assert.equal(hands.litTorch, null)
  walker.update(motions.rise.seconds + hands.transferTime)
  assert.ok(hands.litTorch)
  walker.land.depth = () => 2
  for (let i = 0; i < 60; i++) walker.update(1 / 60)
  assert.equal(hands.litTorch, null)
  walker.land.depth = () => 0
  for (let i = 0; i < 60; i++) walker.update(1 / 60)
  assert.ok(hands.litTorch)
})

test('cancelling before contact restores the same ground item and mount', () => {
  const { hands, item, ground, walker, actor } = scene()
  const mount = item.part.mount.slice()
  assert.equal(hands.freeHand(item), 'R')
  assert.ok(hands.pickUp(item))
  walker.update(0)
  walker.update(2)
  walker.wake()
  walker.update(2)
  assert.equal(walker.action, null)
  assert.deepEqual(actor.attachments, [])
  assert.deepEqual([...ground], [item])
  assert.deepEqual(item.part.mount, mount)
})

test('a click inside one mesh wins over the padded footprint of a nearby tool', () => {
  const { hands, ground } = scene()
  const vertices = new ArrayBuffer(3 * VERTEX_BYTES)
  const positions = new Float32Array(vertices)
  positions.set([0, 0, 0])
  positions.set([0.1, 0, 0], VERTEX_BYTES / 4)
  positions.set([0, 0, 0.1], VERTEX_BYTES / 2)
  hands.meshes.shield = { vertices, indices: [0, 1, 2] }
  const mount = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.4, 0, 0.65, 1])
  const shield = { position: [-0.14, 0, 0.67], heading: 0, prop: PROPS.shield, part: { mount } }
  ground.add(shield)
  assert.equal(hands.itemAt(-0.38, 0.67), shield)
})

test('full hands leave the item on the ground and preserve the current route', () => {
  const { hands, item, ground, walker } = scene()
  hands.equip('R', 'shield')
  hands.equip('L', 'shield')
  walker.path = [[2, 0]]
  assert.equal(hands.pickUp(item), false)
  assert.deepEqual([...ground], [item])
  assert.deepEqual(walker.path, [[2, 0]])
})

test('when the renderer has no ground tile left, the next item stays in hand', () => {
  const { hands, ground, walker, actor, item } = scene()
  hands.equip('L', 'shield')
  const layer = Object.create(ActorLayer.prototype)
  layer.actors = [actor]
  layer.ground = ground
  hands.layer = layer
  while (ground.size < MAX_ACTORS - 1) ground.add({ ...item, position: [ground.size, 0, 1] })
  assert.ok(layer.groundFull)
  assert.equal(hands.putDown('L'), false)
  assert.equal(walker.action, null)
  assert.equal(hands.held('L'), PROPS.shield)
  assert.equal(actor.attachments.length, 1)
  assert.equal(ground.size, MAX_ACTORS - 1)
  ground.delete([...ground].at(-1))
  assert.equal(layer.groundFull, false)
  assert.ok(hands.putDown('L'))
})

test('a ground item displaced by another actor is excluded from pointer picking', () => {
  const { hands, actor, item } = scene()
  const [x, , z] = item.position
  hands.layer.shown = [actor]
  assert.equal(hands.itemAt(x, z, 0, [0, 1, 0]), null)
  hands.layer.shown.push(item)
  assert.equal(hands.itemAt(x, z, 0, [0, 1, 0]), item)
})

for (const blocked of ['path', 'stance']) {
  test(`try the other free hand when the near hand's ${blocked} is blocked`, () => {
    const { actor, hands, item, walker } = scene()
    actor.position = [0, 0, -2]
    if (blocked === 'path') walker.land.findPath = (_, goal) => goal[0] === 0 ? [] : [goal]
    else walker.land.restSlope = ([x]) => x === 0 ? null : [0, 0]
    assert.equal(hands.freeHand(item), 'L')
    assert.ok(hands.pickUp(item))
    for (let frame = 0; frame < 360 && !walker.action; frame++) walker.update(1 / 60)
    assert.equal(walker.action, 'pickup')
    walker.update(hands.kneelTime)
    assert.equal(hands.held('L'), item.prop)
  })
}

test('move a specific item between hands, stow displaced gear and retain its finish after pickup', () => {
  const { hands, walker, ground, item, actor } = scene()
  const { inventory } = hands
  const shield = inventory.add(PROPS.shield)
  let released = 0
  hands.layer.createPart = (_, options) => ({ ...options, destroy: () => released++ })
  assert.equal(hands.wear(item.instance, 'L'), false)
  assert.ok(hands.pickUp(item, 'R'))
  walker.update(0)
  walker.update(hands.kneelTime)
  assert.equal(inventory.at('R').instance, item.instance)
  assert.ok(hands.wear(shield, 'L'))
  assert.ok(hands.wear(item.instance, 'L'))
  assert.deepEqual([...inventory.bag], [shield])
  assert.equal(released, 1)
  assert.equal(inventory.at('L').part, item.part)
  assert.equal(inventory.at('R'), undefined)
  item.part.destroy = () => released++
  assert.ok(hands.stow('L'))
  assert.equal(released, 2)
  assert.ok(hands.wear(item.instance, 'R'))
  assert.equal(actor.attachments[0].material, 'leather')
  assert.ok(hands.putDown('R'))
  assert.equal(hands.wear(shield, 'R'), false)
  walker.update(hands.kneelTime)
  assert.equal([...ground][0].instance, item.instance)
  assert.equal(hands.wear(item.instance, 'L'), false)
})

test('failed part allocation preserves the previous equipment and bag', () => {
  const { hands } = scene()
  const first = hands.inventory.add(PROPS.shield)
  const second = hands.inventory.add(PROPS.shield)
  hands.wear(first, 'L')
  hands.layer.createPart = () => { throw Error('allocation failed') }
  assert.throws(() => hands.wear(second, 'L'), /allocation failed/)
  assert.deepEqual([...hands.inventory.bag], [second])
  assert.equal(hands.inventory.at('L').instance, first)
})

for (const lead of ['L', 'R']) {
  test(`one two-hand instance with ${lead} leading throughout Rest, drop and pickup`, () => {
    const { hands, actor, ground, walker, item } = scene()
    const other = lead === 'R' ? 'L' : 'R'
    hands.meshes.greatsword = {}
    hands.layer.createPart = (_, options) => ({ ...options, destroy() {} })
    const inventory = hands.inventory
    const first = inventory.add(PROPS.shield)
    const second = inventory.add(PROPS.shield)
    const both = inventory.add(PROPS.greatsword)
    hands.wear(first, 'R')
    hands.wear(second, 'L')
    assert.ok(hands.wear(both, lead))
    assert.equal(inventory.bag.size, 2)
    assert.equal(inventory.at(lead), inventory.at(other))
    assert.equal(hands.freeHand(item), undefined)
    assert.equal(hands.pickUp(item), false)
    assert.equal(actor.attachments.length, 1)
    const [part] = actor.attachments
    assert.ok(walker.rest())
    walker.update(motions['lie-down'].seconds + 1.5)
    assert.equal(walker.action, 'sleep')
    assert.equal(hands.stow(other), false)
    walker.wake()
    walker.update(motions.rise.seconds + 1.5)
    assert.equal(walker.action, null)
    assert.deepEqual(actor.attachments, [part])
    actor.position = [3, 0, 0]
    assert.ok(hands.putDown(other))
    walker.update(hands.kneelTime)
    const dropped = [...ground].find((entry) => entry.instance === both)
    assert.ok(dropped)
    assert.equal(inventory.slots.size, 0)
    hands.wear(first, lead)
    assert.equal(hands.pickUp(dropped), false)
    hands.stow(lead)
    assert.ok(hands.pickUp(dropped, other))
    for (let frame = 0; frame < 300 && !walker.action; frame++) walker.update(1 / 60)
    walker.update(hands.kneelTime)
    assert.equal(inventory.at(lead).side, other)
    assert.equal(inventory.at(lead).instance, both)
    assert.deepEqual(actor.attachments, [part])
    assert.ok(hands.wear(first, lead))
    assert.equal(hands.held(other), undefined)
    assert.ok(inventory.bag.has(both))
  })
}
