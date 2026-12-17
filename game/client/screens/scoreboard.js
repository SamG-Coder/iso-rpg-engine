import { MOVES, EVASIONS } from '../../characters/duet.js'
import { GOAL } from '../../characters/fighter.js'

function show(node, text) {
  if (node.textContent !== text) node.textContent = text
}

export class Scoreboard {
  constructor(sparring) {
    this.sparring = sparring
    this.panel = document.createElement('section')
    this.panel.className = 'scoreboard'
    this.panel.hidden = true
    this.panel.innerHTML = '<strong></strong><output></output><div></div><div></div><div></div>'
    const [score, status, attacks, guards, dodges] = this.panel.children
    this.score = score
    this.status = status
    this.rows = [attacks, guards, dodges]
    this.controls = []
    const add = (row, name, action, available) => {
      const button = document.createElement('button')
      button.textContent = name
      button.onclick = () => {
        if (sparring.active) action(...sparring.players)
        this.update()
      }
      row.append(button)
      this.controls.push({ button, available })
      return button
    }
    for (const move of MOVES) {
      add(attacks, move.name + ' ' + move.cost + '%', (hero) => hero.attack(move), (hero) => hero.canAttack(move))
    }
    add(attacks, 'Feint', (hero) => hero.feint(), (hero) => hero.canFeint)
    const canGuard = (hero) => hero.ready && hero.afford(hero.guardCost)
    this.guard = add(guards, 'Guard', (hero, npc) => hero.guard(npc.move), canGuard)
    this.zones = MOVES.map((move) =>
      add(guards, 'Guard ' + move.zone, (hero) => hero.guard(move), canGuard),
    )
    for (const move of EVASIONS) {
      add(dodges, move.name + ' ' + move.cost + '%', (hero) => hero.dodge(move),
        (hero) => hero.canDodge(move))
    }
    this.leave = document.createElement('button')
    this.leave.textContent = 'Leave'
    this.leave.onclick = () => sparring.stop()
    this.panel.append(this.leave)
    document.body.append(this.panel)
  }

  update() {
    const { target, result, players, active, status } = this.sparring
    if (this.panel.hidden === !!(target || result)) this.panel.hidden = !target && !result
    if (this.panel.hidden) return
    const [hero, opponent] = players
    show(this.score, hero.name + ' ' + hero.score + ' · ' + opponent.score + ' ' + opponent.name + ' · First to ' + GOAL)
    const queued = hero.queue.map((move) => move.name).join(' → ')
    show(this.status, queued ? status + ' · Next ' + queued : status)
    if (this.leave.hidden === !!target) this.leave.hidden = !target
    for (const row of this.rows) if (row.hidden === active) row.hidden = !active
    if (!active) return
    if (this.hero !== hero) {
      this.hero = hero
      this.guard.hidden = hero.narrow
      this.guard.textContent = 'Guard ' + hero.guardCost + '%'
      this.zones.forEach((zone, index) => {
        zone.hidden = !hero.narrow
        zone.textContent = 'Guard ' + MOVES[index].zone + ' ' + hero.guardCost + '%'
      })
    }
    for (const { button, available } of this.controls) {
      const disabled = !available(hero)
      if (button.disabled !== disabled) button.disabled = disabled
    }
  }
}
