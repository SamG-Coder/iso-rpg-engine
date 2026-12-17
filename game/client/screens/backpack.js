import { itemName, SIDES } from '../../characters/inventory.js'
import './backpack.css'

const hand = { L: 'Left', R: 'Right' }

function button(label, action) {
  const node = document.createElement('button')
  node.textContent = label
  node.onclick = action
  return node
}

export class Backpack {
  #selected
  #revision
  #busy

  constructor(hands) {
    this.hands = hands
    this.toggle = button('Bag')
    this.toggle.className = 'bag-toggle'
    this.toggle.title = 'Inventory (I)'
    this.toggle.ariaLabel = 'Inventory'
    this.panel = document.createElement('section')
    this.panel.className = 'backpack'
    this.panel.popover = 'auto'
    this.toggle.popoverTargetElement = this.panel
    this.panel.ariaLabel = 'Inventory'
    this.panel.addEventListener('beforetoggle', ({ newState }) => {
      this.toggle.ariaExpanded = String(newState === 'open')
      if (newState === 'open') this.render()
    })
    document.body.append(this.toggle, this.panel)
  }

  update() {
    if (!this.panel.matches(':popover-open')) return
    const { inventory, walker } = this.hands
    if (inventory.revision !== this.#revision || walker.action !== this.#busy) this.render()
  }

  render() {
    const { inventory, walker } = this.hands
    this.#revision = inventory.revision
    this.#busy = walker.action
    const { panel } = this
    panel.innerHTML = `<header>Equipment</header><div class="hand-slots"></div>
      <h2>Backpack</h2><div class="bag-items"></div><footer></footer>`
    const close = button('×', () => panel.hidePopover())
    close.ariaLabel = 'Close inventory'
    panel.querySelector('header').append(close)
    const slots = panel.querySelector('.hand-slots')
    const list = panel.querySelector('.bag-items')
    const actions = panel.querySelector('footer')
    const select = (instance, side) => {
      this.#selected = instance
      for (const row of panel.querySelectorAll('[aria-pressed]')) row.ariaPressed = String(row.instance === instance)
      actions.replaceChildren()
      for (const target of SIDES) {
        const equip = button('Equip ' + hand[target].toLowerCase(), () => {
          if (this.hands.wear(instance, target)) this.render()
        })
        equip.disabled = !!walker.action || target === side
        actions.append(equip)
      }
      if (side) {
        const stow = button('Stow', () => {
          if (this.hands.stow(side)) this.render()
        })
        stow.disabled = !!walker.action
        actions.append(stow)
      }
    }
    const entry = (instance, side, label) => {
      const row = button(label, () => select(instance, side))
      row.oncontextmenu = (event) => {
        event.preventDefault()
        select(instance, side)
      }
      row.instance = instance
      row.ariaPressed = 'false'
      const title = document.createElement('strong')
      title.textContent = itemName(instance.prop)
      row.append(title)
      return row
    }
    for (const side of SIDES) {
      const slot = inventory.at(side)
      if (slot) {
        const role = slot.prop.twoHanded ? (slot.side === side ? ' · Lead' : ' · Support') : ''
        slots.append(entry(slot.instance, slot.side, hand[side] + role))
      } else {
        const empty = button(hand[side] + ' · Empty')
        empty.disabled = true
        slots.append(empty)
      }
    }
    for (const instance of inventory.bag) list.append(entry(instance, null, instance.prop.twoHanded ? 'Two hands' : 'One hand'))
    if (!inventory.bag.size) list.textContent = 'Empty'
    const rows = [...panel.querySelectorAll('[aria-pressed]')]
    const active = rows.find((row) => row.instance === this.#selected) ?? list.querySelector('button') ?? rows[0]
    active?.click()
  }
}
