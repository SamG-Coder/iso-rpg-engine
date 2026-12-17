import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compose, loadModel } from '../../engine/model.js'
import { Land } from '../scene/land.js'
import { WADE } from '../scene/walking.js'
import { Hands } from './hands.js'
import { Walker } from './walker.js'

const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))

function shoreline(groundHeight, scale = 1) {
  const world = { groundHeight, height: () => 0, covers: () => true }
  const land = new Land(() => world)
  const actor = { position: [0, groundHeight(0, 0), 0], heading: 0, sizes: { legs: scale }, afloat: 0 }
  const walker = new Walker(actor, motions, land)
  const weight = (name) => actor.motion.find(({ clip }) => clip === name)?.weight ?? 0
  const advance = (frames) => {
    for (let i = 0; i < frames; i++) {
      const before = actor.afloat
      walker.update(1 / 60)
      assert.ok(Math.abs(actor.afloat - before) < 0.032)
      assert.ok(actor.motion.every(({ weight }) => weight >= 0))
      assert.ok(Math.abs(actor.motion.reduce((sum, layer) => sum + layer.weight, 0) - 1) < 1e-6)
    }
  }
  return { walker, land, actor, weight, advance }
}

test('waist height scales with the legs and a small change of depth cannot toggle swimming', () => {
  for (const scale of [0.93, 1, 1.07]) {
    let depth = WADE * scale
    const { actor, advance, weight } = shoreline(() => -depth, scale)
    advance(60)
    assert.equal(actor.afloat, 0)
    depth += 0.01
    advance(60)
    assert.equal(actor.afloat, 1)
    depth -= 0.04
    advance(60)
    assert.equal(weight('tread'), 1)
    depth -= 0.07
    advance(60)
    assert.equal(actor.afloat, 0)
    assert.equal(weight('idle'), 1)
  }
})

test('a mid-launch reversal and a second push-off keep the current tuck', () => {
  let depth = 1
  const { actor, advance, weight } = shoreline(() => -depth)
  advance(26)
  const first = actor.afloat
  assert.ok(first > 0.35 && first < 0.6)
  depth = 0.84
  advance(10)
  assert.ok(actor.afloat > 0 && actor.afloat < first)
  depth = 1
  advance(50)
  assert.equal(weight('tread'), 1)
})

test('turning back during the launch limits the arc of the reaching arms', () => {
  const { actor, walker, advance } = shoreline(() => -1)
  walker.steer = [0, 1]
  advance(21)
  walker.steer = [0, -1]
  for (let i = 0; i < 60; i++) {
    const before = actor.heading
    advance(1)
    assert.ok(Math.abs(actor.heading - before) < 0.08)
  }
  assert.ok(Math.abs(actor.heading) > 2.7)
})

test('a click within the arrival radius still crosses the entry and exit depths', () => {
  const { actor, walker, land, advance } = shoreline((x, z) => -0.92 - z * 0.5)
  walker.path = land.findPath([0, 0], [0, 0.08])
  advance(90)
  assert.equal(actor.afloat, 1)
  assert.ok(actor.position[2] <= 0.08)
  walker.path = land.findPath([0, actor.position[2]], [0, -0.11])
  advance(120)
  assert.equal(actor.afloat, 0)
  assert.ok(actor.position[2] >= -0.11)
  assert.equal(walker.path.length, 0)
})

test('releasing the stick glides into tread but an explicit stop cancels the glide', () => {
  const { actor, walker, advance, weight } = shoreline(() => -2)
  walker.steer = [0, 1]
  advance(120)
  const z = actor.position[2]
  walker.steer = null
  advance(90)
  assert.ok(actor.position[2] > z && actor.position[2] < z + 0.15)
  assert.ok(weight('tread-deep') > 0.99)
  walker.steer = [0, 1]
  advance(60)
  walker.stop()
  const stopped = actor.position[2]
  advance(90)
  assert.equal(actor.position[2], stopped)
})

test('both ankles stay planted in world space on a sloping bank during launch and rise', async (t) => {
  const model = new URL('../assets/hero/human.glb', import.meta.url)
  t.mock.method(globalThis, 'fetch', async () => new Response(readFileSync(model)))
  const { skeleton } = await loadModel(model)
  const { actor, walker, advance } = shoreline((x) => -0.46 + 0.47 * Math.abs(x - 3.5) - 0.47 * 3.5)
  actor.skeleton = skeleton
  actor.heading = Math.PI / 2
  const rig = new Hands(walker)
  const place = new Float32Array(16)
  walker.steer = [1, 0]
  let previous
  let plants = 0
  for (let i = 0; i < 615; i++) {
    advance(1)
    compose(place, 0, actor.position, 0, [0, Math.sin(actor.heading / 2), 0, Math.cos(actor.heading / 2)], 0)
    skeleton.pose(actor.motion, place, undefined, rig)
    assert.ok(skeleton.world.every(Number.isFinite))
    if (walker.plant?.weight !== 1) {
      previous = null
      continue
    }
    const ankles = ['foot.L', 'foot.R'].flatMap((name) => {
      const start = skeleton.names.indexOf(name) * 16 + 12
      return [...skeleton.world.slice(start, start + 3)]
    })
    if (!previous) {
      plants++
      previous = ankles
    }
    assert.ok(ankles.every((value, j) => Math.abs(value - previous[j]) < 0.005))
  }
  assert.equal(plants, 2)
})

test('a route crosses a submerged ledge, stops in deep water and returns by steering', () => {
  const { actor, walker, land, advance, weight } = shoreline((x, z) => (z > 3 ? -8 : -Math.max(0, z * 0.5)))
  assert.equal(land.isFirm(0, 4), false)
  assert.equal(land.isFree(0, 4), true)
  walker.path = land.findPath([0, 0], [0, 6])
  assert.deepEqual(walker.path.at(-1), [0, 6])
  advance(300)
  assert.ok(weight('swim') > 0.99)
  advance(240)
  assert.ok(weight('tread-deep') > 0.99)
  assert.ok(Math.abs(actor.position[1] + WADE) < 1e-6)
  assert.equal(actor.position[1] + actor.bedOffset, -8)
  assert.equal(walker.rest(), false)
  walker.steer = [0, -1]
  advance(420)
  assert.ok(actor.position[2] < 0)
  assert.equal(actor.position[1], 0)
  assert.equal(actor.afloat, 0)
})
