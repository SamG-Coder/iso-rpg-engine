// What stays on screen while playing. So far that is one button, which says whether the hero runs or
// walks.
import './hud.css'

const SAVED = 'pace' // where the choice is kept in this browser
const FIGURES = {
  run: 'M14.6 4.6a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM5.2 9.4l3.6-3 4 .5-2 5 3.6 2.9-1 5.6M10.8 11.9l-1.6 3.6-5 .7M12.8 6.9l2.2 3.3 3.5-.3',
  walk: 'M12.6 4.4a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM8.4 11l1-4 3-.6 1.6 3.4 2.6 1.2M12.2 6.6l-1 6 3 3.4 1.2 5.2M11.2 12.6l-1 4.4-2.8 4.2',
}

export class Hud {
  // `walker` is told about every change.
  constructor(walker) {
    this.walker = walker
    this.button = document.createElement('button')
    this.button.className = 'pace'
    this.button.onclick = () => this.toggle()
    document.body.append(this.button)
    this.#show(read() !== 'walk')
  }

  toggle() {
    this.#show(!this.walker.running)
    try {
      localStorage.setItem(SAVED, this.walker.running ? 'run' : 'walk')
    } catch {
      // The choice then lasts until the page is closed.
    }
  }

  #show(running) {
    this.walker.running = running
    const name = running ? 'run' : 'walk'
    this.button.ariaPressed = String(running)
    this.button.title = this.button.ariaLabel = running ? 'Running. Press R to walk' : 'Walking. Press R to run'
    this.button.innerHTML = `<svg viewBox="0 0 22 22" aria-hidden="true"><path d="${FIGURES[name]}"/></svg><span>${running ? 'Run' : 'Walk'}</span>`
  }
}

function read() {
  try {
    return localStorage.getItem(SAVED)
  } catch {
    return null
  }
}
