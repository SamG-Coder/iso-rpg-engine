// The rig's +Y runs down each bone. On a hand +Z points towards the thumb.
// Props are authored with +Y along the handle and +Z out of the decorated face.
import { Matrix4, Quaternion, Ray, Vector3 } from 'three'
import { VERTEX_BYTES } from '../../engine/model.js'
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
const low = { drop: 0.52, forward: 0.12, swing: 0.095, pitch: 1.05, yaw: 0.32, grip: 0 }
const high = { drop: 0.47, forward: 0.13, swing: 0.04, pitch: 0.64, yaw: -0.06, grip: 0.29 }
const shared = { drop: 0.29, forward: 0.36, advance: 0.025, swing: 0.024, pitch: 0.74, yaw: 0.28, grip: 0 }
export const PROPS = {
  sword: {
    name: 'Sword',
    mesh: 'sword',
    carry: low,
    rest: { side: 0.46, forward: 0.28, height: 0.032, face: 1, span: 0.12, end: 0.68 },
  },
  longsword: {
    name: 'Longsword',
    mesh: 'longsword',
    carry: { ...low, swing: 0.065, pitch: 1.14 },
    rest: { side: 0.46, forward: 0.28, height: 0.032, face: 1, span: 0.115, end: 0.89 },
  },
  greatsword: {
    name: 'Two-handed sword',
    mesh: 'greatsword',
    twoHanded: true,
    support: [0, -0.14, 0],
    carry: shared,
    rest: { side: 0.46, forward: 0.28, height: 0.032, face: 1, span: 0.17, rear: 0.29, end: 1.01 },
  },
  shield: {
    name: 'Shield',
    mesh: 'shield',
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

// Swing the bone without losing its roll. Blend back into the original clip
// from the shoulder outwards so the bones stay connected during release.
function armPose(bones, arm, side, point, hand, forward, weight, reachDown) {
  const [upper, lower, palm, fingers, tips] = arm.map((index) => bones[index])
  const start = position(upper)
  const a = start.distanceTo(position(lower))
  const b = position(lower).distanceTo(position(palm))
  const length = position(palm).distanceTo(position(fingers))
  const offset = new Vector3(side * 0.29, 0.78, 0).multiplyScalar(length).applyQuaternion(hand)
  const pole = new Vector3(side * (0.45 - reachDown * 1.3), -0.42 + 1.2 * reachDown, -1).applyQuaternion(forward)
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
  const lift = 0.16 * run + carry.swing * 0.2 * beat
  const point = new Vector3(side * 0.14 - turnRate * 0.035, lift - carry.drop, carry.forward + carry.swing * beat + (carry.advance ?? 0.13) * run)
  point.multiplyScalar(scale).applyQuaternion(forward).add(shoulder)
  const hand = forward.clone().multiply(turn(Y, side * carry.yaw - turnRate * 0.17))
  hand.multiply(turn(X, Math.PI / 2 + carry.pitch - carry.swing * 1.3 * beat - 0.46 * run)).multiply(turn(Y, Math.PI))
  return { point, hand }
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
  const grip = turn(Z, -sign * prop.carry.grip).multiply(turn(X, Math.PI / 2)).multiply(turn(Y, -sign * Math.PI / 2))
  return { side, arm, sign, grip }
}

function slotFor(actor, side, instance, part) {
  const { prop } = instance
  const support = prop.twoHanded ? armFor(actor, otherHand(side), prop) : null
  return { ...armFor(actor, side, prop), prop, instance, part, support }
}

// Transform the click ray once per rigid mesh. Rigid transforms preserve
// distance, so the closest triangle wins even when two silhouettes overlap.
function hitDistance(ray, mount, mesh) {
  if (!mesh?.indices) return Infinity
  const local = ray.clone().applyMatrix4(new Matrix4().fromArray(mount).invert())
  const vertices = new Float32Array(mesh.vertices)
  const triangle = [new Vector3(), new Vector3(), new Vector3()]
  const point = new Vector3()
  let nearest = Infinity
  for (let i = 0; i < mesh.indices.length; i += 3) {
    for (let j = 0; j < 3; j++) triangle[j].fromArray(vertices, mesh.indices[i + j] * (VERTEX_BYTES / 4))
    if (local.intersectTriangle(...triangle, false, point)) nearest = Math.min(nearest, local.origin.distanceTo(point))
  }
  return nearest
}

export class Hands {
  inventory = new Inventory()
  #progress = 0
  #restScale = 1
  #single = null

  constructor(walker, layer, meshes) {
    Object.assign(this, { walker, layer, meshes })
  }

  held(side) {
    return this.inventory.at(side)?.prop
  }

  get transferTime() {
    return this.#single ? BEAT : this.inventory.slots.size * BEAT
  }

  // Only use the forgiving ground target when the pointer misses every mesh.
  itemAt(x, z, y = this.walker.land.height(x, z), toEye) {
    const direction = toEye ? new Vector3(...toEye) : Y.clone()
    const ray = new Ray(new Vector3(x, y, z).addScaledVector(direction, 2), direction.negate())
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
    return this.walker.approachItem(plan, () => {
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
  }

  pose(skeleton, place, sizes) {
    if (!this.inventory.slots.size && !this.#single) return
    const { actor, turnRate } = this.walker
    const root = new Matrix4().fromArray(place)
    const origin = position(root)
    const forward = rotation(root)
    const bones = skeleton.names.map((_, i) => new Matrix4().fromArray(skeleton.world, i * 16))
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
      // Both hands follow one moving frame. Free the supporting arm as the
      // body lowers so the existing brace and reach clips can take over.
      const height = (bones[0].elements[13] - origin.y) / sizes.legs
      const together = support ? (actor.groundSlope ? smooth((height - 0.54) / 0.3) : 1) : 0
      if (support) {
        const middle = position(bones[support.arm[0]]).sub(shoulder).multiplyScalar(0.5)
        middle.addScaledVector(X.clone().applyQuaternion(forward), -sign * 0.11 * scale)
        point.addScaledVector(middle, together)
      }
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
      const centre = weight ? armPose(bones, arm, sign, point, hand, forward, weight, reachDown) : ground.point
      centre.lerp(ground.point, smooth((t - CONTACT) / (RELEASE - CONTACT)))
      const orientation = hand.multiply(grip)
      if (together) {
        const target = new Vector3(...prop.support).applyQuaternion(orientation).add(centre)
        const palm = orientation.clone().multiply(turn(Y, Math.PI)).multiply(support.grip.clone().invert())
        armPose(bones, support.arm, support.sign, target, palm, forward, together, 0)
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
