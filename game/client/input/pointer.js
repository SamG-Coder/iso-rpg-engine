// Mouse: click or hold to walk, wheel to zoom.

export function attachPointer(surface, { report, send }) {
  let held = false
  const at = (event) => ({ x: event.offsetX, y: event.offsetY })
  const isMouse = (event) => event.pointerType === 'mouse' || event.pointerType === 'pen'

  surface.addEventListener('pointerdown', (event) => {
    if (!isMouse(event) || event.button !== 0) return
    report('mouse')
    held = true
    surface.setPointerCapture(event.pointerId)
    send('walk', { ...at(event), first: true })
  })
  surface.addEventListener('pointermove', (event) => {
    if (!isMouse(event)) return
    if (Math.abs(event.movementX) + Math.abs(event.movementY) > 2) report('mouse')
    send('hover', at(event))
    if (held) send('walk', { ...at(event), first: false })
  })
  const release = () => (held = false)
  surface.addEventListener('pointerup', release)
  surface.addEventListener('pointercancel', release)
  surface.addEventListener('contextmenu', (event) => event.preventDefault())
  surface.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      send('zoom', Math.exp(event.deltaY * 0.001))
    },
    { passive: false },
  )
}
