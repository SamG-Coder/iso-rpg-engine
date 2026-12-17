export const SIDES = ['L', 'R']
export const otherHand = (side) => (side === 'L' ? 'R' : 'L')
export const itemName = (prop) => prop.name ?? prop.mesh

// An instance keeps its identity and finish across bag, hands and ground.
// Only the lead hand owns a slot. The support hand refers to that same slot.
export class Inventory {
  bag = new Set()
  slots = new Map()
  revision = 0

  add(prop, finish = prop.finish) {
    const instance = { prop, finish }
    this.bag.add(instance)
    this.revision++
    return instance
  }

  at(side) {
    const other = this.slots.get(otherHand(side))
    return other?.prop.twoHanded ? other : this.slots.get(side)
  }

  available(side, prop) {
    return !this.at(side) && (!prop.twoHanded || !this.slots.size)
  }

  // A transfer to the ground keeps the part alive. Stowing releases it.
  detach(slot, stow) {
    this.slots.delete(slot.side)
    if (stow) {
      this.bag.add(slot.instance)
      slot.part.destroy()
    }
    this.revision++
  }

  attach(slot) {
    for (const previous of this.slots.values()) {
      if (previous.instance === slot.instance) this.slots.delete(previous.side)
      else if (slot.side === previous.side || slot.prop.twoHanded || previous.prop.twoHanded)
        this.detach(previous, true)
    }
    this.bag.delete(slot.instance)
    this.slots.set(slot.side, slot)
    this.revision++
  }
}
