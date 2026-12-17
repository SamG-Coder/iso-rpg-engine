// Mouse: click to walk there, hold to walk toward the mouse, wheel to zoom.

const CLICK = 220 // milliseconds after which a press counts as holding

export function attachPointer(surface, { report, send }) {
  let held = null // where the mouse is while its button is down
  let since = 0
  const at = (event) => ({ x: event.offsetX, y: event.offsetY })
  const isMouse = (event) => event.pointerType === 'mouse' || event.pointerType === 'pen'

  surface.addEventListener('pointerdown', (event) => {
    if (!isMouse(event) || event.button !== 0) return
    report('mouse')
    held = at(event)
    since = performance.now()
    surface.setPointerCapture(event.pointerId)
    send('walk', held)
  })
  surface.addEventListener('pointermove', (event) => {
    if (!isMouse(event)) return
    if (Math.abs(event.movementX) + Math.abs(event.movementY) > 2) report('mouse')
    send('hover', at(event))
    if (held) held = at(event)
  })
  const release = () => (held = null)
  surface.addEventListener('pointerup', release)
  surface.addEventListener('pointercancel', release)
  surface.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    release()
    send('actions', { ...at(event), left: event.clientX, top: event.clientY })
  })
  surface.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      send('zoom', Math.exp(event.deltaY * 0.001))
    },
    { passive: false },
  )
  return () => (held && performance.now() - since > CLICK ? held : null)
}
