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
    this.panel.innerHTML = '<strong></strong><output></output>'
    this.score = this.panel.querySelector('strong')
    this.status = this.panel.querySelector('output')
    this.leave = document.createElement('button')
    this.leave.textContent = 'Leave'
    this.leave.onclick = () => sparring.stop()
    this.panel.append(this.leave)
    document.body.append(this.panel)
  }

  update() {
    const { target, result, players, status } = this.sparring
    if (this.panel.hidden === !!(target || result)) this.panel.hidden = !target && !result
    if (this.panel.hidden) return
    const [hero, opponent] = players
    show(this.score, hero.name + ' ' + hero.score + ' · ' + opponent.score + ' ' + opponent.name + ' · First to ' + GOAL)
    show(this.status, status)
    this.leave.hidden = !target
  }
}
