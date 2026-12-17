import { GOAL } from '../../characters/fighter.js'
import { SKILLS } from '../../characters/skills.js'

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
    this.training = document.createElement('div')
    this.training.className = 'training-result'
    this.training.hidden = true
    this.leave = document.createElement('button')
    this.leave.textContent = 'Leave'
    this.leave.onclick = () => sparring.stop()
    this.panel.append(this.leave, this.training)
    document.body.append(this.panel)
  }

  update() {
    const { target, result, players, status, reward, skills } = this.sparring
    if (this.panel.hidden === !!(target || result)) this.panel.hidden = !target && !result
    if (this.panel.hidden) return
    const [hero, opponent] = players
    show(this.score, hero.name + ' ' + hero.score + ' · ' + opponent.score + ' ' + opponent.name + ' · First to ' + GOAL)
    show(this.status, status)
    this.leave.hidden = !target
    this.training.hidden = !result || !reward
    if (this.training.hidden) return
    const gains = SKILLS.filter((s) => reward.gained[s]).map((s) => s + ' +' + reward.gained[s])
    const lines = [gains.length ? gains.join(' · ') + ' XP' : 'All skills mastered']
    if (reward.advanced.length) lines.push(reward.advanced.map((s) => s + ' Lv ' + skills.levels[s]).join(' · '))
    if (reward.unlocked.length) lines.push('Learned ' + reward.unlocked.join(' · '))
    if (skills.saved === false) lines.push('Progress saved for this session only')
    show(this.training, lines.join('\n'))
  }
}
