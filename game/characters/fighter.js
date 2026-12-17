import {
  CONTACT, EVASIONS, GUARD_RISE, MOVES, STYLES,
  GestureTransition, evade, gestureFor, impactFor, sampleGesture,
} from './duet.js'

export const GOAL = 5
const LIMIT = 3
const LINK = 0.73
const RECOVER = 0.27

// Each level after the first saves half a percent of the base cost.
function costFactor(level = 1) {
  return 1 - 0.005 * (level - 1)
}

export class Fighter {
  score = 0
  mode = 'idle'
  elapsed = 0
  #transition
  #joining = false
  #step = 0
  #clock = 0
  queue = []
  serial = 0
  depth = 0
  move = MOVES[0]
  impact = null
  lastOutcome = ''
  practice = { Strength: 0, Defence: 0, Technique: 0 }
  #lastContact
  #secondWind = false
  blocksFaced = 0

  constructor(walker, name, skills) {
    this.walker = walker
    this.name = name
    const { inventory } = walker.actor.rig
    this.revision = inventory.revision
    this.pose = gestureFor(inventory.slots)
    this.passives = skills?.passives ?? new Set()
    this.focus = skills?.focus
    this.attackFactor = costFactor(skills?.levels.Strength)
    this.dodgeFactor = costFactor(skills?.levels.Technique)
    this.narrow = !!this.pose.guard?.prop.twoHanded
    this.guardCost = (this.narrow ? 10 : 8) * costFactor(skills?.levels.Defence)
    this.guardDuration = this.narrow ? 0.62 : 0.95
    sampleGesture(this.pose, 0, false, null, this.move)
    this.#transition = new GestureTransition(this.pose)
  }

  get phase() {
    return this.elapsed / this.move.seconds
  }

  get incoming() {
    return this.mode === 'attack' && !this.resolved
  }

  get canFeint() {
    return this.incoming && this.phase < 0.45
  }

  get ready() {
    return this.mode === 'idle' || this.mode === 'feint' || this.mode === 'recover' ||
      (this.mode === 'dodge' && this.elapsed >= 0.72) ||
      (this.mode === 'attack' && this.phase >= 0.86)
  }

  afford(cost) {
    return this.walker.stamina + 1e-9 >= cost / 100
  }

  #refund(amount) {
    this.walker.stamina = Math.min(1, this.walker.stamina + amount / 100)
  }

  #attackCost(move) {
    const saving = move.high && this.passives.has('Conditioning') ? 2 : 0
    return move.cost * this.attackFactor - saving
  }

  #begin(mode, cost = 0, duration = 0.16) {
    this.walker.stamina = Math.max(0, this.walker.stamina - cost / 100)
    this.#joining = this.mode !== 'idle'
    this.#transition.start(duration)
    this.mode = mode
    this.elapsed = 0
    this.impact = null
    this.blocked = false
    this.lastOutcome = ''
  }

  // A late follow-up can start directly during recovery from a clean hit.
  // It belongs to the same chain as a move queued before the link window.
  get #nextDepth() {
    return this.mode === 'attack' && this.lastOutcome === 'Hit' ? this.depth + 1 : 1
  }

  canAttack(move) {
    if (!this.afford(this.#attackCost(move))) return false
    if (this.ready) return this.#nextDepth <= LIMIT
    return this.mode === 'attack' && !this.blocked && this.phase < LINK && this.depth + this.queue.length < LIMIT
  }

  attack(move) {
    if (!MOVES.includes(move) || !this.canAttack(move)) return false
    if (this.ready) this.#startMove(move, this.#nextDepth)
    else this.queue.push(move)
    return true
  }

  #startMove(move, depth) {
    const duration = this.mode === 'idle' ? 0.1 : Math.min(0.4, move.seconds * this.pose.style.peak * 0.8)
    this.#begin('attack', this.#attackCost(move), duration)
    this.move = move
    this.depth = depth
    this.resolved = false
    this.serial++
  }

  #link() {
    const next = this.queue.shift()
    if (next && this.afford(this.#attackCost(next))) {
      this.#startMove(next, this.depth + 1)
      return true
    }
    this.queue.length = 0
    return false
  }

  feint() {
    if (!this.canFeint) return false
    if (this.passives.has('Economy')) this.#refund(3)
    if (!this.#link()) this.#begin('feint', 0, RECOVER)
    return true
  }

  guard(direction) {
    if (!this.ready || !MOVES.includes(direction) || !this.afford(this.guardCost)) return false
    this.#begin('guard', this.guardCost, GUARD_RISE)
    this.move = direction
    return true
  }

  canDodge(move) {
    // Finish planting the moving foot before starting another step.
    if (!this.ready || this.pose.stepSide || !EVASIONS.includes(move) || !this.afford(move.cost * this.dodgeFactor)) return false
    const { actor, land } = this.walker
    const [x, y, z] = actor.position
    const cos = Math.cos(actor.heading)
    const sin = Math.sin(actor.heading)
    const scale = actor.sizes?.legs ?? 1
    const side = move.side * 0.35 * scale
    const back = move.back * 0.38 * scale
    const end = [x + side * cos - back * sin, z - side * sin - back * cos]
    return land.isFree(...end) && Number.isFinite(land.lineCost([x, z], end)) && Math.abs(land.height(...end) - y) <= 0.06
  }

  dodge(move) {
    if (!this.canDodge(move)) return false
    this.#begin('dodge', move.cost * this.dodgeFactor)
    this.evasion = move
    return true
  }

  // A compact game hit volume, evaluated at the scoring beat. A step
  // only counts once the animated body has actually moved far enough.
  get clear() {
    if (this.mode !== 'dodge') return false
    const { lateral, shift, drop } = this.pose
    return Math.hypot(lateral / 0.23, shift / 0.25, drop / 0.18) >= 1
  }

  get atContact() {
    return this.incoming && this.phase >= CONTACT
  }

  covers(move) {
    return this.mode === 'guard' && (!this.narrow || this.move.zone === move.zone)
  }

  contact(other, simultaneous, inRange = true) {
    if (!this.incoming) return
    this.resolved = true
    if (!inRange || other.clear) {
      if (inRange) {
        other.practice.Defence += 6
        if (other.passives.has('Composure')) other.#refund(3)
      }
      this.queue.length = 0
      this.lastOutcome = 'Miss'
      return
    }
    this.blocked = simultaneous || (other.covers(this.move) && other.elapsed >= GUARD_RISE)
    this.impact = impactFor(this.move, this.pose, other.pose, this.blocked)
    if (this.blocked) this.queue.length = 0
    this.lastOutcome = simultaneous ? 'Clash' : this.blocked ? 'Blocked' : 'Hit'
    if (simultaneous) return
    if (this.#lastContact && this.move !== this.#lastContact) this.practice.Technique += 3
    this.#lastContact = this.move
    if (this.blocked) {
      this.blocksFaced++
      other.practice.Defence += 6
      if (this.passives.has('Endurance')) this.#refund(2)
      if (other.passives.has('Steady Guard')) other.#refund(2)
    } else {
      this.blocksFaced = 0
      this.score++
      this.practice.Strength += this.move.high ? 4 : 2
      if (!this.#secondWind && this.walker.stamina < 0.3 && this.passives.has('Second Wind')) {
        this.#refund(3)
        this.#secondWind = true
      }
    }
    const release = !this.blocked && other.pose.block > 0.1 ? GUARD_RISE : 0.1
    other.#begin('reaction', 0, release)
    other.queue.length = 0
    other.move = this.move
    other.blocked = this.blocked
    other.impact = this.impact
  }

  advance(seconds) {
    this.#step += seconds
    this.#clock += seconds
    this.elapsed += seconds
    const { walker } = this
    const refill = this.mode === 'idle' ? 0.14 : 0.025
    walker.stamina = Math.min(1, walker.stamina + seconds * refill)
    if (this.mode === 'attack') {
      if (this.phase >= LINK && this.queue.length && this.#link()) return
      if (this.phase >= 1) this.mode = 'idle'
    } else if (this.mode === 'reaction' && this.phase >= 1 - CONTACT) this.mode = 'idle'
    else if (this.mode === 'guard' && this.elapsed >= this.guardDuration) this.#begin('recover', 0, RECOVER)
    else if (this.mode === 'dodge' && this.elapsed >= 0.86) this.mode = 'idle'
    else if ((this.mode === 'recover' || this.mode === 'feint') && this.elapsed >= RECOVER) this.mode = 'idle'
  }

  sample(other) {
    const reacting = this.mode === 'reaction'
    const attack = this.mode === 'attack'
    const phase = reacting ? CONTACT + this.phase : attack ? this.phase : 0
    const guarding = this.mode === 'guard'
    // A general Guard can be raised before the other performer starts moving.
    // Blend toward the visible cue without restarting the protection timer.
    if (guarding && !this.narrow && other.incoming && other.elapsed >= 0.12 && this.move !== other.move) {
      this.#transition.start(0.16)
      this.move = other.move
    }
    // The transition already eases into Guard. Target the full pose so the
    // elbow doesn't have to travel most of its arc in the last few frames.
    const guardStart = guarding ? -GUARD_RISE : this.blocked ? 0 : null
    const intercept = this.pose.intercept
    sampleGesture(this.pose, phase, attack, guardStart, this.move, this.impact, this.#joining)
    if (attack) {
      // A late or expired Guard must release its cue gradually, including
      // when the scoring tick lands halfway through the transition.
      if (this.resolved && this.blocked) this.pose.intercept = intercept
      else if (this.incoming && other.covers(this.move)) this.pose.intercept = Math.min(1, other.elapsed / GUARD_RISE)
      else this.pose.intercept = Math.max(0, intercept - this.#step / GUARD_RISE)
      if (other.pose.guard?.prop.style === STYLES.broad)
        this.pose.stop = this.pose.intercept
    }
    if (this.mode === 'dodge') evade(this.pose, this.evasion, this.elapsed / 0.86)
    // Keep a continuous weight shift underneath the gesture, fading it out
    // near contact. The performers have independent rhythms.
    const rest = 1 - Math.max(this.pose.ready, this.pose.accent, this.pose.block, Math.abs(this.pose.reaction))
    const sway = Math.sin(this.#clock * (2.6 + this.pose.style.weight)) * rest
    this.pose.lateral += 0.014 * sway
    this.pose.twist += 0.026 * sway
    this.#transition.apply(this.pose, this.#step)
    this.#step = 0
    this.walker.actor.rig.gesture = this.pose
  }
}
