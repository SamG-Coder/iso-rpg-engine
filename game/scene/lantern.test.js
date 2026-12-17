import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Walker } from '../characters/walker.js'
import { Land } from './land.js'
import { lanternFor } from './lantern.js'

const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))

test('the lantern follows the hero through turns and resumes after rest and swimming', () => {
  let depth = 0
  const land = new Land(() => ({ groundHeight: () => 0, height: () => depth, covers: () => true }))
  const actor = { position: [0, 0, 0], heading: 0, sizes: { legs: 1.1 } }
  const walker = new Walker(actor, motions, land)
  assert.equal(lanternFor(walker), null)
  walker.lantern = true
  walker.steer = [1, 0]
  for (let i = 0; i < 60; i++) walker.update(1 / 60)
  const { position: [x, y, z] } = lanternFor(walker)
  assert.ok(x > actor.position[0])
  assert.ok(Math.abs(z - actor.position[2]) < 0.001)
  assert.equal(y, actor.position[1] + 1.05 * actor.sizes.legs)

  assert.ok(walker.rest())
  assert.equal(lanternFor(walker), null)
  walker.update(motions['lie-down'].seconds)
  assert.equal(walker.action, 'sleep')
  assert.equal(lanternFor(walker), null)
  walker.wake()
  assert.equal(lanternFor(walker), null)
  walker.update(motions.rise.seconds)
  assert.ok(lanternFor(walker))

  depth = 2
  for (let i = 0; i < 60; i++) walker.update(1 / 60)
  assert.equal(lanternFor(walker), null)
  depth = 0
  for (let i = 0; i < 60; i++) walker.update(1 / 60)
  assert.ok(lanternFor(walker))
})
