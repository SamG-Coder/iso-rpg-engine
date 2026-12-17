import assert from 'node:assert/strict'
import test from 'node:test'
import { readController } from './controller.js'

test('confirming a menu choice consumes the held stick until it returns to centre', (t) => {
  const confirm = { pressed: false }
  const pad = { connected: true, mapping: 'standard', axes: [0, 1], buttons: [confirm] }
  navigator.getGamepads = () => [pad]
  t.after(() => delete navigator.getGamepads)
  const events = new EventTarget()
  const poll = readController({
    report() {},
    send: (name) => events.dispatchEvent(new Event(name, { cancelable: true })),
  })
  let steps = 0
  events.addEventListener('focus', () => steps++)
  events.addEventListener('confirm', (event) => event.preventDefault(), { once: true })
  poll(1 / 60)
  assert.equal(steps, 1)
  confirm.pressed = true
  assert.equal(poll(1 / 60), null)
  confirm.pressed = false
  for (const y of [1, 0.2, 0.8, 0.1]) {
    pad.axes[1] = y
    assert.equal(poll(1 / 60), null)
  }
  assert.equal(steps, 1)
  pad.axes[1] = 1
  confirm.pressed = true
  assert.deepEqual(poll(1 / 60), [0, -1])
  assert.equal(steps, 2)
})
