// Touch: tap to walk there, drag for a stick under the thumb, pinch to zoom.

const REACH = 56 // pixels from the middle of the stick to its edge
const TAP = { pixels: 12, milliseconds: 260 }

export function attachTouch(surface, { report, send }) {
  const fingers = new Map()
  const stick = document.createElement('div')
  stick.className = 'stick'
  stick.hidden = true
  stick.append(document.createElement('i'))
  document.body.append(stick)
  let steer = null
  let apart = 0

  const spread = () => {
    const [a, b] = fingers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  surface.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch') return
    report('touch')
    surface.setPointerCapture(event.pointerId)
    fingers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      since: event.timeStamp,
    })
    if (fingers.size === 2) {
      for (const finger of fingers.values()) finger.pinched = true
      apart = spread()
      release()
    }
  })
  surface.addEventListener('pointermove', (event) => {
    const finger = fingers.get(event.pointerId)
    if (!finger) return
    Object.assign(finger, { x: event.clientX, y: event.clientY })
    if (fingers.size === 2) {
      send('zoom', apart / spread())
      apart = spread()
      return
    }
    const [dx, dy] = [finger.x - finger.startX, finger.y - finger.startY]
    const length = Math.hypot(dx, dy)
    if (length < TAP.pixels && stick.hidden) return
    const scale = Math.min(1, length / REACH) / Math.max(1, length)
    steer = [dx * scale, -dy * scale]
    stick.hidden = false
    stick.style.translate = `${finger.startX}px ${finger.startY}px`
    stick.firstChild.style.translate = `${steer[0] * REACH}px ${-steer[1] * REACH}px`
  })
  const release = () => {
    steer = null
    stick.hidden = true
  }
  const lift = (event) => {
    const finger = fingers.get(event.pointerId)
    if (!finger) return
    const still = stick.hidden && fingers.size === 1 &&
      Math.hypot(finger.x - finger.startX, finger.y - finger.startY) < TAP.pixels
    fingers.delete(event.pointerId)
    release()
    if (!still || event.type !== 'pointerup' || finger.pinched) return
    const point = { x: event.offsetX, y: event.offsetY }
    if (event.timeStamp - finger.since < TAP.milliseconds) send('walk', point)
    else send('actions', { ...point, left: event.clientX, top: event.clientY })
  }
  surface.addEventListener('pointerup', lift)
  surface.addEventListener('pointercancel', lift)
  return () => steer
}
