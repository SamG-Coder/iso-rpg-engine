import { itemName, otherHand, SIDES } from '../../characters/inventory.js'
import { craft, ingredients, recipes } from '../../characters/crafting.js'
import { renderSkills } from './skills.js'
import './backpack.css'

const hand = { L: 'Left', R: 'Right' }
const icons = import.meta.glob('../../assets/props/icons/*.webp', { eager: true, import: 'default' })

function icon(prop) {
  const image = document.createElement('img')
  image.src = icons['../../assets/props/icons/' + prop.mesh + '.webp']
  image.className = 'item-icon'
  image.alt = ''
  image.draggable = false
  return image
}

function button(label, action) {
  const node = document.createElement('button')
  node.textContent = label
  node.onclick = action
  return node
}

function caption(title, detail) {
  const label = document.createElement('span')
  const note = document.createElement('small')
  note.textContent = detail
  label.append(title, note)
  return label
}

// Pointer capture also sends the click after a cancelled drop to the source.
function dragItem(start, panel, transfer) {
  const row = start.currentTarget
  const preview = icon(row.instance.prop)
  preview.classList.add('drag-preview')
  const targetAt = (event) => document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-drop]')
  let over
  row.setPointerCapture(start.pointerId)
  row.onpointermove = (event) => {
    if (event.pointerId !== start.pointerId) return
    if (!preview.isConnected) {
      if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) return
      row.dragged = true
      panel.append(preview)
    }
    preview.style.left = event.clientX + 'px'
    preview.style.top = event.clientY + 'px'
    over?.classList.remove('drop-target')
    over = targetAt(event)
    over?.classList.add('drop-target')
  }
  row.onpointerup = (event) => {
    if (event.pointerId !== start.pointerId || !preview.isConnected || !panel.matches(':popover-open')) return
    const target = targetAt(event)
    if (target && panel.contains(target)) transfer(target.dataset.drop || undefined)
  }
  row.onlostpointercapture = () => {
    over?.classList.remove('drop-target')
    preview.remove()
    row.onpointermove = row.onpointerup = row.onlostpointercapture = null
  }
}

export class Backpack {
  #preferred
  #revision
  #busy
  #crafting = false
  #training = false
  #selectedSkill = 'Strength'
  #skillRevision
  #trainingLocked
  #menu = document.createElement('div')

  constructor(hands) {
    this.hands = hands
    this.toggle = button('Bag')
    this.toggle.className = 'pace bag-toggle'
    this.toggle.title = 'Inventory (I)'
    this.toggle.ariaLabel = 'Inventory'
    this.panel = document.createElement('section')
    this.panel.className = 'backpack'
    this.panel.popover = 'manual'
    this.toggle.popoverTargetElement = this.panel
    this.panel.ariaLabel = 'Inventory'
    this.#menu.className = 'ground-actions'
    this.#menu.popover = 'auto'
    this.panel.addEventListener('beforetoggle', ({ newState }) => {
      this.toggle.ariaExpanded = String(newState === 'open')
      if (newState === 'open') this.render()
      else {
        this.#preferred = undefined
        this.#training = false
        this.#menu.hidePopover()
      }
    })
    document.body.append(this.panel, this.#menu)
  }

  get open() {
    return this.panel.matches(':popover-open')
  }

  togglePage(training) {
    if (this.open && this.#training === training) return this.panel.hidePopover()
    this.#training = training
    this.panel.scrollTop = 0
    if (this.open) this.render()
    else this.panel.showPopover()
  }

  listen(input, sparring) {
    this.sparring = sparring
    const move = (vertical) => ({ detail }) => {
      if (!this.open) return
      this.#menu.hidePopover()
      const current = document.activeElement
      const enabled = this.panel.querySelectorAll('button:enabled, .passive[tabindex]')
      const rows = [...Map.groupBy(enabled, (button) => Math.round(button.getBoundingClientRect().top)).values()]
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
      const target = this.panel.querySelector('button:focus, .passive:focus') ?? this.panel.querySelector('[autofocus]')
      target?.click()
    })
    input.addEventListener('switchHand', () => {
      if (this.open) this.panel.querySelector('.gear:focus')?.switchHand()
    })
  }

  update() {
    if (!this.open) return
    if (this.#training) {
      if (this.#skillRevision !== this.sparring.skills.revision || this.#trainingLocked !== !!this.sparring.target) this.render()
      return
    }
    const { inventory, walker } = this.hands
    if (inventory.revision !== this.#revision || (walker.action || walker.sparring) !== this.#busy) this.render()
  }

  #transfer(instance, side, revision) {
    if (!instance || this.hands.walker.action || revision !== this.hands.inventory.revision) return
    const current = SIDES.find((key) => this.hands.inventory.slots.get(key)?.instance === instance)
    if (current === side) return
    const changed = side ? this.hands.wear(instance, side) : current && this.hands.stow(current)
    if (changed) {
      this.#preferred = undefined
      this.render(instance)
    }
  }

  #destination(prop) {
    if (this.#preferred) return this.#preferred
    const preferred = prop.mesh === 'shield' ? 'L' : 'R'
    if (!this.hands.held(preferred) || this.hands.held(otherHand(preferred))) return preferred
    return otherHand(preferred)
  }

  #entry(instance, side, label) {
    const revision = this.#revision
    const target = side ? undefined : this.#destination(instance.prop)
    const alternate = otherHand(side ?? target)
    const action = side ? 'Stow' : 'Equip'
    const apply = () => this.#transfer(instance, target, revision)
    const row = button('', (event) => {
      if (event.detail && row.dragged) return
      apply()
    })
    row.instance = instance
    row.switchHand = () => this.#transfer(instance, alternate, revision)
    row.className = 'gear'
    row.title = action + ' ' + itemName(instance.prop)
    if (target) row.title += instance.prop.twoHanded ? ' · Both hands' : ' · ' + hand[target] + ' hand'
    row.ariaDescription = row.title
    row.append(icon(instance.prop), label)
    row.oncontextmenu = (event) => {
      event.preventDefault()
      const menu = this.#menu
      const title = document.createElement('strong')
      title.textContent = itemName(instance.prop)
      const swap = button(side ? 'Switch hands' : 'Use ' + hand[alternate].toLowerCase() + ' hand', row.switchHand)
      const primary = button(action, apply)
      primary.disabled = swap.disabled = !!this.hands.walker.action
      menu.replaceChildren(title, primary, swap)
      menu.showPopover()
      const box = row.getBoundingClientRect()
      menu.style.left = Math.max(4, Math.min(event.clientX || box.left, innerWidth - menu.offsetWidth - 4)) + 'px'
      menu.style.top = Math.max(4, Math.min(event.clientY || box.bottom, innerHeight - menu.offsetHeight - 4)) + 'px'
      menu.querySelector('button:enabled')?.focus()
    }
    row.onpointerdown = (event) => {
      row.dragged = false
      if (event.button || !event.isPrimary || this.hands.walker.action) return
      dragItem(event, this.panel, (target) => this.#transfer(instance, target, revision))
    }
    return row
  }

  render(selected) {
    const { panel } = this
    const restoreFocus = panel.contains(document.activeElement) || this.#menu.contains(document.activeElement)
    this.#menu.hidePopover()
    const { inventory, walker } = this.hands
    const { revision } = inventory
    this.#revision = revision
    this.#busy = walker.action || walker.sparring
    if (!inventory.bag.size || (this.#preferred && inventory.at(this.#preferred))) this.#preferred = undefined
    const header = document.createElement('header')
    for (const title of this.sparring ? ['Inventory', 'Skills'] : ['Inventory']) {
      const training = title === 'Skills'
      const tab = button(title, () => {
        if (training !== this.#training) this.togglePage(training)
      })
      tab.ariaPressed = String(training === this.#training)
      header.append(tab)
    }
    const close = button('×', () => panel.hidePopover())
    close.ariaLabel = 'Close panel'
    header.append(close)
    panel.replaceChildren(header)
    panel.ariaLabel = this.#training ? 'Skills' : 'Inventory'
    if (this.#training) {
      this.#skillRevision = this.sparring.skills.revision
      this.#trainingLocked = !!this.sparring.target
      renderSkills(panel, this.sparring, this.#selectedSkill, (skill) => {
        this.#selectedSkill = skill
        this.render()
      })
      if (restoreFocus) panel.querySelector('[autofocus]').focus({ preventScroll: true })
      return
    }
    panel.insertAdjacentHTML('beforeend', `<div class="hand-slots"></div>
      <h2>Backpack <span></span></h2><div class="bag-items" data-drop=""></div>`)
    panel.querySelector('h2 span').textContent = inventory.bag.size + (inventory.bag.size === 1 ? ' item' : ' items')
    const slots = panel.querySelector('.hand-slots')
    for (const side of SIDES) {
      const slot = inventory.at(side)
      const role = slot?.prop.twoHanded ? (slot.side === side ? ' · Lead' : ' · Support') : ''
      const title = hand[side] + ' hand' + role
      let row
      if (slot) {
        row = this.#entry(slot.instance, slot.side, caption(title, itemName(slot.prop)))
      } else {
        row = button('', () => {
          this.#preferred = this.#preferred === side ? undefined : side
          this.render()
        })
        row.ariaPressed = String(this.#preferred === side)
        row.append(caption(title, this.#preferred === side ? 'Pick an item' : 'Empty'))
        row.disabled = !!walker.action || !inventory.bag.size
      }
      row.dataset.drop = side
      slots.append(row)
    }
    const list = panel.querySelector('.bag-items')
    const stacks = Map.groupBy(inventory.bag, (item) => item.finish === item.prop.finish ? item.prop : item)
    for (const stack of stacks.values()) {
      const instance = stack.includes(selected) ? selected : stack[0]
      const label = instance.prop.mesh === 'greatsword' ? 'Greatsword' : itemName(instance.prop)
      const row = this.#entry(instance, null, label)
      if (stack.length > 1) {
        const count = document.createElement('b')
        count.textContent = stack.length
        row.append(count)
      }
      list.append(row)
    }
    if (!inventory.bag.size) list.append(caption('Empty', 'Drag here to stow'))
    this.#recipes()
    const active = [...panel.querySelectorAll('.gear')].find((row) => row.instance === selected)
    const target = active ?? list.querySelector('button') ?? slots.querySelector('.gear') ?? close
    target.autofocus = true
    if (restoreFocus) target.focus({ preventScroll: true })
  }

  #recipes() {
    const { inventory } = this.hands
    const { revision } = inventory
    const available = recipes.filter((recipe) => ingredients(inventory, recipe))
    const toggle = button('Crafting', () => {
      this.#crafting = !this.#crafting
      this.render()
      const button = this.panel.querySelector('.recipes-toggle')
      button.focus()
      this.panel.querySelector('.recipes')?.scrollIntoView({ block: 'nearest' })
    })
    toggle.className = 'recipes-toggle'
    const count = document.createElement('span')
    count.textContent = available.length + ' available'
    toggle.append(count)
    toggle.ariaExpanded = String(this.#crafting)
    this.panel.append(toggle)
    if (!this.#crafting) return
    const list = document.createElement('div')
    list.className = 'recipes'
    for (const recipe of recipes) {
      const costs = recipe.costs.map(([prop, n]) => n + ' × ' + prop.name)
      if (recipe.tool) costs.push('Requires ' + recipe.tool.name)
      const make = button('', () => {
        if (this.hands.walker.action || this.hands.walker.sparring || inventory.revision !== revision) return
        this.render(craft(inventory, recipe))
      })
      const title = recipe.tool ? 'Wooden ' + recipe.output.name.toLowerCase() : recipe.output.name
      make.append(icon(recipe.output), caption(title, costs.join(' · ')))
      make.disabled = !!this.#busy || !available.includes(recipe)
      list.append(make)
    }
    this.panel.append(list)
  }
}
