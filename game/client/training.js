import { Skills } from '../characters/skills.js'

// The creator stores just the last appearance. Keep a separate record per
// name so returning to an earlier hero restores their training too.
export function loadTraining(name) {
  const key = 'training.v1.' + (name ?? '').trim().normalize().toLowerCase()
  function save(record) {
    try {
      localStorage.setItem(key, JSON.stringify(record))
      return true
    } catch {
      return false
    }
  }
  let record
  try {
    record = JSON.parse(localStorage.getItem(key))
  } catch {
    // A damaged save or unavailable storage starts a fresh session.
  }
  return new Skills(record, save)
}
