// Pace, stamina and actions available on the ground.
import { itemName, SIDES } from '../../characters/inventory.js'
import './hud.css'

const SAVED = 'pace' // where the choice is kept in this browser

export class Hud {
  #notice
  #noticeTimer

  // `walker` is told about every change.
  constructor(walker, sparring, harvest, daylight) {
    this.walker = walker
    this.daylight = daylight
    this.harvest = harvest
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
      <button>Move here</button><button>Rest</button><button>Light torch</button><button>Cancel</button>`
    const [move, rest, torch, cancel] = this.menu.querySelectorAll('button')
    this.move = move
    this.rest = rest
    this.torch = torch
    this.cancel = cancel
    torch.onclick = () => this.toggleTorch()
    const hands = walker.actor.rig
    this.slots = []
    if (sparring) {
      const spar = document.createElement('button')
      move.before(spar)
      this.slots.push((item, npc) => {
        spar.hidden = !npc
        if (!npc) return
        spar.textContent = 'Spar with ' + npc.name
        spar.disabled = !!walker.action || !!sparring.target
        spar.onclick = () => {
          this.dismiss()
          if (!sparring.start(npc)) this.#blocked()
        }
      })
    }
    if (hands) {
      for (const side of SIDES) {
        const drop = document.createElement('button')
        drop.onclick = () => {
          this.dismiss()
          if (!hands.putDown(side)) this.#blocked()
        }
        cancel.before(drop)
        this.slots.push(() => {
          const held = hands.inventory.slots.get(side)?.prop
          drop.hidden = !held
          drop.textContent = held ? 'Put down ' + itemName(held) : ''
          if (held && hands.inventory.slots.size === 2 && hands.held('L') === hands.held('R'))
            drop.textContent += side === 'L' ? ' · Left' : ' · Right'
          if (held && hands.layer.groundFull) drop.textContent += ' (ground full)'
          drop.disabled = !!walker.action || hands.layer.groundFull
        })
      }
      const pickup = document.createElement('button')
      move.before(pickup)
      this.slots.push((item) => {
        pickup.hidden = !item
        if (!item) return
        const side = hands.freeHand(item)
        pickup.disabled = !side || !!walker.action
        if (!side) {
          pickup.textContent = SIDES.every((key) => hands.held(key)) ? 'Hands full' : 'Out of reach'
          if (item.prop.twoHanded && hands.inventory.slots.size) pickup.textContent = 'Needs both hands'
          return
        }
        pickup.textContent = 'Pick up ' + itemName(item.prop)
        pickup.onclick = () => {
          this.dismiss()
          if (!hands.pickUp(item, side)) this.#blocked()
        }
      })
    }
    rest.onclick = () => this.#rest()
    cancel.onclick = () => this.dismiss()
    this.bar = document.createElement('div')
    this.bar.className = 'action-bar'
    this.bar.append(this.button, this.energy)
    document.body.append(this.bar, this.menu)
    this.#show(read() !== 'walk')
    this.update()
  }

  choose({ left, top }, travel, item, npc, source) {
    this.pit = source?.kind === 'firepit' ? source : null
    this.lit = !!this.pit?.fuel
    this.rest.hidden = !!this.pit && !this.walker.action
    this.move.hidden = !!this.pit
    this.torch.hidden = source?.kind !== 'site' && !this.pit
    if (!this.torch.hidden) {
      const { label, reason } = this.walker.actor.rig.torchChoice()
      this.torch.textContent = reason ? label + ' · ' + reason : label
      this.torch.disabled = !!reason
    }
    this.menu.querySelector('strong').textContent = npc?.name ?? source?.name ?? 'Choose action'
    this.#fuel()
    for (const old of this.menu.querySelectorAll('.harvest')) old.remove()
    if (source) {
      for (const choice of this.harvest.choices(source)) {
        const button = document.createElement('button')
        button.className = 'harvest'
        button.textContent = choice.label + (choice.reason ? ' · ' + choice.reason : '')
        button.disabled = !!(choice.reason || this.walker.action || this.walker.sparring)
        button.onclick = () => {
          this.dismiss()
          if (!choice.start()) this.#blocked()
        }
        this.move.before(button)
      }
    }
    for (const refresh of this.slots) refresh(item, npc)
    this.move.onclick = () => {
      this.dismiss()
      travel()
    }
    this.menu.showPopover()
    this.menu.style.left = Math.max(4, Math.min(left, innerWidth - this.menu.offsetWidth - 4)) + 'px'
    this.menu.style.top = Math.max(4, Math.min(top, innerHeight - this.menu.offsetHeight - 4)) + 'px'
    this.focus(0)
  }

  get open() {
    return this.menu.matches(':popover-open')
  }

  focus(step) {
    if (!this.open) return
    const buttons = [...this.menu.querySelectorAll('button:enabled:not([hidden])')]
    const index = step ? buttons.indexOf(document.activeElement) + step : 0
    buttons[(index + buttons.length) % buttons.length]?.focus()
  }

  confirm(event) {
    if (!this.open) return
    event.preventDefault()
    this.menu.querySelector('button:focus')?.click()
  }

  #fuel() {
    if (!this.pit) return
    const minutes = Math.ceil(this.pit.fuel)
    const time = Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm'
    const title = this.menu.querySelector('strong')
    const label = minutes ? 'Campfire · ' + time : 'Stone firepit'
    if (title.textContent !== label) title.textContent = label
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

  #blocked(message = 'Find clear, dry ground') {
    clearTimeout(this.#noticeTimer)
    this.#notice = message
    this.#noticeTimer = setTimeout(() => {
      this.#notice = null
    }, 2500)
  }

  update() {
    const { action, stamina, running, exhausted } = this.walker
    if (this.pit && this.open) {
      if (this.lit !== !!this.pit.fuel || this.rest.hidden !== !action) {
        // A fire can go out or the hero can wake while choosing. Keep Confirm
        // on the same action, or Cancel if that action is no longer available.
        const selected = document.activeElement?.textContent
        const bounds = this.menu.getBoundingClientRect()
        this.dismiss()
        this.choose(bounds, null, null, null, this.pit)
        const buttons = [...this.menu.querySelectorAll('button:enabled:not([hidden])')]
        const target = buttons.find((button) => button.textContent === selected) ?? this.cancel
        target.focus()
      } else this.#fuel()
    }
    if (this.meter.value !== stamina) this.meter.value = stamina
    const percent = Math.round(stamina * 100) + '%'
    if (this.percent.value !== percent) this.percent.value = percent
    let label = action === 'rise' ? 'Getting up' : action ? 'Wake up' : 'Rest'
    if (action === 'pickup') label = 'Picking up'
    if (action === 'put-down') label = 'Putting down'
    if (this.walker.work) label = this.walker.work.label
    let text = label
    if (action === 'sleep') {
      const warmth = this.walker.camp?.pit.fuel ? 'Warm · ' : ''
      text = warmth + this.daylight.time + ' · Wake up'
    } else if (!action && this.#notice) text = this.#notice
    else if (!action && running && exhausted) text = 'Winded · Rest'
    if (this.prompt.textContent === text) return
    this.prompt.textContent = text
    this.rest.textContent = label
    this.rest.disabled = this.energy.disabled = action === 'rise' || this.walker.handlingItem || !!this.walker.work
    this.energy.title = action ? label : 'Rest where you stand to regain stamina faster'
  }

  toggleTorch() {
    const choice = this.walker.actor.rig.torchChoice()
    if (choice.reason) return this.#blocked(choice.reason)
    if (this.open) this.dismiss()
    choice.start()
    this.#notice = null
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
    this.button.ariaPressed = String(running)
    this.button.title = this.button.ariaLabel = running ? 'Running. Press R to walk' : 'Walking. Press R to run'
    this.button.textContent = running ? 'Run' : 'Walk'
  }
}

function read() {
  try {
    return localStorage.getItem(SAVED)
  } catch {
    return null
  }
}
