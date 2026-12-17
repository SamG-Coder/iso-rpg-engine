import { MAX_LEVEL, PASSIVES, SKILLS, threshold } from '../../characters/skills.js'

const practice = {
  Strength: 'Clean hits train Strength. Each level lowers attack costs. Focus favours overheads.',
  Defence: 'Blocks and dodges train Defence. Each level lowers guard costs. Focus favours defending.',
  Technique: 'Varied hits and blocked attacks train Technique. Each level lowers dodge costs. Focus varies openings.',
}

export function renderSkills(panel, sparring, selected, select) {
  const { skills } = sparring
  const list = document.createElement('div')
  list.className = 'skill-list'
  for (const skill of SKILLS) {
    const level = skills.levels[skill]
    const maximum = level === MAX_LEVEL
    const progress = skills.xp[skill] - threshold(level)
    const needed = threshold(level + 1) - threshold(level)
    const row = document.createElement('button')
    row.ariaPressed = String(skill === selected)
    row.autofocus = skill === selected
    row.innerHTML = `<b>${skill}</b><strong>${level}</strong>
      <progress aria-label="${skill} XP" value="${maximum ? needed : progress}" max="${needed}"></progress>
      <small>${maximum ? 'Mastered' : progress + ' / ' + needed + ' XP'}</small>`
    row.onclick = () => select(skill)
    list.append(row)
  }
  panel.append(list)
  const focused = skills.focus === selected
  const focus = document.createElement('button')
  focus.className = 'training-focus'
  focus.disabled = !!sparring.target
  const bonusText = skills.levels[selected] === MAX_LEVEL ? '' : ' (+50% XP)'
  focus.textContent = focused ? 'Return to balanced training' : 'Focus on ' + selected + bonusText
  if (focus.disabled) focus.textContent = 'Training locked during a bout'
  focus.onclick = () => {
    if (sparring.target) return
    skills.train(focused ? 'Balanced' : selected)
    select(selected)
    panel.querySelector('.training-focus').focus()
  }
  const reward = skills.levels[skills.focus] === MAX_LEVEL ? 'Mastered' : '+50% XP'
  const bonus = skills.focus === 'Balanced' ? 'Balanced · +⅙ XP each' : skills.focus + ' · ' + reward
  panel.insertAdjacentHTML('beforeend', `<h2>Training <span>${bonus}</span></h2>
    <p>Finish a bout to earn XP, win or lose. ${practice[selected]}</p>`)
  panel.append(focus)
  if (skills.saved === false) panel.insertAdjacentHTML('beforeend', '<p>Browser storage unavailable. Progress lasts this session.</p>')
  panel.insertAdjacentHTML('beforeend', `<h2>${selected} passives</h2>`)
  for (const { name, requires, effect } of PASSIVES) {
    if (!requires[selected]) continue
    const unlocked = skills.passives.has(name)
    const level = Object.keys(requires).length === 1 ? 'Lv ' + requires[selected] :
      Object.entries(requires).map(([skill, rank]) => skill + ' ' + rank).join(' · ')
    panel.insertAdjacentHTML('beforeend', `<div tabindex="0" class="passive${unlocked ? ' learned' : ''}">
      <strong>${name}</strong> <span>${unlocked ? 'Learned' : level}</span>
      <small>${effect}</small></div>`)
  }
}
