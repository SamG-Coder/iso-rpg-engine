// What a walker needs to know about the land: how high it is, what stands in the way, and how to
// get around it.
import { CHUNK, WINDOW_CHUNKS } from '../../engine/chunk.js'
import { atGoldacre, buildingAt, townCoordinates, wallDistance } from './goldacre.js'
import { HALF } from './map.js'
import { STEEPEST, WADE, drag, travelHeight } from './walking.js'

const CELL = 8 // metres, for looking up obstacles. Chunks are whole cells
const BORDER = 60 // metres at the edge of the map that nobody can enter
export const inBounds = (x, z) => Math.max(Math.abs(x), Math.abs(z)) <= HALF - BORDER
const STEP = 0.75 // metres between the points a path is searched on
const BODY = 0.28 // metres, radius of a person
const SEARCH = 160 // points per side of the square that is searched
const MIDDLE = SEARCH / 2
const BEYOND = 8 // metres behind an obstacle in which to look for a free spot
const DETOUR = 1.02 // a straight line may take this much longer than the corners it replaces

const key = (i, j) => i * 73856093 + j
const worldCoordinates = (x, z) => [x, z]

export class Land {
  #cells = new Map()
  placed = new Set() // player-built obstacles survive chunk replacement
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

  // The first obstacle that touches a circle.
  #hit(x, z, margin) {
    for (const item of this.placed) {
      if ((item.x - x) ** 2 + (item.z - z) ** 2 < (item.radius + margin) ** 2) return item
    }
    const [ci, cj] = [Math.floor(x / CELL), Math.floor(z / CELL)]
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++) {
        const items = this.#cells.get(key(i, j))?.items
        if (!items) continue
        for (const item of items) {
          const [dx, dz, least] = [item.x - x, item.z - z, item.radius + margin]
          if (dx * dx + dz * dz < least * least) return item
        }
      }
    return buildingAt(x, z, margin)
  }

  // How deep the water is, zero on dry land.
  depth(x, z) {
    const world = this.#world()
    return world.height(x, z) - world.groundHeight(x, z)
  }

  // Loaded terrain, including open water.
  #inside(x, z) {
    return inBounds(x, z) && this.#world().covers(x, z)
  }

  // Callers that need footing still have to check the water depth.
  isFirm(x, z) {
    return this.#inside(x, z) && this.depth(x, z) < WADE
  }

  isFree(x, z, margin = BODY) {
    return this.#inside(x, z) && !this.#hit(x, z, margin)
  }

  // Fit a support plane along the reclining body. Reject water, obstacles,
  // steep banks and ledges where the head or legs would hang in the air.
  restSlope([x, y, z], heading, scale = 1, footprint = [], kneeling = false) {
    const dx = this.height(x + 0.5, z) - this.height(x - 0.5, z)
    const dz = this.height(x, z + 0.5) - this.height(x, z - 0.5)
    if (Math.hypot(dx, dz) > 0.25) return null
    const cos = Math.cos(heading) * scale
    const sin = Math.sin(heading) * scale
    const supported = (side, forward) => {
      const u = side * cos + forward * sin
      const v = forward * cos - side * sin
      if (!this.isFree(x + u, z + v) || this.depth(x + u, z + v) > 0.01) return false
      return Math.abs(this.height(x + u, z + v) - y - dx * u - dz * v) <= 0.05
    }
    const sides = kneeling ? [-0.2, 0, 0.2] : [-0.9, -0.45, 0, 0.45, 0.9]
    for (const side of sides) {
      for (const forward of [-0.23, 0, 0.23]) if (!supported(side, forward)) return null
    }
    // The trailing foot reaches back during the half-kneel.
    if (!supported(-0.13, -0.55)) return null
    for (const [side, forward] of footprint) if (!supported(side, forward)) return null
    return [dx, dz]
  }

  // Moves from one point toward another, gliding along whatever is in the way.
  slide([x, z], [toX, toZ]) {
    let [nx, nz] = [toX, toZ]
    for (let pushes = 0; pushes < 3; pushes++) {
      const item = this.#hit(nx, nz, BODY - 1e-3)
      if (!item) break
      const gap = Math.max(1e-4, Math.hypot(nx - item.x, nz - item.z))
      const least = item.radius + BODY
      ;[nx, nz] = [item.x + ((nx - item.x) / gap) * least, item.z + ((nz - item.z) / gap) * least]
    }
    const open = (px, pz) => this.#inside(px, pz) && !buildingAt(px, pz, BODY - 1e-3) && this.#canClimb(x, z, px, pz)
    if (open(nx, nz)) return [nx, nz]
    if (open(nx, z)) return [nx, z]
    if (open(x, nz)) return [x, nz]
    return [x, z]
  }

  // The nearest free point to a wish, such as the trunk of a tree somebody clicked on.
  nearestFree(x, z) {
    const rings = buildingAt(x, z, BODY) ? 30 : 14
    for (let ring = 0; ring < rings; ring++)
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
    return Math.abs(this.#support(toX, toZ) - this.#support(x, z)) < STEEPEST * Math.hypot(toX - x, toZ - z) + 0.02
  }

  #support(x, z) {
    return travelHeight(this.height(x, z), this.depth(x, z))
  }

  // How long a straight walk takes, in metres of dry land, or Infinity if something is in the way.
  lineCost([ax, az], [bx, bz]) {
    const length = Math.hypot(bx - ax, bz - az)
    const steps = Math.ceil(length / 0.3)
    let [x, z] = [ax, az]
    let cost = 0
    for (let k = 1; k <= steps; k++) {
      const [nx, nz] = [ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps]
      if (!this.isFree(nx, nz) || !this.#canClimb(x, z, nx, nz)) return Infinity
      cost += (length / steps) * drag(this.depth(nx, nz))
      ;[x, z] = [nx, nz]
    }
    return cost
  }

  // Where to go for someone who wants to walk toward a spot without stopping. Behind a rock or a tree
  // in the way, or as far as the loaded terrain reaches.
  toward(from, wish) {
    if (this.isFree(...wish)) return wish
    const far = Math.hypot(wish[0] - from[0], wish[1] - from[1])
    const way = wish.map((value, axis) => (value - from[axis]) / Math.max(far, 1e-3))
    const at = (metres) => from.map((value, axis) => value + way[axis] * metres)
    const outside = !this.#inside(...wish)
    for (let metres = far; outside ? metres > 0 : metres < far + BEYOND; metres += outside ? -0.3 : 0.4)
      if (this.isFree(...at(metres))) return at(metres)
    return this.nearestFree(...wish)
  }

  // Corners to walk through from one point to another, or an empty list. This is A* on a fine grid
  // around the walker, after which every corner that a straight line can skip is dropped. The cost
  // is time, so a path leads around deep water where that is quicker.
  findPath(from, wish) {
    const goal = this.nearestFree(...wish) ?? this.toward(from, wish)
    if (!goal) return []
    const straight = Math.hypot(goal[0] - from[0], goal[1] - from[1])
    if (this.lineCost(from, goal) <= straight * 1.1) return [goal]
    const route = this.#search(from, goal)
    // The grid through the start can miss a narrow destination alley entirely.
    // Try the grid through the destination before settling for a partial path.
    if (!route.complete && buildingAt(...goal, BODY + STEP)) {
      const back = this.#search(goal, from)
      if (back.complete) return back.path.slice(0, -1).reverse().concat([goal])
    }
    return route.path
  }

  #search(from, goal) {
    const { corners, costs } = this.#gridPath(from, goal)
    const last = this.lineCost(corners.at(-1), goal)
    if (last < Infinity) {
      corners.push(goal)
      costs.push(costs.at(-1) + last)
    }
    const isShortcut = (a, b) => this.lineCost(corners[a], corners[b]) <= (costs[b] - costs[a]) * DETOUR
    const path = []
    for (let at = 0; at < corners.length - 1;) {
      at = furthest(at + 1, corners.length - 1, (next) => isShortcut(at, next))
      path.push(corners[at])
    }
    return { path, complete: last < Infinity }
  }

  // The quickest way over the grid to the goal, or to the point from which it is nearest.
  #gridPath(from, goal) {
    // Some alleys are only a little wider than a walker. Align the grid
    // with the walls so a step along an alley stays inside it.
    const startsInside = wallDistance(...from) <= 0
    const endsInside = wallDistance(...goal) <= 0
    const inTown = startsInside || endsInside
    const local = inTown ? townCoordinates : worldCoordinates
    const world = inTown ? atGoldacre : worldCoordinates
    const startPoint = local(...from)
    const endPoint = local(...goal)
    // When crossing the walls, include the axes of both gate roads in the
    // survey. A window centred between two nearby points can miss every gate.
    const crossesWall = startsInside !== endsInside
    const limit = crossesWall ? MIDDLE - 1 : MIDDLE / 2
    const offset = startPoint.map((p, i) => {
      const span = [p, endPoint[i]]
      if (crossesWall) span.push(0)
      const centre = (Math.min(...span) + Math.max(...span)) / 2
      const shift = Math.round((centre - p) / STEP)
      return Math.max(-limit, Math.min(limit, shift))
    })
    const centre = startPoint.map((p, i) => p + offset[i] * STEP)
    const place = (index) => world(
      centre[0] + ((index % SEARCH) - MIDDLE) * STEP,
      centre[1] + (Math.floor(index / SEARCH) - MIDDLE) * STEP,
    )
    const grid = this.#survey(centre, local, place)
    const cost = new Float32Array(SEARCH ** 2).fill(Infinity)
    const parent = new Int32Array(SEARCH ** 2).fill(-1)
    const done = new Uint8Array(SEARCH ** 2)
    const toGoal = (index) => {
      const [x, z] = place(index)
      const dx = x - goal[0]
      const dz = z - goal[1]
      return Math.sqrt(dx * dx + dz * dz)
    }
    const start = (MIDDLE - offset[1]) * SEARCH + MIDDLE - offset[0]
    const open = new Heap()
    cost[start] = 0
    open.push(toGoal(start), start)
    let closest = start
    let least = toGoal(start)
    while (open.size) {
      const index = open.pop()
      if (done[index]) continue
      done[index] = 1
      const left = toGoal(index)
      if (left < least) [closest, least] = [index, left]
      if (left < STEP && this.lineCost(place(index), goal) < Infinity) {
        closest = index
        break
      }
      const [i, j] = [index % SEARCH, Math.floor(index / SEARCH)]
      const height = grid.height(index)
      const here = place(index)
      const nearObstacle = this.#hit(...here, BODY + STEP)
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if ((!di && !dj) || i + di < 0 || j + dj < 0 || i + di >= SEARCH || j + dj >= SEARCH) continue
          const next = index + dj * SEARCH + di
          if (done[next] || grid.drag(next) < 0) continue
          const step = di && dj ? STEP * Math.SQRT2 : STEP
          const total = cost[index] + step * grid.drag(next)
          if (total >= cost[next] || Math.abs(grid.height(next) - height) >= STEEPEST * step + 0.02) continue
          // Two clear nodes can still straddle a pier, a corner or a roadside trunk.
          if (nearObstacle && this.lineCost(here, place(next)) === Infinity) continue
          cost[next] = total
          parent[next] = index
          open.push(total + toGoal(next), next)
        }
    }
    const way = []
    for (let index = closest; index >= 0; index = parent[index]) way.unshift(index)
    return { corners: way.map(place), costs: way.map((index) => cost[index]) }
  }

  // The land around a spot as a grid that is worked out where somebody looks: the height, and the drag
  // of the water, which is -1 where nobody can travel.
  #survey([x0, z0], local, place) {
    const heights = new Float32Array(SEARCH ** 2).fill(NaN)
    const drags = new Float32Array(SEARCH ** 2)
    const edge = MIDDLE * STEP
    for (const { items } of [...this.#cells.values(), { items: this.placed }])
      for (const { x, z, radius } of items) {
        const [a, b] = local(x, z)
        const [u, v, reach] = [(a - x0 + edge) / STEP, (b - z0 + edge) / STEP, (radius + BODY) / STEP]
        for (let j = Math.max(0, Math.ceil(v - reach)); j <= Math.min(SEARCH - 1, v + reach); j++)
          for (let i = Math.max(0, Math.ceil(u - reach)); i <= Math.min(SEARCH - 1, u + reach); i++)
            if ((i - u) ** 2 + (j - v) ** 2 < reach ** 2) drags[j * SEARCH + i] = -1
      }
    return {
      height: (index) => {
        if (Number.isNaN(heights[index])) heights[index] = this.#support(...place(index))
        return heights[index]
      },
      drag: (index) => {
        if (!drags[index]) {
          const [px, pz] = place(index)
          drags[index] = this.#inside(px, pz) && !buildingAt(px, pz, BODY) ? drag(this.depth(px, pz)) : -1
        }
        return drags[index]
      },
    }
  }
}

// The last of a row of numbers that passes, if those that pass come first. It tries ever longer steps
// and then closes in, so a long row takes few tries.
function furthest(first, last, passes) {
  let good = first
  let step = 1
  while (good < last && passes(Math.min(last, good + step))) {
    good = Math.min(last, good + step)
    step *= 2
  }
  for (; step >= 1; step = Math.floor(step / 2)) if (good + step <= last && passes(good + step)) good += step
  return good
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
