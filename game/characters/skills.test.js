import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTraining } from '../client/training.js'
import { MAX_LEVEL, PASSIVES, SKILLS, Skills, threshold } from './skills.js'

test('every level carries excess XP and maximum training stops all awards', () => {
  assert.equal(threshold(1), 0)
  assert.equal(threshold(5), 72)
  assert.equal(threshold(10), 252)
  assert.equal(threshold(MAX_LEVEL), 912)
  for (let level = 2; level <= MAX_LEVEL; level++) {
    const xp = Object.fromEntries(SKILLS.map((skill) => [skill, threshold(level) - 1]))
    const skills = new Skills({ xp })
    assert.equal(skills.levels.Strength, level - 1)
    const reward = skills.award({})
    assert.deepEqual(reward.advanced, SKILLS)
    assert.equal(skills.levels.Strength, level)
    assert.equal(skills.xp.Strength, threshold(level) + (level === MAX_LEVEL ? 0 : 3))
    assert.equal(reward.unlocked.length, (level % 5 === 0 ? 3 : 0) + (level === 10 ? 1 : 0))
    if (level === MAX_LEVEL) {
      assert.equal(skills.passives.size, PASSIVES.length)
      assert.deepEqual(skills.award({ Strength: 100 }).gained, { Strength: 0, Defence: 0, Technique: 0 })
    }
  }
})

test('a training focus increases only its own XP and a long bout has a ceiling', () => {
  for (const focus of SKILLS) {
    const skills = new Skills()
    skills.train(focus)
    const { gained } = skills.award({ Strength: 999, Defence: 999, Technique: 999 })
    for (const skill of SKILLS) assert.equal(gained[skill], skill === focus ? 30 : 20)
  }
})

test('Counter requires both skills and unlocks once even with excess XP', () => {
  for (const lagging of ['Defence', 'Technique']) {
    const skills = new Skills({ xp: { Defence: 252, Technique: 252, [lagging]: 250 } })
    assert.ok(!skills.passives.has('Counter'))
    const { unlocked } = skills.award({ [lagging]: 8 })
    assert.ok(unlocked.includes('Counter'))
    assert.ok(skills.passives.has('Counter'))
    assert.deepEqual(skills.award({}).unlocked, [])
  }
})

function mockStorage(t) {
  const records = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  const storage = { getItem: (key) => records.get(key) ?? null, setItem: (key, value) => records.set(key, value) }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  return storage
}

test('a stale tab preserves another tab’s XP and applies its own bout to the latest save', (t) => {
  mockStorage(t)
  const first = loadTraining('Ada')
  const second = loadTraining(' ADA ')
  for (let bout = 0; bout < 3; bout++) first.award({ Strength: 17 })
  assert.equal(first.xp.Strength, 69)
  second.train('Defence')
  assert.deepEqual(loadTraining('Ada').xp, first.xp)
  assert.deepEqual(second.xp, first.xp)
  first.award({}, 'Balanced')
  assert.equal(loadTraining('Ada').focus, 'Defence')
  const reward = second.award({})
  assert.equal(second.xp.Strength, 76)
  assert.ok(second.passives.has('Conditioning'))
  assert.deepEqual(reward.unlocked, [])
  assert.deepEqual(loadTraining('Ada').xp, second.xp)
})

test('training follows the hero name and survives missing, corrupt or unwritable storage', (t) => {
  const storage = mockStorage(t)
  const hero = loadTraining('Ada')
  hero.train('Technique')
  hero.award({ Strength: 10 })
  const loaded = loadTraining(' ADA ')
  assert.deepEqual(loaded.xp, hero.xp)
  assert.equal(loaded.focus, 'Technique')
  loaded.train('Balanced')
  assert.equal(loadTraining('Ada').focus, 'Balanced')
  assert.deepEqual(loadTraining('Ada').xp, hero.xp)
  assert.equal(loadTraining('Eve').xp.Strength, 0)
  storage.getItem = () => '{'
  assert.equal(loadTraining('Ada').levels.Strength, 1)
  storage.getItem = () => JSON.stringify({ focus: 'other', xp: { Defence: -1, Strength: 'bad', Technique: 99999 } })
  const repaired = loadTraining('Ada')
  assert.equal(repaired.focus, 'Balanced')
  assert.deepEqual(repaired.levels, { Defence: 1, Strength: 1, Technique: MAX_LEVEL })
  storage.getItem = storage.setItem = () => { throw new Error('Unavailable') }
  const guest = loadTraining('Ada')
  guest.award({ Strength: 12 })
  assert.equal(guest.saved, false)
  assert.equal(guest.levels.Strength, 2)
})
