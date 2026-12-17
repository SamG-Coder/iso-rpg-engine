import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { CONTACT, MOVES, EVASIONS } from './duet.js'
import { GOAL } from './fighter.js'
import { Skills, threshold } from './skills.js'
import { Sparring } from './sparring.js'
import { Walker } from './walker.js'
import { Hands, PROPS } from './hands.js'
import { Npc } from './npc.js'
import { compose, loadModel } from '../../engine/model.js'

const { motions } = JSON.parse(readFileSync(new URL('../assets/hero/parts.json', import.meta.url)))

function match(random = () => 0.8) {
  const land = {
    isFree: () => true, height: () => 0, depth: () => 0, lineCost: () => 1,
    restSlope: () => [0, 0], slide: (_, goal) => goal, findPath: (_, goal) => [goal],
  }
  const layer = { createPart: () => ({ destroy() {} }), ground: new Set() }
  function participant() {
    const actor = { position: [0, 0, 0], heading: 0, skeleton: { names: [] } }
    const walker = new Walker(actor, motions, land)
    actor.rig = new Hands(walker, layer, PROPS)
    return walker
  }
  const hero = participant()
  const npc = new Npc('Edmund', participant(), [[3, 0]])
  npc.actor.rig.equip('L', 'shield')
  npc.actor.rig.equip('R', 'sword')
  const game = new Sparring(hero, random)
  function tick(seconds) {
    hero.update(seconds)
    game.update(seconds)
    npc.update(seconds, hero.actor, game.target === npc)
  }
  return { hero, npc, game, tick }
}

function ready(item, side = 'R', random, skills) {
  const scene = match(random)
  const { hero, npc, game, tick } = scene
  if (skills) game.skills = skills
  if (item) hero.actor.rig.equip(side, item)
  assert.ok(game.start(npc))
  for (let i = 0; i < 300 && !game.active; i++) tick(1 / 60)
  assert.ok(game.active)
  const [player, opponent] = game.players
  return { ...scene, player, opponent }
}

for (const rate of [10, 60, 144]) {
  test('both participants play a complete bout without action input at ' + rate + ' Hz', () => {
    const { hero, npc, game, tick, player, opponent } = ready('greatsword')
    assert.equal(game.start(npc), false)
    for (let i = 0; i < rate * 20 && game.target; i++) tick(1 / rate)
    assert.equal(game.result, 'You win')
    assert.equal(player.score, GOAL)
    assert.equal(opponent.score, 1)
    assert.ok(opponent.serial > 0)
    assert.equal(hero.actor.rig.gesture, null)
    assert.equal(npc.actor.rig.gesture, null)
    assert.equal(hero.actor.attachments.length, 1)
    assert.ok(game.start(npc))
    assert.equal(game.players[1].score, 0)
  })

  test('walking out of reach cancels contact and Edmund catches up at ' + rate + ' Hz', () => {
    const { hero, npc, game, tick, player, opponent } = ready('sword')
    const start = npc.actor.position[0]
    for (let i = 0; i < rate; i++) tick(1 / rate)
    assert.ok(opponent.incoming)
    hero.steer = [-1, 0]
    for (let i = 0; i < rate; i++) tick(1 / rate)
    assert.ok(game.active)
    assert.ok(npc.actor.position[0] < start)
    assert.equal(opponent.lastOutcome, 'Miss')
    assert.equal(opponent.score, 0)
    assert.equal(player.score, 0)
    hero.steer = null
    hero.path = [[hero.actor.position[0], 1]]
    for (let i = 0; i < rate * 4; i++) tick(1 / rate)
    assert.ok(game.active)
    assert.ok(hero.actor.position[2] > 0.85)
    assert.ok(player.score + opponent.score > 0)
    game.stop()
    assert.equal(npc.walker.path.length, 0)
    assert.equal(hero.actor.rig.gesture, null)
  })

  test('a three-move chain charges on start and interrupts the NPC at ' + rate + ' Hz', () => {
    const { hero, player, opponent, game, tick } = ready('greatsword')
    for (const move of MOVES.slice(0, 3)) assert.ok(player.attack(move))
    assert.equal(player.attack(MOVES[3]), false)
    assert.equal(hero.stamina, 0.88)
    for (let i = 0; i < 3.5 * rate; i++) tick(1 / rate)
    assert.equal(player.score, 3)
    assert.ok(game.active)
    assert.equal(player.serial, 3)
    assert.equal(opponent.score, 0)
    assert.ok(hero.stamina < 0.8)
  })
}

test('a loss grants practice once, leaving before the result grants nothing', () => {
  for (const leave of [true, false]) {
    const { game, tick, player, opponent, npc } = ready()
    player.trainer = null
    for (let i = 0; i < 1200 && game.active; i++) tick(1 / 60)
    assert.equal(opponent.score, GOAL)
    assert.equal(game.skills.revision, 0)
    if (leave) game.stop()
    tick(1)
    tick(1)
    assert.equal(game.skills.revision, leave ? 0 : 1)
    assert.equal(npc.skills.revision, 0)
    if (leave) assert.equal(game.reward, null)
    else {
      assert.equal(game.result, 'Edmund wins')
      assert.deepEqual(game.reward.gained, { Strength: 4, Defence: 4, Technique: 4 })
    }
  }
})

function trained(level) {
  const xp = threshold(level)
  return new Skills({ xp: { Strength: xp, Defence: xp, Technique: xp } })
}

test('Conditioning discounts the start and Second Wind triggers once on a clean hit', () => {
  const { player, opponent, hero } = ready(null, 'R', undefined, trained(10))
  hero.stamina = 0.4
  for (const move of [MOVES[3], MOVES[2]]) {
    const before = hero.stamina
    assert.ok(player.attack(move))
    const cost = move.cost * 0.955 - (move.high ? 2 : 0)
    assert.ok(Math.abs(hero.stamina - (before - cost / 100)) < 1e-9)
    player.advance(move.seconds * CONTACT)
    const atContact = hero.stamina
    player.contact(opponent, false)
    player.contact(opponent, false)
    assert.equal(hero.stamina, atContact + (move.high ? 0.03 : 0))
    player.advance(move.seconds)
  }
  assert.equal(player.score, 2)
  assert.deepEqual(player.practice, { Strength: 6, Technique: 3, Defence: 0 })
})

test('Steady Guard, Endurance and Counter apply on a successful block', () => {
  const { game, npc, hero, tick } = match()
  game.skills = trained(10)
  npc.skills = trained(20)
  assert.ok(game.start(npc))
  for (let i = 0; i < 300 && !game.active; i++) tick(1 / 60)
  const [player, opponent] = game.players
  const move = MOVES[0]
  assert.ok(opponent.attack(move))
  assert.ok(player.guard(move))
  assert.equal(hero.stamina, 1 - 8 * 0.955 / 100)
  player.advance(move.seconds * CONTACT)
  opponent.advance(move.seconds * CONTACT)
  const guard = hero.stamina
  const attack = npc.walker.stamina
  opponent.contact(player, false)
  assert.equal(hero.stamina, guard + 0.02)
  assert.equal(npc.walker.stamina, attack + 0.02)
  assert.equal(player.practice.Defence, 6)
  player.trainer.update(0.01, player, opponent)
  player.advance(move.seconds * (1 - CONTACT))
  player.trainer.update(0.01, player, opponent)
  assert.equal(player.mode, 'attack')
})

test('Composure needs a real evasion and Economy refunds only a valid feint', () => {
  const { player, opponent, hero } = ready(null, 'R', undefined, trained(15))
  assert.ok(player.attack(MOVES[2]))
  const attack = hero.stamina
  assert.ok(player.feint())
  assert.equal(player.feint(), false)
  assert.equal(hero.stamina, attack + 0.03)
  assert.ok(opponent.attack(MOVES[0]))
  assert.ok(player.dodge(EVASIONS[0]))
  assert.equal(hero.stamina, attack + 0.03 - EVASIONS[0].cost * 0.93 / 100)
  player.advance(0.4)
  player.sample(opponent)
  opponent.advance(MOVES[0].seconds * CONTACT)
  const dodge = hero.stamina
  opponent.contact(player, false)
  assert.equal(player.practice.Defence, 6)
  assert.equal(hero.stamina, dodge + 0.03)
})

test('Resolve survives regroup and Last Stand responds at match point', () => {
  for (const level of [14, 15, 19, 20]) {
    const { player, opponent } = ready(null, 'R', () => 0.49, trained(level))
    if (level < 19) {
      opponent.attack(MOVES[0])
      opponent.advance(1)
      opponent.contact(player, false)
      player.trainer.regroup(0.7)
      player.trainer.update(0.01, player, opponent)
      player.advance(1)
      opponent.advance(1)
    } else {
      opponent.score = GOAL - 1
    }
    opponent.attack(MOVES[1])
    opponent.advance(0.4)
    player.trainer.update(1.5, player, opponent)
    assert.equal(player.mode, level === 15 || level === 20 ? 'guard' : 'attack')
  }
})

test('Read Patterns detects alternating moves and Adapt changes a blocked opening', () => {
  for (const level of [4, 5, 9, 10]) {
    const { player, opponent } = ready(null, 'R', () => 0.5, trained(level))
    if (level < 9) {
      for (const move of [MOVES[0], MOVES[1]]) {
        opponent.attack(move)
        opponent.advance(0.16)
        player.trainer.update(0.16, player, opponent)
        opponent.feint()
      }
      opponent.attack(MOVES[0])
      opponent.advance(0.4)
      player.trainer.update(0.5, player, opponent)
      assert.equal(player.mode, level === 5 ? 'guard' : 'attack')
    } else {
      player.blocksFaced = 2
      player.trainer.random = () => 0.9
      player.trainer.update(1, player, opponent)
      assert.equal(player.move, level === 10 ? MOVES[2] : MOVES[3])
    }
  }
})

test('Momentum extends overheads and Flow extends ordinary hits', () => {
  for (const level of [14, 15, 19, 20]) {
    const { player, opponent, tick } = ready(null, 'R', () => 0.25, trained(level))
    opponent.trainer.update = () => {}
    const move = level < 19 ? MOVES[3] : MOVES[0]
    player.attack(move)
    tick(move.seconds * 0.8)
    assert.equal(player.score, 1)
    assert.equal(player.depth, level === 15 || level === 20 ? 2 : 1)
  }
})

test('a late automatic follow-up still forces a regroup on its second hit', () => {
  const { game, player, opponent, tick } = ready()
  opponent.trainer.update = () => {}
  // Permit a follow-up but skip the early queue window.
  game.random = () => 0
  player.trainer.random = () => 0.8
  const opener = MOVES[0]
  player.attack(opener)
  tick(opener.seconds * 0.99)
  assert.equal(player.serial, 2)
  assert.equal(player.score, 1)
  tick(player.move.seconds - player.elapsed + 0.05)
  assert.equal(player.score, 2)
  assert.equal(player.mode, 'idle')
  assert.equal(player.serial, 2)
  tick(0.6)
  assert.equal(player.serial, 3)
  assert.equal(player.depth, 1)
})

test('automatic sparring finds a playable stance across a walkable slope', () => {
  const { hero, npc, game, tick } = match()
  hero.land.height = (x) => (x - 3) * 0.45
  hero.actor.position[1] = hero.land.height(0)
  assert.ok(game.start(npc))
  for (let i = 0; i < 60 * 20 && game.target; i++) tick(1 / 60)
  assert.match(game.result, /win/)
})

test('a feint cancels scoring and a queued replacement starts from the current pose', () => {
  const { player, tick } = ready('sword')
  player.attack(MOVES[0])
  tick(0.38)
  player.attack(MOVES[3])
  const prior = player.pose.twist
  assert.ok(player.feint())
  assert.equal(player.move, MOVES[3])
  tick(1 / 120)
  assert.ok(Math.abs(player.pose.twist - prior) < 0.01)
  assert.ok(player.feint())
  tick(0.8)
  assert.equal(player.score, 0)
  assert.equal(player.impact, null)
  assert.equal(player.queue.length, 0)
})

test('a reversal keeps the outgoing velocity and passes through centre with the arms raised', () => {
  for (const side of ['L', 'R']) for (const direction of [0, 1]) for (const buffered of [true, false]) {
    const { player, tick } = ready('sword', side)
    const next = MOVES[1 - direction]
    player.attack(MOVES[direction])
    tick(47 / 120)
    const before = player.pose.sweep
    tick(1 / 120)
    const turning = player.pose.sweep
    if (buffered) player.attack(next)
    assert.ok(player.feint())
    tick(1 / 120)
    const speed = turning - before
    assert.ok(Math.abs(player.pose.sweep - turning - speed) < Math.abs(speed) * 0.25)
    if (!buffered) {
      tick(0.075)
      assert.ok(player.attack(next))
    }
    for (let i = 0; i < 24; i++) {
      tick(1 / 60)
      assert.ok(player.pose.ready > 0.45)
    }
    assert.ok(player.pose.sweep * next.side > 0.8)
    assert.equal(player.score, 0)
  }
})

test('a feint can join a step, Guard and a new move during recovery', () => {
  const { player, opponent } = ready('greatsword')
  function tick(seconds) {
    for (let i = 0; i < Math.round(seconds * 120); i++) {
      player.advance(1 / 120)
      player.sample(opponent)
    }
  }
  assert.ok(player.attack(MOVES[0]))
  tick(0.35)
  assert.ok(player.feint())
  assert.ok(player.dodge(EVASIONS[0]))
  tick(0.73)
  assert.equal(player.canDodge(EVASIONS[1]), false)
  const lateral = player.pose.lateral
  assert.ok(player.guard(MOVES[2]))
  tick(1 / 120)
  assert.ok(Math.abs(player.pose.lateral - lateral) < 0.02)
  tick(0.63)
  assert.equal(player.mode, 'recover')
  assert.ok(player.attack(MOVES[3]))
  tick(1 / 120)
  assert.ok(player.pose.block > 0.9)
  assert.equal(player.score, 0)
})

test('a clash resolves once, stops both chains and applies spring motion to both', () => {
  const { player, opponent, tick } = ready('sword')
  for (const actor of [player, opponent]) {
    actor.attack(MOVES[0])
    actor.attack(MOVES[1])
  }
  tick(1)
  for (const actor of [player, opponent]) {
    assert.equal(actor.lastOutcome, 'Clash')
    assert.equal(actor.score, 0)
    assert.ok(actor.pose.bounce > 0)
    assert.equal(actor.pose.stop, 0)
    assert.equal(actor.queue.length, 0)
  }
})

test('general Guard follows a later visible cue without restarting its clock', () => {
  const { player, opponent, tick } = ready('shield')
  player.guard(MOVES[0])
  opponent.attack(MOVES[2])
  tick(0.1)
  assert.equal(player.move, MOVES[0])
  tick(0.1)
  assert.equal(player.move, MOVES[2])
  assert.ok(Math.abs(player.elapsed - 0.2) < 1e-8)
  tick(0.61)
  assert.equal(opponent.lastOutcome, 'Blocked')
})

test('Edmund reacts after a delay and cannot see the second buffered move', () => {
  for (const move of MOVES) {
    const { player, opponent, tick } = ready('sword', 'L', () => 0.1)
    player.trainer = null // Script the hero's exact inputs for this exchange.
    player.attack(MOVES[1])
    player.attack(move)
    tick(0.3)
    assert.equal(opponent.mode, 'idle')
    tick(0.2)
    assert.equal(opponent.mode, 'guard')
    assert.equal(opponent.move, MOVES[1])
    tick(0.5)
    assert.equal(player.score, 0)
    assert.equal(player.queue.length, 0)
    assert.equal(opponent.blocked, true)
  }
})

test('repeating a visible move increases the NPC response probability', () => {
  const { player, opponent, tick } = ready('sword', 'R', () => 0.51)
  player.attack(MOVES[0])
  tick(0.5)
  assert.equal(opponent.mode, 'attack')
  player.attack(MOVES[0])
  tick(1.5)
  assert.equal(opponent.mode, 'guard')
})

test('both lead hands use the narrower two-handed window and mirrored game directions', () => {
  for (const side of ['L', 'R']) for (const move of MOVES) for (const guard of MOVES) {
    const { hero, player, opponent, tick } = ready('greatsword', side)
    player.trainer = null
    opponent.attack(move)
    tick(move.seconds * 0.58 - 0.34)
    assert.ok(player.guard(guard))
    assert.equal(hero.stamina, 0.9)
    assert.equal(player.guard(guard), false)
    tick(0.4)
    assert.equal(opponent.score === 0, move.zone === guard.zone)
  }
  for (const item of ['greatsword', 'shield']) {
    const { hero, player, opponent, tick } = ready(item)
    player.trainer = null
    opponent.attack(MOVES[0])
    tick(0.15)
    player.guard(MOVES[0])
    assert.equal(hero.stamina, item === 'greatsword' ? 0.9 : 0.92)
    tick(0.85)
    assert.equal(opponent.score === 0, item === 'shield')
  }
})

test('dodges use the animated displacement and blocked steps spend nothing', () => {
  for (const dodge of EVASIONS) {
    const { hero, player, opponent, tick } = ready()
    opponent.attack(MOVES[0])
    tick(0.55)
    assert.ok(player.canDodge(dodge))
    assert.ok(player.dodge(dodge))
    assert.equal(hero.stamina, 1 - dodge.cost / 100)
    tick(0.45)
    assert.equal(opponent.lastOutcome, 'Miss', dodge.name)
    assert.equal(opponent.impact, null)
  }
  for (const blocked of [{ isFree: () => false }, { lineCost: () => Infinity }, { height: () => 0.07 }]) {
    const { hero, player } = ready()
    Object.assign(hero.land, blocked)
    assert.equal(player.canDodge(EVASIONS[0]), false)
    assert.equal(player.dodge(EVASIONS[0]), false)
    assert.equal(hero.stamina, 1)
  }
})

test('evasion keeps both shins at clip length and the supporting foot planted', async (t) => {
  const model = new URL('../assets/hero/human.glb', import.meta.url)
  t.mock.method(globalThis, 'fetch', async () => new Response(readFileSync(model)))
  const { skeleton } = await loadModel(model)
  const place = new Float32Array(16)
  compose(place, 0, [0, 0, 0], 0, [0, 0, 0, 1], 0)
  function point(name) {
    const offset = skeleton.names.indexOf(name) * 16 + 12
    return skeleton.world.slice(offset, offset + 3)
  }
  function shinLength(side) {
    const foot = point('foot.' + side)
    const shin = point('shin.' + side)
    return Math.hypot(...foot.map((value, i) => value - shin[i]))
  }
  for (const move of EVASIONS) {
    const { hero, player, tick } = ready()
    hero.actor.skeleton = skeleton
    assert.ok(player.dodge(move))
    for (let i = 0; i < 52; i++) {
      tick(1 / 60)
      const { motion, rig } = hero.actor
      skeleton.pose(motion, place)
      const support = move.side > 0 ? 'foot.R' : 'foot.L'
      const planted = point(support)
      const lengths = ['L', 'R'].map(shinLength)
      skeleton.pose(motion, place, undefined, rig)
      assert.deepEqual(point(support), planted)
      assert.ok(Math.abs(shinLength('L') - lengths[0]) < 1e-6)
      assert.ok(Math.abs(shinLength('R') - lengths[1]) < 1e-6)
    }
  }
})

test('insufficient stamina stops a chain at the link and refuses actions until recovered', () => {
  const { hero, player, tick } = ready()
  hero.stamina = 0.13
  assert.equal(player.attack(MOVES[3]), false)
  player.attack(MOVES[0])
  assert.equal(player.attack(MOVES[0]), false)
  tick(0.16)
  assert.ok(player.feint())
  assert.equal(player.guard(MOVES[0]), false)
  assert.equal(player.dodge(EVASIONS[0]), false)
  tick(0.85)
  assert.ok(hero.stamina > 0.08)
})

test('ordinary movement takes over the approach, and equipment or Rest ends a bout', () => {
  const { hero, npc, game, tick } = match()
  game.start(npc)
  const path = [[0, 5]]
  hero.path = path
  tick(0.1)
  assert.ok(game.active)
  assert.equal(hero.path, path)
  game.stop()
  assert.equal(hero.path, path)
  for (const cancel of [() => hero.actor.rig.equip('L', 'sword'), () => hero.rest()]) {
    assert.ok(game.start(npc))
    for (let i = 0; i < 150; i++) tick(1 / 60)
    assert.ok(npc.actor.rig.gesture)
    cancel()
    tick(0.1)
    assert.equal(game.target, null)
    assert.equal(npc.actor.rig.gesture, null)
    assert.equal(hero.actor.rig.gesture, null)
  }
  assert.equal(hero.action, 'lie-down')
  assert.equal(game.start(npc), false)
})

test('blocked approaches leave the existing path alone', () => {
  const { hero, npc, game } = match()
  hero.land.isFree = () => false
  hero.path = [[3, 2]]
  assert.equal(game.start(npc), false)
  assert.deepEqual(hero.path, [[3, 2]])
})
