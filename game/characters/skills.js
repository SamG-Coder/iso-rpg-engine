export const SKILLS = ['Strength', 'Defence', 'Technique']
export const MAX_LEVEL = 20

// Total XP, including the progress carried over from every previous level.
// The first step costs 12 XP and each subsequent step costs four more.
export function threshold(level) {
  return (level - 1) * (8 + 2 * level)
}

const MAX_XP = threshold(MAX_LEVEL)

export const PASSIVES = [
  { name: 'Conditioning', requires: { Strength: 5 }, effect: 'Overheads cost 2 less stamina.' },
  { name: 'Second Wind', requires: { Strength: 10 }, effect: 'Once per bout, a hit below 30% stamina restores 3.' },
  { name: 'Momentum', requires: { Strength: 15 }, effect: 'More chances to follow a clean overhead with another move.' },
  { name: 'Endurance', requires: { Strength: 20 }, effect: 'Regain 2 stamina when an opponent blocks your attack.' },
  { name: 'Steady Guard', requires: { Defence: 5 }, effect: 'A successful block returns 2 stamina.' },
  { name: 'Composure', requires: { Defence: 10 }, effect: 'A successful dodge returns 3 stamina.' },
  { name: 'Resolve', requires: { Defence: 15 }, effect: 'Defend more often after conceding a point.' },
  { name: 'Last Stand', requires: { Defence: 20 }, effect: 'Defend more often at match point against you.' },
  { name: 'Read Patterns', requires: { Technique: 5 }, effect: 'Recognise an alternating pair of moves sooner.' },
  { name: 'Adapt', requires: { Technique: 10 }, effect: 'After two blocked attacks, favour a quicker opening.' },
  { name: 'Economy', requires: { Technique: 15 }, effect: 'Each feint returns 3 stamina.' },
  { name: 'Flow', requires: { Technique: 20 }, effect: 'More chances to chain a follow-up after a hit.' },
  { name: 'Counter', requires: { Defence: 10, Technique: 10 }, effect: 'Act sooner after recovering from a block.' },
]

function levelsFor(xp) {
  const levels = {}
  for (const skill of SKILLS) {
    let level = 1
    while (level < MAX_LEVEL && xp[skill] >= threshold(level + 1)) level++
    levels[skill] = level
  }
  return levels
}

function unlocks(levels) {
  return new Set(PASSIVES.filter(({ requires }) =>
    Object.entries(requires).every(([skill, level]) => levels[skill] >= level),
  ).map(({ name }) => name))
}

export class Skills {
  xp = {}
  focus = 'Balanced'
  revision = 0

  constructor(saved, storage) {
    this.storage = storage
    this.#restore(saved)
  }

  // Re-read before changes so another tab's bouts count, while retaining
  // any progress that failed to save in this session.
  #restore(saved) {
    for (const skill of SKILLS) {
      const value = saved?.xp?.[skill]
      const xp = Number.isSafeInteger(value) ? Math.min(MAX_XP, value) : 0
      this.xp[skill] = Math.max(this.xp[skill] ?? 0, xp)
    }
    if (this.saved !== false && (saved?.focus === 'Balanced' || SKILLS.includes(saved?.focus))) this.focus = saved.focus
    this.levels = levelsFor(this.xp)
    this.passives = unlocks(this.levels)
  }

  train(focus) {
    if (focus === this.focus || (focus !== 'Balanced' && !SKILLS.includes(focus))) return
    if (this.storage) this.#restore(this.storage.read())
    this.focus = focus
    this.#changed()
  }

  #changed() {
    this.revision++
    this.saved = this.storage?.save({ xp: this.xp, focus: this.focus })
  }

  // Only a decided bout earns XP. The hero learns from wins and losses.
  // Cap practice per skill so prolonged exchanges cannot farm unlimited XP.
  award(practice, focus = this.focus) {
    if (this.storage) this.#restore(this.storage.read())
    const gained = {}
    const previous = this.levels
    const known = this.passives
    for (const skill of SKILLS) {
      const base = 3 + Math.min(17, practice[skill] ?? 0)
      const bonus = focus === 'Balanced' ? 1 / 6 : focus === skill ? 1 / 2 : 0
      gained[skill] = Math.min(MAX_XP - this.xp[skill], Math.round(base * (1 + bonus)))
      this.xp[skill] += gained[skill]
    }
    this.levels = levelsFor(this.xp)
    this.passives = unlocks(this.levels)
    this.#changed()
    return {
      gained,
      advanced: SKILLS.filter((skill) => this.levels[skill] > previous[skill]),
      unlocked: [...this.passives].filter((name) => !known.has(name)),
    }
  }
}
