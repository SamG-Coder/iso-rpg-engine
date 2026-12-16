// What a walker needs to know about the land: how high it is, what stands in the way, and how to
// get around it.
import { CHUNK, WINDOW_CHUNKS } from '../../engine/chunk.js'
import { HALF } from './map.js'
import { STEEPEST, WADE } from './walking.js'

const CELL = 8 // metres, for looking up obstacles. Chunks are whole cells
const BORDER = 60 // metres at the edge of the map that nobody can enter
const STEP = 0.75 // metres between the points a path is searched on
const BODY = 0.28 // metres, radius of a person
const SEARCH_LIMIT = 12000 // points looked at before a path is given up

const key = (i, j) => i * 73856093 + j

export class Land {
  #cells = new Map()
  #world

  // `world` gives the part of the world that is loaded, see engine/world.js.
  constructor(world) {
    this.#world = world
  }

  // `obstacles` holds x, z and radius of everything solid in a chunk, one after the other.
  add(i, j, obstacles) {
    for (const [cell, owner] of this.#cells) if (owner.i === i && owner.j === j) this.#cells.delete(cell)
    for (let k = 0; k < obstacles.length; k += 3) {
      const [x, z, radius] = obstacles.subarray(k, k + 3)
      const cell = key(Math.floor(x / CELL), Math.floor(z / CELL))
      if (!this.#cells.has(cell)) this.#cells.set(cell, { i, j, items: [] })
      this.#cells.get(cell).items.push({ x, z, radius })
    }
  }

  // Drops the obstacles of all chunks outside of a window.
  forget([left, back]) {
    for (const [cell, { i, j }] of this.#cells)
      if (i < left || j < back || i >= left + WINDOW_CHUNKS || j >= back + WINDOW_CHUNKS) this.#cells.delete(cell)
  }

  // Where feet stand.
  height(x, z) {
    return this.#world().groundHeight(x, z)
  }

  *#near(x, z) {
    const [ci, cj] = [Math.floor(x / CELL), Math.floor(z / CELL)]
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++) yield* this.#cells.get(key(i, j))?.items ?? []
  }

  // Ground that can be stood on, trees aside.
  isFirm(x, z) {
    if (Math.max(Math.abs(x), Math.abs(z)) > HALF - BORDER) return false
    const world = this.#world()
    return world.covers(x, z) && world.height(x, z) - world.groundHeight(x, z) < WADE
  }

  isFree(x, z, margin = BODY) {
    if (!this.isFirm(x, z)) return false
    for (const item of this.#near(x, z)) if (Math.hypot(item.x - x, item.z - z) < item.radius + margin) return false
    return true
  }

  // Moves from one point toward another, gliding along whatever is in the way.
  slide([x, z], [toX, toZ]) {
    let [nx, nz] = [toX, toZ]
    for (const item of this.#near(nx, nz)) {
      const gap = Math.hypot(nx - item.x, nz - item.z)
      const least = item.radius + BODY
      if (gap < least && gap > 1e-4)
        [nx, nz] = [item.x + ((nx - item.x) / gap) * least, item.z + ((nz - item.z) / gap) * least]
    }
    const open = (px, pz) => this.isFirm(px, pz) && this.#canClimb(x, z, px, pz)
    if (open(nx, nz)) return [nx, nz]
    if (open(nx, z)) return [nx, z]
    if (open(x, nz)) return [x, nz]
    return [x, z]
  }

  // The nearest free point to a wish, such as the trunk of a tree somebody clicked on.
  nearestFree(x, z) {
    for (let ring = 0; ring < 14; ring++)
      for (let k = 0; k < Math.max(1, ring * 6); k++) {
        const angle = (k / Math.max(1, ring * 6)) * 2 * Math.PI
        const point = [x + Math.sin(angle) * ring * 0.4, z + Math.cos(angle) * ring * 0.4]
        if (this.isFree(...point)) return point
      }
    return null
  }

  // Whether the step from one spot to another is not too steep, up or down. Nobody who cannot
  // climb back walks off a cliff, so there is no place to get stuck in.
  #canClimb(x, z, toX, toZ) {
    return Math.abs(this.height(toX, toZ) - this.height(x, z)) < STEEPEST * Math.hypot(toX - x, toZ - z) + 0.02
  }

  #clearLine([ax, az], [bx, bz]) {
    const length = Math.hypot(bx - ax, bz - az)
    let [x, z] = [ax, az]
    for (let t = 0.3; t < length; t += 0.3) {
      const [nx, nz] = [ax + ((bx - ax) * t) / length, az + ((bz - az) * t) / length]
      if (!this.isFree(nx, nz) || !this.#canClimb(x, z, nx, nz)) return false
      ;[x, z] = [nx, nz]
    }
    return true
  }

  // Corners to walk through from one point to another, or an empty list. This is A* on a fine
  // grid, after which every corner that a straight line can skip is dropped.
  findPath(from, wish) {
    const goal = this.nearestFree(...wish)
    if (!goal) return []
    if (this.#clearLine(from, goal)) return [goal]
    const toGoal = (i, j) => Math.hypot(from[0] + i * STEP - goal[0], from[1] + j * STEP - goal[1])
    const open = new Heap()
    const best = new Map([[key(0, 0), { i: 0, j: 0, cost: 0, parent: null }]])
    open.push(toGoal(0, 0), best.get(key(0, 0)))
    let closest = best.get(key(0, 0))
    for (let looked = 0; open.size && looked < SEARCH_LIMIT; looked++) {
      const node = open.pop()
      if (node.done) continue
      node.done = true
      if (toGoal(node.i, node.j) < toGoal(closest.i, closest.j)) closest = node
      if (toGoal(node.i, node.j) < STEP) break
      for (let di = -1; di <= 1; di++)
        for (let dj = -1; dj <= 1; dj++) {
          if (!di && !dj) continue
          const [i, j] = [node.i + di, node.j + dj]
          const cost = node.cost + Math.hypot(di, dj) * STEP
          const known = best.get(key(i, j))
          if (known && known.cost <= cost) continue
          const [x, z] = [from[0] + i * STEP, from[1] + j * STEP]
          if (!this.isFree(x, z) || !this.#canClimb(x - di * STEP, z - dj * STEP, x, z)) continue
          const next = { i, j, cost, parent: node }
          best.set(key(i, j), next)
          open.push(cost + toGoal(i, j), next)
        }
    }
    const corners = []
    for (let node = closest; node; node = node.parent)
      corners.unshift([from[0] + node.i * STEP, from[1] + node.j * STEP])
    if (this.#clearLine(corners.at(-1), goal)) corners.push(goal)
    const path = []
    for (let at = 0; at < corners.length - 1;) {
      let next = corners.length - 1
      while (next > at + 1 && !this.#clearLine(corners[at], corners[next])) next--
      path.push(corners[next])
      at = next
    }
    return path
  }
}

// A heap that gives back the entry with the lowest rank.
class Heap {
  #items = []

  get size() {
    return this.#items.length
  }

  push(rank, value) {
    const items = this.#items
    items.push({ rank, value })
    for (let i = items.length - 1; i > 0;) {
      const parent = (i - 1) >> 1
      if (items[parent].rank <= items[i].rank) break
      ;[items[parent], items[i]] = [items[i], items[parent]]
      i = parent
    }
  }

  pop() {
    const items = this.#items
    const { value } = items[0]
    const last = items.pop()
    if (items.length) {
      items[0] = last
      for (let i = 0; ;) {
        let least = i
        for (const child of [2 * i + 1, 2 * i + 2])
          if (child < items.length && items[child].rank < items[least].rank) least = child
        if (least === i) break
        ;[items[least], items[i]] = [items[i], items[least]]
        i = least
      }
    }
    return value
  }
}
