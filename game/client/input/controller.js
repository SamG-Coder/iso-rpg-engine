// Controller: left stick walks, and pressed it changes between walking and running. Right stick zooms,
// shoulders turn the camera, buttons open pages.

const DEAD_ZONE = 0.16
const BUTTONS = {
  1: ['back'],
  2: ['lantern'],
  3: ['page', 'character'],
  4: ['turn', -1],
  5: ['turn', 1],
  6: ['switchHand'],
  8: ['page', 'map'],
  9: ['page', 'menu'],
  10: ['pace'],
  11: ['interact'],
  0: ['confirm'],
  12: ['focus', -1],
  13: ['focus', 1],
  14: ['change', -1],
  15: ['change', 1],
}

const FLICK = 0.6 // how far the stick has to go to count as one step in a menu

export function readController({ report, send }) {
  let before = []
  let flicked = false
  return (seconds) => {
    const pad = navigator.getGamepads?.().find((item) => item?.connected && item.mapping === 'standard')
    if (!pad) return null
    const pressed = pad.buttons.map((button) => button.pressed)
    pressed.forEach((down, i) => {
      if (!down || before[i]) return
      report('controller')
      if (BUTTONS[i]) send(...BUTTONS[i])
    })
    before = pressed
    const [x, y, , look = 0] = pad.axes
    if (Math.abs(look) > DEAD_ZONE) send('zoom', Math.exp(look * seconds * 1.6))
    const push = Math.hypot(x, y)
    if (push > FLICK && !flicked)
      send(...(Math.abs(y) > Math.abs(x) ? ['focus', Math.sign(y)] : ['change', Math.sign(x)]))
    flicked = push > (flicked ? FLICK / 2 : FLICK)
    if (push < DEAD_ZONE) return null
    report('controller')
    const strength = Math.min(1, (push - DEAD_ZONE) / (0.95 - DEAD_ZONE)) / push
    return [x * strength, -y * strength]
  }
}
