// Keyboard: WASD or arrows to walk, letters for the pages and the camera.

const WAYS = {
  w: [0, 1],
  a: [-1, 0],
  s: [0, -1],
  d: [1, 0],
  arrowup: [0, 1],
  arrowleft: [-1, 0],
  arrowdown: [0, -1],
  arrowright: [1, 0],
}
const ACTIONS = {
  q: ['turn', -1],
  e: ['turn', 1],
  m: ['page', 'map'],
  i: ['page', 'character'],
  c: ['page', 'character'],
  escape: ['page', 'menu'],
  l: ['lantern'],
  r: ['pace'],
}

export function attachKeyboard({ report, send }) {
  const held = new Set()
  addEventListener('keydown', ({ key, repeat, ctrlKey, metaKey, target }) => {
    if (repeat || ctrlKey || metaKey || target instanceof HTMLInputElement || target instanceof HTMLSelectElement)
      return
    const name = key.toLowerCase()
    held.add(name)
    if (name in WAYS) report('mouse')
    if (ACTIONS[name]) send(...ACTIONS[name])
  })
  addEventListener('keyup', ({ key }) => held.delete(key.toLowerCase()))
  addEventListener('blur', () => held.clear())
  return () => {
    const ways = [...held].filter((key) => key in WAYS).map((key) => WAYS[key])
    if (!ways.length) return null
    const [x, y] = ways.reduce(([ax, ay], [bx, by]) => [ax + bx, ay + by], [0, 0])
    const length = Math.hypot(x, y)
    return length ? [x / length, y / length] : null
  }
}
