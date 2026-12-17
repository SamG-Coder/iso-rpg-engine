import { inBounds } from '../../scene/land.js'
import { PLACES } from '../../scene/places.js'
import './starting.css'

const areas = ['garden', 'goldacre', 'forest']

export function coordinates(search) {
  const fields = new URLSearchParams(search).get('at')?.split(',')
  if (fields?.length !== 2 || fields.some((field) => !field.trim())) return null
  const point = fields.map(Number)
  return inBounds(...point) ? point : null
}

// Pick a place before preparing the world so only one set of chunks is needed.
export function chooseArea(input) {
  const root = document.createElement('main')
  root.className = 'starting'
  const title = document.createElement('h1')
  title.textContent = 'Choose a starting area'
  const row = document.createElement('div')
  root.append(title, row)
  document.body.append(root)
  return new Promise((resolve) => {
    const controls = new AbortController()
    const { signal } = controls
    const buttons = areas.map((key) => {
      const area = PLACES[key]
      const button = document.createElement('button')
      button.dataset.area = key
      button.textContent = area.title
      button.onclick = () => {
        controls.abort()
        root.remove()
        resolve(area)
      }
      row.append(button)
      return button
    })
    const move = (step) => {
      const index = buttons.indexOf(document.activeElement)
      buttons[(index + step + buttons.length) % buttons.length].focus()
    }
    root.onkeydown = (event) => {
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key]
      if (!step) return
      event.preventDefault()
      event.stopPropagation()
      move(step)
    }
    for (const action of ['focus', 'change']) {
      input.addEventListener(action, ({ detail }) => move(detail), { signal })
    }
    input.addEventListener('confirm', (event) => {
      event.preventDefault()
      const selected = buttons.find((button) => button === document.activeElement) ?? buttons[0]
      selected.click()
    }, { signal })
    buttons[0].focus()
  })
}
