import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { skyFor } from '../../engine/sky.js'
import { Walker } from '../characters/walker.js'
import { Daylight } from './daylight.js'

const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))

test('stationary light can settle while movement and sleep track each game minute', () => {
  const clock = new Daylight()
  for (let frame = 0; frame < 30 * 60 - 1; frame++) assert.equal(clock.advance(1 / 60), false)
  assert.equal(clock.advance(1 / 60), true)
  assert.equal(clock.time, '17:30')
  assert.equal(clock.advance(1, 0, true), true)
  assert.equal(clock.advance(1 / 24, 1 / 24), true)
  assert.equal(clock.time, '17:32')
  assert.equal(clock.advance(1), false)
  assert.equal(clock.time, '17:33')
})

test('the sun sets, passes midnight and rises before returning to the starting light', () => {
  const clock = new Daylight()
  const start = clock.sun
  assert.equal(clock.time, '17:00')
  assert.ok(start.elevation > 0)
  clock.advance(7, 7)
  assert.equal(clock.time, '19:48')
  assert.ok(clock.sun.elevation < start.elevation)
  clock.advance(11, 11)
  assert.equal(clock.time, '00:12')
  assert.ok(clock.sun.elevation < 0)
  const midnight = skyFor(clock.sun)
  assert.deepEqual(midnight.sun, [0, 0, 0])
  assert.ok(midnight.horizon[2] > midnight.horizon[0])
  clock.advance(12, 12)
  assert.equal(clock.time, '05:00')
  assert.equal(clock.sun.elevation, 0)
  const dawn = skyFor(clock.sun)
  assert.ok(midnight.zenith[1] * midnight.exposure < dawn.zenith[1] * dawn.exposure)
  clock.advance(30, 30)
  assert.deepEqual(clock.sun, start)
})

for (const hz of [10, 60, 144]) {
  test(`stationary sunlight moves gradually across midnight and sleep tracks the clock at ${hz} Hz`, () => {
    const clock = new Daylight()
    clock.advance(17, 17)
    assert.equal(clock.time, '23:48')
    const before = clock.light
    for (let i = 0; i < 12 * hz; i++) clock.advance(1 / hz)
    assert.equal(clock.time, '00:00')
    const midnight = clock.sun
    assert.ok(clock.light.azimuth < before.azimuth && clock.light.azimuth > midnight.azimuth)
    for (let i = 0; i < hz; i++) clock.advance(1 / hz)
    assert.deepEqual(clock.light, midnight)
    clock.advance(20, 20)
    assert.deepEqual(clock.light, clock.sun)
  })

  test(`only time asleep accelerates, including partial frames and movement wake at ${hz} Hz`, () => {
    const clock = new Daylight()
    const actor = { position: [0, 0, 0], heading: 0 }
    const walker = new Walker(actor, motions, { restSlope: () => [0, 0] })
    function tick(seconds) {
      walker.update(seconds)
      clock.advance(seconds, walker.sleepSeconds)
    }
    assert.ok(walker.rest())
    tick(0.5)
    walker.wake()
    tick(0.5)
    assert.equal(clock.time, '17:01')
    assert.ok(walker.rest())
    const descent = motions['lie-down'].seconds
    tick(descent - 0.025)
    tick(0.05)
    assert.ok(Math.abs(walker.sleepSeconds - 0.025) < 1e-9)
    for (let i = 0; i < 30 * hz; i++) tick(1 / hz)
    // Half a day after 17:01, plus the descent and the fraction asleep.
    assert.equal(clock.minute, 5 * 60 + 1 + Math.floor(descent + 0.025 * 24))
    const before = clock.minute
    walker.steer = [1, 0]
    for (let i = 0; i < hz; i++) tick(1 / hz)
    assert.equal(walker.action, 'rise')
    assert.equal(clock.minute, before + 1)
  })
}
