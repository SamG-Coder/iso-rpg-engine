import { itemName, SIDES } from '../../characters/inventory.js'
import { craft, ingredients, recipes } from '../../characters/crafting.js'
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

  get open() {
    return this.panel.matches(':popover-open')
  }

  listen(input) {
    const move = (vertical) => ({ detail }) => {
      if (!this.open) return
      // Use the displayed rows so wrapped actions and empty hands work too.
      const current = document.activeElement
      const enabled = this.panel.querySelectorAll('button:enabled')
      const rows = [...Map.groupBy(enabled, (button) => button.offsetTop).values()]
      const row = rows.findIndex((items) => items.includes(current))
      if (row < 0) return this.panel.querySelector('[autofocus]').focus()
      const column = rows[row].indexOf(current)
      if (vertical) {
        const next = rows[(row + detail + rows.length) % rows.length]
        next[Math.min(column, next.length - 1)].focus()
      } else {
        const items = rows[row]
        items[(column + detail + items.length) % items.length].focus()
      }
    }
    input.addEventListener('focus', move(true))
    input.addEventListener('change', move(false))
    input.addEventListener('confirm', () => {
      if (!this.open) return
      const target = this.panel.querySelector('button:focus') ?? this.panel.querySelector('[autofocus]')
      target?.click()
      if (target?.instance) this.panel.querySelector('footer button:enabled')?.focus()
    })
  }

  update() {
    if (!this.open) return
    const { inventory, walker } = this.hands
    if (inventory.revision !== this.#revision || (walker.action || walker.sparring) !== this.#busy) this.render()
  }

  render() {
    const restoreFocus = this.panel.contains(document.activeElement)
    const { inventory, walker } = this.hands
    this.#revision = inventory.revision
    this.#busy = walker.action || walker.sparring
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
    const stacks = Map.groupBy(inventory.bag, (item) => item.prop)
    for (const stack of stacks.values()) {
      const instance = stack.includes(this.#selected) ? this.#selected : stack[0]
      const label = instance.prop.twoHanded ? 'Two hands' : 'One hand'
      list.append(entry(instance, null, stack.length > 1 ? label + ' × ' + stack.length : label))
    }
    if (!inventory.bag.size) list.textContent = 'Empty'
    const heading = document.createElement('h2')
    heading.textContent = 'Craft from backpack'
    const crafting = document.createElement('div')
    crafting.className = 'bag-items'
    for (const recipe of recipes) {
      const costs = recipe.costs.map(([prop, n]) => n + ' × ' + prop.name)
      if (recipe.tool) costs.push('Requires ' + recipe.tool.name)
      const make = button('', () => {
        if (walker.action || walker.sparring) return
        this.#selected = craft(inventory, recipe)
        this.render()
      })
      const title = document.createElement('strong')
      title.textContent = recipe.tool ? 'Wooden ' + recipe.output.name.toLowerCase() : recipe.output.name
      make.append(title, costs.join(' · '))
      make.disabled = !!walker.action || walker.sparring || !ingredients(inventory, recipe)
      crafting.append(make)
    }
    panel.append(heading, crafting)
    const rows = [...panel.querySelectorAll('[aria-pressed]')]
    const active = rows.find((row) => row.instance === this.#selected) ?? list.querySelector('button') ?? rows[0]
    active?.click()
    const target = active ?? close
    target.autofocus = true
    if (restoreFocus) target.focus()
  }
}
