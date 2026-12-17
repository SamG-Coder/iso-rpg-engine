// Pace, stamina and actions available on the ground.
import './hud.css'

const SAVED = 'pace' // where the choice is kept in this browser
const FIGURES = {
  run: 'M14.6 4.6a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM5.2 9.4l3.6-3 4 .5-2 5 3.6 2.9-1 5.6M10.8 11.9l-1.6 3.6-5 .7M12.8 6.9l2.2 3.3 3.5-.3',
  walk: 'M12.6 4.4a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM8.4 11l1-4 3-.6 1.6 3.4 2.6 1.2M12.2 6.6l-1 6 3 3.4 1.2 5.2M11.2 12.6l-1 4.4-2.8 4.2',
}

export class Hud {
  #notice

  // `walker` is told about every change.
  constructor(walker) {
    this.walker = walker
    this.button = document.createElement('button')
    this.button.className = 'pace'
    this.button.onclick = () => this.toggle()
    this.energy = document.createElement('button')
    this.energy.className = 'stamina'
    this.energy.innerHTML = `<span>Stamina</span><output></output>
      <meter min="0" max="1" aria-label="Stamina"></meter><strong></strong>`
    this.meter = this.energy.querySelector('meter')
    this.percent = this.energy.querySelector('output')
    this.prompt = this.energy.querySelector('strong')
    this.energy.onclick = () => this.#rest()
    this.menu = document.createElement('div')
    this.menu.className = 'ground-actions'
    this.menu.popover = 'auto'
    this.menu.innerHTML = `<strong>Choose action</strong>
      <button>Move here</button><button>Rest</button><button>Cancel</button>`
    const [move, rest, cancel] = this.menu.querySelectorAll('button')
    this.move = move
    this.rest = rest
    const hands = walker.actor.rig
    this.slots = []
    if (hands) {
      const defaults = [['R', 'sword'], ['L', 'shield']]
      for (const [side, name] of defaults) {
        const button = document.createElement('button')
        button.onclick = () => {
          this.dismiss()
          hands.equip(side, hands.held(side) ? null : name)
        }
        cancel.before(button)
        this.slots.push(() => {
          const held = hands.held(side)
          button.textContent = held ? 'Stow ' + held.mesh : 'Equip ' + name
          button.disabled = !!walker.action
        })
      }
      for (const [side] of defaults) {
        const drop = document.createElement('button')
        drop.onclick = () => {
          this.dismiss()
          if (!hands.putDown(side)) this.#blocked()
        }
        cancel.before(drop)
        this.slots.push(() => {
          const held = hands.held(side)
          drop.hidden = !held
          drop.textContent = held ? 'Put down ' + held.mesh + (side === 'L' ? ' · Left' : ' · Right') : ''
          if (held && hands.layer.groundFull) drop.textContent += ' (ground full)'
          drop.disabled = !!walker.action || hands.layer.groundFull
        })
      }
      const pickup = document.createElement('button')
      cancel.before(pickup)
      this.slots.push((item) => {
        pickup.hidden = !item
        if (!item) return
        const side = hands.freeHand(item)
        const blocked = hands.held('L') && hands.held('R') ? 'Hands full' : 'Out of reach'
        pickup.textContent = side ? 'Pick up ' + item.prop.mesh + (side === 'L' ? ' · Left' : ' · Right') : blocked
        pickup.disabled = !!walker.action || !side
        pickup.onclick = () => {
          this.dismiss()
          if (!hands.pickUp(item)) this.#blocked()
        }
      })
    }
    rest.onclick = () => this.#rest()
    cancel.onclick = () => this.dismiss()
    document.body.append(this.button, this.energy, this.menu)
    this.#show(read() !== 'walk')
    this.update()
  }

  choose({ left, top }, travel, item) {
    for (const refresh of this.slots) refresh(item)
    this.move.onclick = () => {
      this.dismiss()
      travel()
    }
    this.menu.showPopover()
    this.menu.style.left = Math.max(4, Math.min(left, innerWidth - this.menu.offsetWidth - 4)) + 'px'
    this.menu.style.top = Math.max(4, Math.min(top, innerHeight - this.menu.offsetHeight - 4)) + 'px'
    this.move.focus()
  }

  dismiss() {
    this.menu.hidePopover()
  }

  #rest() {
    this.dismiss()
    if (this.walker.action) this.walker.wake()
    else if (!this.walker.rest()) this.#blocked()
    this.update()
  }

  #blocked() {
    clearTimeout(this.#notice)
    this.#notice = setTimeout(() => {
      this.#notice = null
    }, 2500)
  }

  update() {
    const { action, stamina, running, exhausted } = this.walker
    if (this.meter.value !== stamina) this.meter.value = stamina
    const percent = Math.round(stamina * 100) + '%'
    if (this.percent.value !== percent) this.percent.value = percent
    let label = action === 'rise' ? 'Getting up' : action ? 'Wake up' : 'Rest'
    if (action === 'pickup') label = 'Picking up'
    if (action === 'put-down') label = 'Putting down'
    let text = label
    if (action === 'sleep') text = 'Sleeping · Wake up'
    else if (!action && this.#notice) text = 'Find clear, dry ground'
    else if (!action && running && exhausted) text = 'Winded · Rest'
    if (this.prompt.textContent === text) return
    this.prompt.textContent = text
    this.rest.textContent = label
    this.rest.disabled = this.energy.disabled = action === 'rise' || this.walker.handlingItem
    this.energy.title = action ? label : 'Rest where you stand to regain stamina faster'
  }

  toggle() {
    this.#show(!this.walker.running)
    try {
      localStorage.setItem(SAVED, this.walker.running ? 'run' : 'walk')
    } catch {
      // The choice then lasts until the page is closed.
    }
  }

  #show(running) {
    this.walker.running = running
    const name = running ? 'run' : 'walk'
    this.button.ariaPressed = String(running)
    this.button.title = this.button.ariaLabel = running ? 'Running. Press R to walk' : 'Walking. Press R to run'
    this.button.innerHTML = `<svg viewBox="0 0 22 22" aria-hidden="true"><path d="${FIGURES[name]}"/></svg><span>${running ? 'Run' : 'Walk'}</span>`
  }
}

function read() {
  try {
    return localStorage.getItem(SAVED)
  } catch {
    return null
  }
}
