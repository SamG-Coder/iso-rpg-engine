// Mouse, touch and keyboard for the test scene.

const PAN_SPEED = 0.7 // screen heights per second
const ZOOM = { min: 14, max: 52 } // metres of view height
const KEYS = { w: [0, 1], a: [-1, 0], s: [0, -1], d: [1, 0] }

export function attachControls(engine, canvas, actions) {
  const { camera } = engine
  const held = new Set()
  let zoomTarget = camera.viewHeight

  canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture(event.pointerId))
  canvas.addEventListener('pointermove', (event) => {
    if (event.buttons & 1) {
      const metres = camera.viewHeight / canvas.clientHeight
      camera.pan(-event.movementX * metres, event.movementY * metres)
    }
    actions.point(event.offsetX, event.offsetY)
  })
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      zoomTarget = Math.min(ZOOM.max, Math.max(ZOOM.min, zoomTarget * Math.exp(event.deltaY * 0.001)))
    },
    { passive: false },
  )
  window.addEventListener('keydown', ({ key, repeat, target }) => {
    if (target instanceof HTMLInputElement && key.startsWith('Arrow')) return
    const name = key.toLowerCase()
    held.add(name)
    if (!repeat) actions.keys[name]?.()
  })
  window.addEventListener('keyup', ({ key }) => held.delete(key.toLowerCase()))
  window.addEventListener('blur', () => held.clear())

  // Call once per frame.
  return (seconds) => {
    const distance = PAN_SPEED * camera.viewHeight * seconds
    for (const [key, [right, up]] of Object.entries(KEYS))
      if (held.has(key)) camera.pan(right * distance, up * distance)
    const gap = zoomTarget - camera.viewHeight
    camera.viewHeight = Math.abs(gap) < 0.02 ? zoomTarget : camera.viewHeight + gap * Math.min(1, seconds * 12)
  }
}
