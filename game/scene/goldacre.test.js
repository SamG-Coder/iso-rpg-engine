import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Matrix4 } from 'three'
import { viewBasis } from '../../engine/camera.js'
import { CHUNK } from '../../engine/chunk.js'
import { loadModel } from '../../engine/model.js'
import { RigidBatch } from '../../engine/rigid.js'
import { Walker } from '../characters/walker.js'
import { atGoldacre, behindBuilding, FORUM, gardens, GRADE, wallDistance } from './goldacre.js'
import { Land } from './land.js'
import { heightAt } from './map.js'
import { Planter } from './planter.js'
import { resourceAt } from './resources.js'
import { roadDistance, ROAD_WIDTH } from './roads.js'

const land = new Land(() => ({ covers: () => true, height: () => GRADE, groundHeight: () => GRADE }))

function checkRoundTrip(a, b) {
  for (const [start, goal] of [[a, b], [b, a]]) {
    assert.equal(land.lineCost(start, goal), Infinity)
    const path = land.findPath(start, goal)
    assert.deepEqual(path.at(-1), goal)
    let previous = start
    for (const corner of path) {
      assert.ok(Number.isFinite(land.lineCost(previous, corner)))
      previous = corner
    }
  }
}

test('the cross streets connect all four gates and the two ends of the highway', () => {
  for (const sign of [-1, 1]) {
    const highway = atGoldacre(73 * sign, 0)
    assert.ok(roadDistance(...highway) < ROAD_WIDTH)
    for (const end of [highway, atGoldacre(0, 63 * sign)]) {
      assert.equal(heightAt(...end), GRADE)
      assert.ok(Number.isFinite(land.lineCost(FORUM, end)))
    }
    assert.equal(land.lineCost(FORUM, atGoldacre(73 * sign, 12)), Infinity)
    assert.equal(land.lineCost(FORUM, atGoldacre(13, 63 * sign)), Infinity)
  }
})

test('routes between a city corner and the fields can detour through a gate', () => {
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const corner = atGoldacre(66 * x, 56 * z)
      const field = atGoldacre(69 * x, 70 * z)
      checkRoundTrip(corner, field)
    }
  }
})

test('the hero can walk between the stalls, around the fountain and along the portico', () => {
  for (const [u, v] of [[-20, 7], [12, -5.8], [-16, -15], [51, -9.5]]) {
    const point = atGoldacre(u, v)
    assert.ok(!land.isFree(...point))
    assert.ok(land.isFree(...land.nearestFree(...point)))
  }
  const start = atGoldacre(7, -5.8)
  const end = atGoldacre(17, -5.8)
  const route = land.findPath(start, end)
  assert.ok(route.length > 1)
  assert.deepEqual(route.at(-1), end)
  for (const [a, b] of [[[-23, 3], [-23, 24]], [[7, -11.5], [24, -11.5]]]) {
    assert.ok(Number.isFinite(land.lineCost(atGoldacre(...a), atGoldacre(...b))))
  }
})

test('the walker clears the temple corners and the narrow passages between columns', () => {
  const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))
  for (const [from, to] of [[[-30, 25], [30, -11]], [[-27, -11], [15, -27]], [[9, -15], [27, 1]]]) {
    const [x, z] = atGoldacre(...from)
    const goal = atGoldacre(...to)
    const actor = { position: [x, GRADE, z], heading: 0, afloat: 0 }
    const walker = new Walker(actor, motions, land)
    walker.path = land.findPath([x, z], goal)
    for (let i = 0; i < 60 * 40 && walker.path.length; i++) walker.update(1 / 60)
    assert.ok(Math.hypot(actor.position[0] - goal[0], actor.position[2] - goal[1]) < 0.13)
  }
})

test('a click around a courtyard corner works in either direction through the 70 cm alley', () => {
  const alley = atGoldacre(-62.8, -46.7)
  const street = atGoldacre(-65.8, -49.8)
  checkRoundTrip(alley, street)
})

test('only trees outside the raised planters offer gathering actions', () => {
  const { toEye } = viewBasis(1)
  function pick({ species, x, y, z, scale }) {
    const chunk = {
      i: Math.floor(x / CHUNK), j: Math.floor(z / CHUNK),
      draws: [{ species: 0, first: 0, count: 1 }],
      instances: new Float32Array([x, y, z, scale, 0, 0, 0, 0]),
    }
    const world = { chunks: [chunk], species: [{ name: species }] }
    return resourceAt(world, [x - 2 * toEye[0], GRADE, z - 2 * toEye[2]], toEye)
  }
  const [x, z] = atGoldacre(82, 12)
  for (const tree of gardens) {
    assert.equal(pick(tree), undefined)
    assert.equal(pick({ ...tree, x, y: GRADE, z })?.kind, 'tree')
  }
})

test('visible basins keep water active on dry land, even when the visible list is unchanged', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => new Response(readFileSync(url)))
  const { meshes } = await loadModel(new URL('../assets/city/goldacre.glb', import.meta.url))
  const batch = new RigidBatch({ createBindGroup() {} }, { getBindGroupLayout() {} })
  batch.place = () => {}
  const camera = { ...viewBasis(0), focus: [0, 0, 0] }
  batch.placeStatic(meshes.Forum, [new Matrix4()])
  batch.placeStatic(meshes.Nymphaeum, [new Matrix4().makeTranslation(20, 0, 0)])
  batch.placeStatic(meshes.Natatio, [new Matrix4().makeTranslation(50, 0, 0)])
  for (const x of [20, 50]) {
    camera.focus = [x, 0, 0]
    assert.equal(batch.cull(camera, 6, 5), true)
    assert.equal(batch.cull(camera, 6, 5), true)
    camera.focus = [0, 0, 0]
    assert.equal(batch.cull(camera, 6, 5), false)
  }
})

test('the camera opens up behind a wall and crops stay outside the city', () => {
  const [x, z] = atGoldacre(0, 59)
  assert.ok(behindBuilding([x, GRADE, z], viewBasis(1)))
  const planter = new Planter()
  const plants = planter.plants(8, 3)
  assert.ok(plants.length)
  for (const plant of plants) {
    assert.ok(wallDistance(plant.x, plant.z) > 0 || ['cypress', 'olive'].includes(plant.species))
  }
})
