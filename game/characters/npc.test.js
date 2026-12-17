import assert from 'node:assert/strict'
import test from 'node:test'
import { Npc, patrolNear } from './npc.js'
import { Walker } from './walker.js'

const land = {
  isFree: () => true,
  height: () => 0,
  depth: () => 0,
  slide: (_, goal) => goal,
  lineCost: ([x, z], [a, b]) => Math.hypot(a - x, b - z),
}
const motions = { idle: { seconds: 1 }, walk: { seconds: 1, speed: 1.7 }, run: { seconds: 1, speed: 4.6 } }

test('a patrol pauses for interaction and suspends beyond the active area', () => {
  const hero = { position: [0, 0, 0] }
  const route = patrolNear(land, hero.position)
  const walker = new Walker({ heading: 0 }, motions, land)
  const npc = new Npc('Edith', walker, route)
  const initial = npc.actor.position
  for (let i = 0; i < 275; i++) npc.update(1 / 60, hero, false)
  assert.notDeepEqual(npc.actor.position, initial)
  const stopped = npc.actor.position
  for (let i = 0; i < 300; i++) npc.update(1 / 60, hero, true)
  assert.deepEqual(npc.actor.position, stopped)
  hero.position = [100, 0, 0]
  npc.update(5, hero, false)
  assert.ok(npc.actor.hidden)
  assert.deepEqual(npc.actor.position, stopped)
  hero.position = [0, 0, 0]
  npc.update(0.1, hero, false)
  assert.equal(npc.actor.hidden, false)
})

test('a blocked spawn avoids placing an NPC in water or an obstacle', () => {
  assert.equal(patrolNear({ ...land, isFree: () => false }, [0, 0, 0]), undefined)
  assert.equal(patrolNear({ ...land, depth: () => 1 }, [0, 0, 0]), undefined)
})
