// The rig's +Y runs down each bone. On a hand +Z points towards the thumb.
// Props are authored with +Y along the handle and +Z out of the decorated face.
import { Matrix4, Quaternion, Vector3 } from 'three'
import { groundRay, hitDistance } from '../../engine/picking.js'
import { DISTANCE, STYLES, offsetFor } from './duet.js'
import { Inventory, SIDES, otherHand } from './inventory.js'

const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)
const Z = new Vector3(0, 0, 1)
const turn = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle)
const position = (matrix) => new Vector3().setFromMatrixPosition(matrix)
const rotation = (matrix) => new Quaternion().setFromRotationMatrix(matrix)
const frame = (point, orientation) => new Matrix4().makeRotationFromQuaternion(orientation).setPosition(point)
const oak = { material: 'wood', tint: [0.66, 0.31, 0.095] }
const BEAT = 1.5 // seconds per occupied hand while kneeling
const KNEE = 95 / 60 // frame of lie-down where both reaches start
const ROUND_TURN = 1.88
const CONTACT = 0.53 // fraction of the beat when the prop touches down
const RELEASE = 0.55 // fingers start to withdraw

function smooth(t) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

// Carry profiles are independent of the mesh and its finish. A tool can use the
// same grip as the sword. Large, broad props ride higher with less arm swing.
export const low = { drop: 0.52, forward: 0.12, swing: 0.095, pitch: 1.05, yaw: 0.32, grip: 0 }
const high = { drop: 0.47, forward: 0.13, swing: 0.04, pitch: 0.64, yaw: -0.06, grip: 0.29 }
const shared = { drop: 0.29, forward: 0.36, advance: 0.025, swing: 0.024, pitch: 0.74, yaw: 0.28, grip: 0 }
export const PROPS = {
  torch: {
    name: 'Torch',
    mesh: 'torch',
    finish: oak,
    carry: { drop: 0.21, forward: 0.37, advance: 0.04, swing: 0.036, pitch: 0.37, yaw: 0.33, grip: 0, upright: true },
    rest: { side: 0.46, forward: 0.28, height: 0.058, face: 1, span: 0.06, rear: 0.15, end: 0.47 },
  },
  sword: {
    name: 'Sword',
    power: 3,
    mesh: 'sword',
    style: STYLES.light,
    carry: low,
    rest: { side: 0.46, forward: 0.28, height: 0.032, face: 1, span: 0.12, end: 0.68 },
  },
  longsword: {
    name: 'Longsword',
    power: 4,
    mesh: 'longsword',
    style: STYLES.long,
    carry: { ...low, swing: 0.065, pitch: 1.14 },
    rest: { side: 0.46, forward: 0.28, height: 0.032, face: 1, span: 0.115, end: 0.89 },
  },
  greatsword: {
    name: 'Two-handed sword',
    power: 5,
    mesh: 'greatsword',
    style: STYLES.shared,
    twoHanded: true,
    support: [0, -0.14, 0],
    carry: shared,
    rest: { side: 0.46, forward: 0.28, height: 0.032, face: 1, span: 0.17, rear: 0.29, end: 1.01 },
  },
  shield: {
    name: 'Shield',
    guard: 1,
    mesh: 'shield',
    style: STYLES.broad,
    carry: high,
    rest: { side: 0.322, forward: 0.518, height: 0.127, face: -1, span: 0.264, end: 0.264 },
  },
}

// Solve a two-bone chain towards the wrist. Keep the original lengths for
// every build and keep a slight bend at full extension.
function reach(start, target, pole, upper, lower) {
  const axis = target.clone().sub(start)
  const distance = Math.max(Math.abs(upper - lower) + 0.001, Math.min(axis.length(), upper + lower - 0.001))
  axis.normalize()
  const along = (upper * upper - lower * lower + distance * distance) / (2 * distance)
  const across = pole.addScaledVector(axis, -pole.dot(axis)).normalize()
  const elbow = start.clone().addScaledVector(axis, along).addScaledVector(across, Math.sqrt(upper * upper - along * along))
  return { elbow, wrist: start.clone().addScaledVector(axis, distance) }
}

function align(bone, from, to, origin) {
  const swing = new Quaternion().setFromUnitVectors(from.normalize(), to.normalize())
  bone.makeRotationFromQuaternion(rotation(bone).premultiply(swing)).setPosition(origin)
}

// The bend plane comes from the unshifted clip. Using a translated hip
// here can flip a nearly straight knee across the leg axis.
function fitLeg(thigh, shin, ankle, target, soften) {
  const hip = position(thigh)
  const knee = position(shin)
  const upper = knee.clone().sub(hip)
  const lower = ankle.clone().sub(knee)
  const axis = ankle.clone().sub(hip).normalize()
  const bend = upper.clone().addScaledVector(axis, -axis.dot(upper))
  // When the downhill foot runs out of reach, ease towards full extension
  // instead of letting the knee snap straight at the end of a stride.
  const distance = target.distanceTo(hip)
  const limit = upper.length() + lower.length() - soften
  if (soften && distance > limit) {
    const length = limit + soften * (1 - Math.exp((limit - distance) / soften))
    target.lerp(hip, 1 - length / distance)
  }
  const { elbow: middle, wrist: end } = reach(hip, target, bend, upper.length(), lower.length())
  align(thigh, upper, middle.clone().sub(hip), hip)
  align(shin, lower, end.clone().sub(middle), middle)
  return end
}

// Swing the bone without losing its roll. Blend back into the original clip
// from the shoulder outwards so the bones stay connected during release.
function armPose(bones, arm, side, point, hand, forward, weight, reachDown, brace = 0, bend) {
  const [upper, lower, palm, fingers, tips] = arm.map((index) => bones[index])
  const start = position(upper)
  const a = start.distanceTo(position(lower))
  const b = position(lower).distanceTo(position(palm))
  const length = position(palm).distanceTo(position(fingers))
  const offset = new Vector3(side * 0.29, 0.78, 0).multiplyScalar(length).applyQuaternion(hand)
  // The carry pole can line up with the wrist as Guard rises. Ease the
  // bend plane outward before that singularity so the elbow stays below it.
  const pole = (bend ?? new Vector3(
    side * (0.45 - reachDown * 1.3 + 0.38 * brace),
    -0.42 + 1.2 * reachDown - 0.68 * brace,
    -1 + 0.7 * brace,
  )).applyQuaternion(forward)
  const { elbow, wrist } = reach(start, point.clone().sub(offset), pole, a, b)
  const swing = (basis, direction) => {
    const from = Y.clone().applyQuaternion(basis)
    return basis.premultiply(new Quaternion().setFromUnitVectors(from, direction.normalize()))
  }
  const shoulder = swing(turn(Y, side * -0.15).premultiply(forward).multiply(turn(Z, Math.PI)), elbow.clone().sub(start))
  const forearm = swing(hand.clone(), wrist.clone().sub(elbow))
  // Keep the clip's local finger rotations as the palm opens.
  const palmRotation = rotation(palm).slerp(hand, weight)
  const curl = (bone, angle) => {
    const local = rotation(palm).invert().multiply(rotation(bone))
    return palmRotation.clone().multiply(local.slerp(turn(Z, -side * angle), weight))
  }
  const rotations = [shoulder, forearm, hand, curl(fingers, 1.35), curl(tips, 2.55)]
  const lengths = [a, b, length, position(tips).distanceTo(position(fingers))]
  const joint = start.clone()
  for (let i = 0; i < arm.length; i++) {
    const bone = bones[arm[i]]
    const q = i > 2 ? rotations[i] : rotation(bone).slerp(rotations[i], weight)
    bone.makeRotationFromQuaternion(q).setPosition(joint)
    if (i < lengths.length) joint.addScaledVector(Y.clone().applyQuaternion(q), lengths[i])
  }
  return wrist.add(offset)
}

function carryPose(actor, shoulder, side, carry, forward, scale, turnRate) {
  let swing = 0
  let run = 0
  for (const { clip, phase, weight } of actor.motion) {
    if (clip.startsWith('run')) run += weight
    if (clip.startsWith('walk') || clip.startsWith('run')) swing += weight * Math.sin(phase * 2 * Math.PI - 0.5)
  }
  const beat = swing * side
  const lift = (carry.upright ? 0.05 : 0.16) * run + carry.swing * 0.2 * beat
  const point = new Vector3(side * 0.14 - turnRate * 0.035, lift - carry.drop, carry.forward + carry.swing * beat + (carry.advance ?? 0.13) * run)
  // Float occupied hands ahead of the shoulders. The free arm keeps the
  // stroke and the support grip still follows the same rigid attachment.
  if (actor.afloat) point.lerp(new Vector3(side * 0.12, -0.14, 0.31), actor.afloat)
  point.multiplyScalar(scale).applyQuaternion(forward).add(shoulder)
  const hand = forward.clone().multiply(turn(Y, side * carry.yaw - turnRate * 0.17))
  const pitch = carry.pitch - carry.swing * 1.3 * beat - (carry.upright ? 0.08 : 0.46) * run
  hand.multiply(turn(X, Math.PI / 2 + pitch)).multiply(turn(Y, Math.PI))
  return { point, hand }
}

// Both animations share a cue in stage space. Resolve it before arm IK so
// the grip, supporting palm and attachment all use the corrected transform.
function alignContact(pose, slot, origin, forward, point, hand, partner) {
  const active = slot === pose.lead ? pose.focus : 0
  const guard = slot === pose.guard ? pose.block : 0
  const weight = Math.max(active, guard)
  if (!weight) return
  const defending = guard > active
  const wide = slot.prop.style === STYLES.broad
  const stop = defending && wide ? 1 : pose.stop
  const intercept = defending ? 1 : pose.intercept
  const depth = 0.12 + 0.44 * intercept - 0.18 * stop
  const across = pose.contactX * (0.35 + 0.65 * intercept)
  const cue = new Vector3(defending ? -across : across, pose.contactY + 0.19 * stop, defending ? depth : DISTANCE - depth)
  cue.applyQuaternion(forward).add(origin)
  if (!defending && partner) {
    // Follow a moving partner through the scoring beat, within the reach
    // of the authored gesture. Finish a miss without stretching the arms.
    const offset = new Vector3().fromArray(partner).sub(origin)
    offset.addScaledVector(Z.clone().applyQuaternion(forward), -DISTANCE)
    cue.add(offset.clampLength(0, 0.4))
  }
  if (wide) {
    cue.addScaledVector(Z.clone().applyQuaternion(forward), -0.12 - 0.06 * pose.bounce)
    point.lerp(cue, weight)
    return
  }
  if (defending) {
    cue.y += 0.06
    cue.addScaledVector(Z.clone().applyQuaternion(forward), -0.12 * pose.bounce)
  }
  if (!defending) {
    // Limit the animated endpoint at the solid surface. Keep the attachment
    // rigid by moving the common IK target rather than scaling the mesh.
    const behind = point.clone().sub(cue)
    if (slot.support) {
      behind.addScaledVector(X.clone().applyQuaternion(forward), 0.06 * slot.sign)
      behind.addScaledVector(Z.clone().applyQuaternion(forward), -0.12)
    } else {
      const lateral = X.clone().applyQuaternion(forward)
      behind.addScaledVector(lateral, -0.55 * (1 - intercept) * behind.dot(lateral))
    }
    const span = slot.prop.rest.end
    const reach = slot.support ? 0 : smooth((behind.length() - span) / 0.09)
    // A moving pair can close the gap before the animation reaches its
    // cue. Ease the hand back to keep the mesh out of the partner's face.
    const overhang = Math.max(0.24, span - behind.length())
    const retract = (1 - 0.24 / overhang) * intercept
    const pivot = cue.clone().add(behind.setLength(span))
    point.lerp(pivot, Math.max(retract, stop + reach * (1 - intercept)) * weight)
  }
  const axis = Y.clone().applyQuaternion(slot.grip).applyQuaternion(hand)
  const toward = cue.sub(point).normalize()
  const adjust = new Quaternion().setFromUnitVectors(axis, toward)
  hand.premultiply(new Quaternion().slerp(adjust, weight))
}

function placement(slot, origin, forward, scale) {
  const { sign, prop, grip } = slot
  const { side, height, face } = prop.rest
  const point = new Vector3(sign * side * scale, height + 0.004, prop.rest.forward * scale)
  point.applyQuaternion(forward).add(origin)
  const orientation = forward.clone().multiply(turn(X, Math.PI / 2))
  if (face > 0) orientation.multiply(turn(Y, Math.PI))
  else orientation.multiply(turn(Z, -sign * ROUND_TURN))
  return { point, hand: orientation.multiply(grip.clone().invert()) }
}

// Keep the same rigid pose through the handoff, even on a bank.
function onSlope(centre, orientation, origin, slope, height, contact, settle) {
  const [dx, dz] = slope
  const rise = dx * (centre.x - origin.x) + dz * (centre.z - origin.z)
  centre.y += Math.max(contact, settle) * rise
  centre.y += settle * height * (Math.hypot(dx, 1, dz) - 1)
  const normal = new Vector3(-dx, 1, -dz).normalize()
  const tilt = new Quaternion().setFromUnitVectors(Y, normal)
  orientation.premultiply(new Quaternion().slerp(tilt, settle))
}

function armFor(actor, side, prop) {
  const sign = side === 'L' ? 1 : -1
  const arm = ['upperarm', 'forearm', 'hand', 'fingers', 'tips'].map((bone) =>
    actor.skeleton.names.indexOf(bone + '.' + side),
  )
  const spin = prop.carry.mirror === false ? 1 : -sign
  const grip = turn(Z, -sign * prop.carry.grip).multiply(turn(X, Math.PI / 2)).multiply(turn(Y, spin * Math.PI / 2))
  return { side, arm, sign, grip }
}

function slotFor(actor, side, instance, part) {
  const { prop } = instance
  const support = prop.twoHanded ? armFor(actor, otherHand(side), prop) : null
  return { ...armFor(actor, side, prop), prop, instance, part, support }
}

export class Hands {
  inventory = new Inventory()
  gesture = null
  #bones
  #joints
  #progress = 0
  #restScale = 1
  #single = null
  #bundle = []

  constructor(walker, layer, meshes) {
    Object.assign(this, { walker, layer, meshes })
  }

  held(side) {
    return this.inventory.at(side)?.prop
  }

  get torch() {
    for (const slot of this.inventory.slots.values()) {
      if (slot.prop === PROPS.torch) return slot
    }
  }

  get litTorch() {
    const slot = this.torch
    const { afloat, groundSlope } = this.walker.actor
    if (!slot || afloat) return null
    // Kneeling uses the same slope as sleep, but only one hand transfers its item.
    if (groundSlope && (!this.#single || this.#single.slot === slot)) return null
    const { mount } = slot.part
    return {
      get position() {
        // The flame starts just inside the wrapping, on local +Y.
        return [0, 1, 2].map((i) => mount[12 + i] + 0.425 * mount[4 + i])
      },
    }
  }

  // A shortcut for the same item in the bag. Never displace other gear.
  torchChoice() {
    const held = this.torch
    const label = held ? 'Stow torch' : 'Light torch'
    if (this.walker.action || this.walker.approaching || this.walker.sparring) return { label, reason: 'Busy' }
    if (held) return { label, start: () => this.stow(held.side) }
    if (this.walker.actor.afloat) return { label, reason: 'Reach shore first' }
    const item = Array.from(this.inventory.bag).find(({ prop }) => prop === PROPS.torch)
    if (!item) return { label, reason: 'Pick up your torch' }
    const side = SIDES.find((key) => !this.held(key))
    if (!side) return { label, reason: 'Hands full' }
    return { label, start: () => this.wear(item, side) }
  }

  get transferTime() {
    return this.#single ? BEAT : this.inventory.slots.size * BEAT
  }

  // Only use the forgiving ground target when the pointer misses every mesh.
  itemAt(x, z, y = this.walker.land.height(x, z), toEye) {
    const ray = groundRay([x, y, z], toEye)
    let hit = null
    let nearest = Infinity
    let closest = null
    let best = 0.14
    for (const item of this.layer.ground) {
      // Additional actors can displace a ground tile after an item was dropped.
      if (toEye && this.layer.shown && !this.layer.shown.includes(item)) continue
      const { position, heading, prop } = item
      const { span, end } = prop.rest
      const dx = x - position[0]
      const dz = z - position[2]
      const depth = hitDistance(ray, item.part.mount, this.meshes[prop.mesh])
      if (depth < nearest) {
        nearest = depth
        hit = item
      }
      const along = dx * Math.sin(heading) + dz * Math.cos(heading)
      const across = dx * Math.cos(heading) - dz * Math.sin(heading)
      const distance = Math.hypot(across, Math.max(0, -along, along - end + span)) - span
      if (distance < best) {
        best = distance
        closest = item
      }
    }
    return hit ?? closest
  }

  freeHand(item, preferred) {
    return this.#pickupPlan(item, preferred)?.slot.side
  }

  #pickupPlan(item, preferred) {
    const { position, heading } = this.walker.actor
    const dx = item.position[0] - position[0]
    const dz = item.position[2] - position[2]
    const left = dx * Math.cos(heading) - dz * Math.sin(heading) > 0
    const order = left ? SIDES : ['R', 'L']
    for (const side of order) {
      if (preferred && side !== preferred) continue
      if (!this.inventory.available(side, item.prop)) continue
      const plan = this.#approach(item, side)
      if (plan) return plan
    }
  }

  #approach(item, side) {
    const { actor, land } = this.walker
    const slot = slotFor(actor, side, item.instance, item.part)
    const rest = slot.prop.rest
    // Invert the reach to find a stance. Approach a round grip from the
    // other side when changing hands, keeping the object fixed in place.
    const heading = item.heading + (rest.face < 0 ? (item.sign - slot.sign) * ROUND_TURN : 0)
    const offset = new Vector3(slot.sign * rest.side, 0, rest.forward)
    const scale = actor.sizes?.legs ?? 1
    offset.multiplyScalar(scale).applyAxisAngle(Y, heading)
    const goal = [item.position[0] - offset.x, item.position[2] - offset.z]
    const stance = [goal[0], land.height(...goal), goal[1]]
    if (!land.restSlope(stance, heading, scale, this.footprint([slot]), true)) return
    const [x, , z] = actor.position
    const path = land.findPath([x, z], goal)
    const last = path.at(-1)
    if (last && Math.hypot(last[0] - goal[0], last[1] - goal[1]) <= 0.001) return { slot, path, goal, heading }
  }

  pickUp(item, side) {
    if (this.walker.action || !this.layer.ground.has(item)) return false
    const plan = this.#pickupPlan(item, side)
    if (!plan) return false
    const { slot } = plan
    return this.walker.approach(plan, () => {
      if (!this.layer.ground.has(item) || !this.inventory.available(slot.side, item.prop)) return false
      return this.#begin(slot, item)
    })
  }

  putDown(side) {
    const slot = this.inventory.at(side)
    if (!slot || this.walker.action || this.layer.groundFull) return false
    return this.#begin(slot, null)
  }

  #begin(slot, item) {
    const { walker } = this
    const { actor, land } = walker
    const { heading, sizes } = actor
    const scale = sizes?.legs ?? 1
    const slope = land.restSlope(actor.position, heading, scale, this.footprint([slot]), true)
    if (!slope) return false
    const { prop, part, sign } = slot
    const origin = new Vector3(...actor.position)
    const { point, hand } = placement(slot, origin, turn(Y, heading), scale)
    const orientation = hand.multiply(slot.grip)
    onSlope(point, orientation, origin, slope, prop.rest.height, 1, 1)
    if (item) {
      if (point.distanceTo(new Vector3(...item.position)) > 0.025) return false
      this.layer.ground.delete(item)
      actor.attachments.push(part)
    } else if (this.itemAt(point.x, point.z)) return false
    this.#single = {
      slot,
      item: item ?? { instance: slot.instance, prop, part, sign, heading, position: point.toArray() },
      mount: item ? part.mount.slice() : frame(point, orientation).toArray(),
      pickup: !!item,
    }
    this.#restScale = scale
    walker.kneel(item ? 'pickup' : 'put-down', slope)
    return true
  }

  get kneelTime() {
    return KNEE * 2 + BEAT
  }

  get contacted() {
    return this.#single.pickup ? this.#progress <= CONTACT : this.#progress >= CONTACT
  }

  finishKneel(completed) {
    const { slot, item, mount, pickup } = this.#single
    // Interruptions before contact return the item to its original owner.
    const inHand = completed ? pickup : !pickup
    if (inHand) this.inventory.attach(slot)
    else {
      if (!pickup) this.inventory.detach(slot, false)
      item.part.mount.set(mount)
      this.layer.ground.add(item)
    }
    this.#single = null
    this.#progress = 0
    this.#syncParts()
  }

  // Keep the approved ground positions if proportions change while asleep.
  beginRest() {
    this.#restScale = this.walker.actor.sizes?.legs ?? 1
  }

  // Timed from the same clock as the legs, so cancelling at any point
  // retraces the exact motion. The rise clip reaches the knee later.
  transfer(action, seconds, layers = []) {
    if (!action || action === 'sleep') {
      this.#progress = action ? this.inventory.slots.size : 0
      return seconds
    }
    const rising = action === 'rise' || action === 'pickup'
    const knee = action === 'rise' ? 96 / 60 : KNEE
    const paused = Math.max(0, Math.min(this.transferTime, seconds - knee))
    this.#progress = (rising ? this.transferTime - paused : paused) / BEAT
    // Both reaches use the same legs. Shift shoulders across the planted
    // knees between items instead of standing back up for the other hand.
    const count = this.#single ? 1 : this.inventory.slots.size
    const edge = Math.min(this.#progress, count - this.#progress)
    if (edge > 0) {
      const phase = Math.min(0.5, edge)
      const weight = smooth(edge / 0.12)
      const reachesRight = this.#single ? this.#single.slot.side === 'R' : this.inventory.slots.has('R')
      const right = count === 2 ? smooth((this.#progress - 0.64) / 0.72) : Number(reachesRight)
      layers.push({ clip: 'kneel-left', phase, weight: weight * (1 - right) })
      layers.push({ clip: 'kneel-right', phase, weight: weight * right })
    }
    return this.#single ? Math.min(seconds, knee, this.kneelTime - seconds) : seconds - paused
  }

  footprint(slots = this.inventory.slots.values()) {
    const samples = []
    const scale = this.walker.actor.sizes?.legs ?? 1
    for (const { prop, sign } of slots) {
      const { side, forward, span, end } = prop.rest
      for (const x of [-span, 0, span]) {
        for (const z of [-(prop.rest.rear ?? span), 0, end]) samples.push([side * sign + x / scale, forward + z / scale])
      }
    }
    return samples
  }

  // Spawn helper for scene setup. Player actions only reference owned instances.
  equip(side, name, finish = oak) {
    if (this.walker.action) return false
    if (!SIDES.includes(side)) throw Error('Expected L or R')
    if (name === null) return this.stow(side)
    const prop = typeof name === 'string' ? PROPS[name] : name
    if (!this.meshes[prop?.mesh]) throw Error('Unknown prop')
    return this.wear(this.inventory.add(prop, finish), side)
  }

  stow(side) {
    if (this.walker.action) return false
    const slot = this.inventory.at(side)
    if (slot) this.inventory.detach(slot, true)
    this.#syncParts()
    return true
  }

  wear(instance, side) {
    if (this.walker.action || !SIDES.includes(side)) return false
    const current = [...this.inventory.slots.values()].find((slot) => slot.instance === instance)
    if (!current && !this.inventory.bag.has(instance)) return false
    if (current?.side === side) return true
    const { prop, finish = oak } = instance
    // Allocate before displacing anything. A hand switch reuses the same buffers.
    const part = current?.part ?? this.layer.createPart(this.meshes[prop.mesh], { ...finish, mount: new Float32Array(16) })
    this.inventory.attach(slotFor(this.walker.actor, side, instance, part))
    this.#syncParts()
    return true
  }

  #syncParts() {
    this.walker.actor.attachments = Array.from(this.inventory.slots.values(), (slot) => slot.part)
    for (const { part } of this.#bundle) this.walker.actor.attachments.push(part)
  }

  // Carry a gathering reward only between contact and stowing. Start each
  // piece at its exact ground transform and close the bundle around the grip.
  liftBundle(prop, count, pieces) {
    try {
      for (let i = 0; i < count; i++) {
        const part = this.layer.createPart(this.meshes[prop.mesh], { mount: new Float32Array(16) })
        const piece = pieces?.[i]
        this.#bundle.push({ start: piece?.matrix ?? new Matrix4(), destination: piece?.destination, part })
      }
    } catch (error) {
      this.stowBundle()
      throw error
    }
    this.#syncParts()
  }

  stowBundle() {
    for (const { part } of this.#bundle) part.destroy()
    this.#bundle = []
    this.#syncParts()
  }

  #gather(grip, forward, sign, { bundle: amount, settle }) {
    const centre = position(this.#bundle[0].start)
    this.#bundle.forEach(({ part, start, destination }, i) => {
      const angle = (i - (this.#bundle.length - 1) / 2) * 0.12
      const orientation = forward.clone().multiply(turn(Y, sign * 0.45 + angle)).multiply(turn(X, 1.12))
      const offset = new Vector3(angle * 0.19, 0, 0).applyQuaternion(forward)
      const point = position(start).sub(centre).lerp(offset, amount).add(grip)
      if (destination) {
        // Use the placed mesh's dimensions throughout the carry. Roll the
        // pieces into their final orientations as the fingers open.
        const end = new Vector3()
        const facing = new Quaternion()
        const scale = new Vector3()
        destination.decompose(end, facing, scale)
        point.lerp(end, settle)
        orientation.slerp(facing, settle)
        frame(point, orientation).scale(scale).toArray(part.mount)
      } else frame(point, rotation(start).slerp(orientation, amount)).toArray(part.mount)
    })
  }

  // Roll the sole onto the bank as it approaches the bed. Leave the upper
  // body on the waterline and release the foot as the knee tucks.
  fitFeet(skeleton, place, scale) {
    const { actor, plant } = this.walker
    if (!actor.bankSlope || actor.groundSlope || this.gesture) return
    const origin = new Vector3().fromArray(place, 12)
    const joints = this.#joints ??= Object.fromEntries(skeleton.names.map((name, i) => [name, i]))
    const bones = this.#bones ??= skeleton.names.map(() => new Matrix4())
    const { bankSlope: [dx, dz], bedOffset } = actor
    const normal = new Vector3(-dx, 1, -dz).normalize()
    for (const side of SIDES) {
      const index = (name) => joints[name + '.' + side]
      const bone = (name) => bones[index(name)].fromArray(skeleton.world, index(name) * 16)
      const thigh = bone('thigh')
      const foot = bone('foot')
      const toe = bone('toe')
      const ankle = position(foot)
      const offset = ankle.clone().sub(origin)
      const weight = smooth((0.34 - (offset.y - bedOffset) / scale) / 0.2)
      if (!weight) continue
      const target = ankle.clone()
      const tilt = new Quaternion().slerp(new Quaternion().setFromUnitVectors(Y, normal), weight)
      if (plant) {
        const facing = turn(Y, plant.heading)
        const stance = new Vector3(side === 'L' ? 0.13 : -0.13, 0, -0.019).multiplyScalar(scale).applyQuaternion(facing)
        stance.x += origin.x + plant.x - actor.position[0]
        stance.z += origin.z + plant.z - actor.position[2]
        stance.y = origin.y + bedOffset + 0.095 * scale
        target.lerp(stance, plant.weight)
        // Rotate the foot and toe as a unit from the authored pose to flat.
        const bind = new Matrix4().fromArray(skeleton.unbind, index('foot') * 16)
        const flat = facing.multiply(rotation(bind).invert()).multiply(rotation(foot).invert())
        tilt.multiply(new Quaternion().slerp(flat, plant.weight))
      }
      // Do not pull a recovering heel downhill before it takes weight.
      const rise = dx * (target.x - origin.x) + dz * (target.z - origin.z)
      const free = smooth((actor.afloat ?? 0) / 0.55) * (1 - (plant?.weight ?? 0))
      target.y += weight * (rise - free * Math.min(0, rise) + 0.095 * scale * (1 / normal.y - 1))
      const soften = 0.05 * scale * weight * smooth(Math.hypot(dx, dz) / 0.3)
      const end = fitLeg(thigh, bone('shin'), ankle, target, soften)
      const tip = position(toe).sub(ankle).applyQuaternion(tilt).add(end)
      foot.makeRotationFromQuaternion(rotation(foot).premultiply(tilt)).setPosition(end)
      toe.makeRotationFromQuaternion(rotation(toe).premultiply(tilt)).setPosition(tip)
      for (const name of ['thigh', 'shin', 'foot', 'toe']) {
        bones[index(name)].toArray(skeleton.world, index(name) * 16)
      }
    }
  }

  // Move the pelvis and bend the legs while retaining the clip's foot
  // transforms. Solve from the actual pose so both builds use their own lengths.
  #gesturePose(skeleton, forward, scale, pose, origin) {
    const bones = this.#bones
    const joints = this.#joints ??= Object.fromEntries(skeleton.names.map((name, i) => [name, i]))
    const shift = new Vector3(pose.lateral, -pose.drop, pose.shift).multiplyScalar(scale).applyQuaternion(forward)
    const pelvis = bones[joints.hips]
    const centre = position(pelvis)
    const yaw = turn(Y, pose.pelvis * 0.18)
    if (pose.hinge) yaw.multiply(turn(X.clone().applyQuaternion(forward), pose.hinge))
    const base = frame(centre.clone().add(shift), yaw)
      .multiply(new Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z))
    pelvis.premultiply(base)
    for (const side of SIDES) {
      const thigh = bones[joints['thigh.' + side]]
      const shin = bones[joints['shin.' + side]]
      const ankle = position(bones[joints['foot.' + side]])
      const hip = position(thigh)
      const knee = position(shin)
      const start = hip.clone().applyMatrix4(base)
      const pole = knee.clone().sub(hip)
      const lower = ankle.clone().sub(knee)
      // The bend plane comes from the unshifted clip. Using the translated
      // hip here can flip a nearly straight knee across the leg axis.
      const axis = ankle.clone().sub(hip).normalize()
      const bend = pole.clone().addScaledVector(axis, -axis.dot(pole))
      const foot = pose.feet?.[side]
      const target = ankle.clone()
      if (this.walker.sparring && this.walker.gait > 0.001) {
        // Redirect the walk clip's ankle swing into the travel direction.
        // Keep the lift, toe roll and original bend plane during a strafe.
        const { strideX, strideZ, gait } = this.walker
        const swing = ankle.clone().sub(origin).dot(Z.clone().applyQuaternion(forward)) * gait
        const open = (side === 'L' ? 1 : -1) * 0.16 * scale * gait
        const offset = new Vector3(0.48 * swing * strideX + open * Math.abs(strideX), 0, swing * (strideZ - 1))
        target.add(offset.applyQuaternion(forward))
      }
      if (pose.kneeOut) {
        const outward = X.clone().applyQuaternion(forward)
        bend.normalize().addScaledVector(outward, (side === 'L' ? 1 : -1) * pose.kneeOut * 1.8)
      }
      if (foot || pose.stepSide === (side === 'L' ? 1 : -1)) {
        const step = new Vector3(...(foot ?? [pose.stepX, pose.stepLift, pose.stepZ]))
          .multiplyScalar(scale).applyQuaternion(forward)
        target.add(step)
      }
      const solved = reach(start, target, bend, pole.length(), lower.length())
      if (this.walker.sparring && this.walker.gait > 0.001) target.copy(solved.wrist)
      if (!target.equals(ankle)) {
        const offset = target.clone().sub(ankle)
        for (const name of ['foot.', 'toe.']) {
          const bone = bones[joints[name + side]]
          bone.setPosition(position(bone).add(offset))
        }
      }
      align(thigh, pole, solved.elbow.clone().sub(start), start)
      align(shin, lower, target.clone().sub(solved.elbow), solved.elbow)
    }

    // Propagate each joint's additive transform to its children once. Keep
    // the gaze on the partner as the torso turns underneath.
    const transforms = []
    const right = X.clone().applyQuaternion(forward)
    const facing = Z.clone().applyQuaternion(forward)
    for (let i = 0; i < bones.length; i++) {
      const parent = skeleton.parents[i]
      let transform = i === joints.spine ? base : transforms[parent]
      if (!transform) continue
      const name = skeleton.names[i]
      let q
      if (name === 'spine' || name === 'chest' || name === 'neck') {
        const share = name === 'neck' ? -0.72 : name === 'chest' ? 0.53 : 0.29
        q = turn(Y, pose.twist * share).multiply(turn(right, pose.lean * (name === 'neck' ? -0.72 : 0.5)))
        if (pose.roll && name === 'spine') q.premultiply(turn(facing, pose.roll))
      } else if (name.startsWith('shoulder.')) {
        const sign = name.endsWith('.L') ? 1 : -1
        const leading = pose.lead?.support || sign === (pose.lead?.sign ?? -1)
        const guarding = pose.guard?.support || !pose.guard || sign === pose.guard.sign
        const raise = leading ? 0.13 * pose.ready + 0.18 * pose.lift : 0
        const brace = guarding ? 0.14 * pose.block + 0.12 * pose.guardHigh : 0
        const roll = (leading ? 0.18 * pose.accent : 0) + brace - 0.08 * pose.bounce
        q = turn(facing, sign * (raise + brace)).multiply(turn(Y, -sign * roll))
      } else if (name.startsWith('upperarm.') && !this.held(name.at(-1))) {
        const lead = name.endsWith('.R') && !pose.lead
        const sweep = lead ? 1.12 * pose.accent + pose.lift : 0.34 * pose.ready - 0.21 * pose.follow
        q = turn(Y, 0.55 * (pose.sweep + pose.guardSide))
          .multiply(turn(right, -sweep - 1.18 * pose.block - 0.42 * pose.reaction - 0.28 * pose.guardHigh))
        if (pose.hinge && !pose.hands[name.at(-1)]) q.premultiply(turn(right, -pose.hinge * 1.5))
      } else if (name.startsWith('forearm.') && !this.held(name.at(-1))) {
        const hinge = X.clone().transformDirection(bones[i]).transformDirection(transform)
        q = turn(hinge, -0.63 * pose.ready - 0.76 * pose.block - 0.3 * pose.accent + 0.24 * pose.extend)
      }
      if (q) {
        const pivot = position(bones[i]).applyMatrix4(transform)
        transform = frame(pivot, q)
          .multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
          .multiply(transform)
      }
      transforms[i] = transform
      bones[i].premultiply(transform)
    }
  }

  pose(skeleton, place, sizes) {
    const work = this.walker.work?.pose
    if (!this.inventory.slots.size && !this.#single && !this.gesture && !work) return
    const { actor, turnRate } = this.walker
    const root = new Matrix4().fromArray(place)
    const origin = position(root)
    const forward = rotation(root)
    const bones = this.#bones ??= skeleton.names.map(() => new Matrix4())
    for (let i = 0; i < bones.length; i++) bones[i].fromArray(skeleton.world, i * 16)
    const pose = work ?? this.gesture
    if (pose) this.#gesturePose(skeleton, forward, sizes.legs, pose, origin)
    if (work) {
      for (const side of SIDES) {
        const target = work.hands[side]
        if (!target || this.held(side)) continue
        const { sign, arm } = armFor(actor, side, { carry: low })
        const point = new Vector3(...target.point).multiplyScalar(sizes.legs).applyQuaternion(forward).add(origin)
        // The target is the centre of the bundle. Place the curling fingers
        // over the bark, then mount the pieces relative to the solved palm.
        const clearance = target.bundle === undefined ? 0 : 0.045 * sizes.length[arm[2]] + 0.02
        point.y += clearance
        const hand = forward.clone().multiply(turn(X, target.pitch ?? Math.PI / 2)).multiply(turn(Y, Math.PI))
        // With a hand braced close to the shoulder, a backward pole
        // crosses the wrist axis. Keep the elbow out as the hand rises.
        const bend = work.feet ? new Vector3(sign, -0.75, -0.25) : null
        const grip = armPose(bones, arm, sign, point, hand, forward, target.weight, 0, 0, bend)
        grip.y -= clearance
        if (this.#bundle.length && target.bundle !== undefined) this.#gather(grip, forward, sign, target)
      }
    }
    // Left first, leaving the right palm free for the subsequent brace.
    const slots = [...this.inventory.slots.values()]
    if (this.#single?.pickup) slots.push(this.#single.slot)
    for (const slot of slots) {
      const { prop, sign, arm, part, grip, support } = slot
      let t = this.#progress - (slot.sign < 0 && this.inventory.slots.has('L') ? 1 : 0)
      if (this.#single) t = slot === this.#single.slot ? this.#progress : 0
      const shoulder = position(bones[arm[0]])
      const scale = sizes.length[arm[0]]
      const { point, hand } = carryPose(actor, shoulder, sign, prop.carry, forward, scale, turnRate)
      const target = work?.hands[slot.side]
      if (target) {
        const goal = new Vector3(...target.point).multiplyScalar(sizes.legs).applyQuaternion(forward).add(origin)
        point.lerp(goal, target.weight)
        const tilt = forward.clone()
          .multiply(turn(Y, target.yaw ?? 0))
          .multiply(turn(X, target.pitch))
          .multiply(turn(Y, target.spin ?? 0))
          .multiply(grip.clone().invert())
        hand.slerp(tilt, target.weight)
      }
      if (this.gesture) {
        const offset = offsetFor(this.gesture, slot)
        const delta = new Vector3(-sign * offset.across, offset.up, offset.forward)
        point.addScaledVector(delta.applyQuaternion(forward), scale)
        const right = X.clone().applyQuaternion(forward)
        hand.premultiply(turn(right, offset.pitch)).premultiply(turn(Y, sign * offset.yaw))
      }
      // Both hands follow one moving frame. Free the supporting arm as the
      // body lowers so the existing brace and reach clips can take over.
      const height = (bones[0].elements[13] - origin.y) / sizes.legs
      const together = support ? (actor.groundSlope ? smooth((height - 0.54) / 0.3) : 1) : 0
      if (support) {
        const middle = position(bones[support.arm[0]]).sub(shoulder).multiplyScalar(0.5)
        middle.addScaledVector(X.clone().applyQuaternion(forward), -sign * 0.11 * scale)
        point.addScaledVector(middle, together)
      }
      if (this.gesture) alignContact(this.gesture, slot, origin, forward, point, hand, this.walker.sparring?.position)
      if (actor.groundSlope) {
        const lateral = X.clone().applyQuaternion(forward).multiplyScalar(sign)
        const clearance = 0.34 - point.clone().sub(origin).dot(lateral)
        point.addScaledVector(lateral, Math.max(0, clearance) * (1 - together))
      }
      const ground = placement(slot, origin, forward, this.#restScale)
      hand.slerp(ground.hand, smooth(t / 0.47))
      point.y = Math.max(point.y, origin.y + (prop.rest.face > 0 ? 0.29 : 0.4))
      point.lerp(ground.point, smooth(t / CONTACT))
      // Ease the fingers away before the elbow folds back towards the body.
      point.y += 0.23 * smooth((t - RELEASE) / 0.15)
      point.y += 0.14 * smooth(t / 0.25) * smooth((CONTACT - t) / 0.26)
      const weight = smooth((1 - t) / 0.39)
      const reachDown = smooth(t / 0.34) * weight * prop.rest.face
      const brace = slot === this.gesture?.guard ? this.gesture.block : 0
      const centre = weight ? armPose(bones, arm, sign, point, hand, forward, weight, reachDown, brace) : ground.point
      centre.lerp(ground.point, smooth((t - CONTACT) / (RELEASE - CONTACT)))
      const orientation = hand.multiply(grip)
      if (together) {
        const target = new Vector3(...prop.support).applyQuaternion(orientation).add(centre)
        const palm = orientation.clone().multiply(turn(Y, Math.PI)).multiply(support.grip.clone().invert())
        armPose(bones, support.arm, support.sign, target, palm, forward, together, 0, brace)
      }
      if (actor.groundSlope) {
        // Match the support plane without shearing the rigid mesh.
        const contact = Math.min(1, Math.max(0, (0.88 - height) / 0.36))
        const settle = smooth(t / 0.48)
        onSlope(centre, orientation, origin, actor.groundSlope, prop.rest.height, contact, settle)
      }
      if (this.#single?.slot === slot && t >= CONTACT) part.mount.set(this.#single.mount)
      else frame(centre, orientation).toArray(part.mount)
    }
    bones.forEach((bone, i) => bone.toArray(skeleton.world, i * 16))
  }
}
