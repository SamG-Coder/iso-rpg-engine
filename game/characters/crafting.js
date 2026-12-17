import { STYLES } from './duet.js'
import { PROPS, low } from './hands.js'

// Reuse ordinary item instances so a gathered stone can be equipped,
// put down, recovered or spent. Only items in the bag can be consumed.
function good(name, mesh, end, span, height, power = 1) {
  return {
    name, mesh, power, style: STYLES.light, carry: low, finish: {},
    rest: { side: 0.46, forward: 0.28, height, face: 1, span, end, rear: Math.max(span, 0.12) },
  }
}

export const stick = good('Stick', 'stick', 0.4, 0.08, 0.024)
export const stone = good('Stone', 'stone', 0.065, 0.07, 0.047)
export const wood = good('Wood', 'wood', 0.29, 0.06, 0.05)
export const axe = {
  ...good('Stone axe', 'axe', 0.38, 0.19, 0.05, 3),
  carry: { ...low, mirror: false },
}
export const knife = good('Stone knife', 'knife', 0.24, 0.05, 0.025, 2)

export const recipes = [
  { output: axe, costs: [[stick, 2], [stone, 3]] },
  { output: knife, costs: [[stick, 1], [stone, 2]] },
  { output: PROPS.sword, costs: [[wood, 2]], tool: knife },
  { output: PROPS.shield, costs: [[wood, 3]], tool: knife },
  { output: PROPS.longsword, costs: [[wood, 3]], tool: knife },
  { output: PROPS.greatsword, costs: [[wood, 4]], tool: knife },
]

export function ingredients(inventory, recipe) {
  const items = [...inventory.bag]
  if (recipe.tool && ![...items, ...inventory.slots.values()].some(({ prop }) => prop === recipe.tool)) return
  const used = []
  for (const [material, count] of recipe.costs) {
    const matches = items.filter(({ prop }) => prop === material)
    if (matches.length < count) return
    used.push(...matches.slice(0, count))
  }
  return used
}

export function consume(inventory, recipe) {
  const used = ingredients(inventory, recipe)
  if (!used) return false
  for (const item of used) inventory.bag.delete(item)
  inventory.revision++
  return true
}

export function craft(inventory, recipe) {
  if (!consume(inventory, recipe)) return
  return inventory.add(recipe.output)
}
