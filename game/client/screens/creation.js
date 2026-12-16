// The first screen: choose a race, a gender and a look, and give the hero a name.
//
// Every choice is a row that can be reached with the mouse, the keyboard, a controller or a finger.
// Rows know how to step to the next value, so all devices end up in the same place.
import { DEFAULT_LOOK, HAIR } from '../../characters/character.js'
import { RACES } from '../../characters/races.js'
import './creation.css'

const SAVED = 'hero' // where the last hero is kept in this browser
const NAMES = {
  human: { male: ['Aldric', 'Tobin', 'Edric', 'Rowan'], female: ['Rowena', 'Maren', 'Isolde', 'Elswyth'] },
  elf: { male: ['Faelar', 'Thalion', 'Sorrel', 'Elandor'], female: ['Ilyndra', 'Nimue', 'Caelis', 'Saelith'] },
  dwarf: { male: ['Brannoc', 'Durgan', 'Orrin', 'Balder'], female: ['Hilda', 'Magda', 'Sigrun', 'Dagna'] },
  orc: { male: ['Gorrak', 'Throg', 'Brakka', 'Urzog'], female: ['Ushka', 'Morgha', 'Yazra', 'Grisha'] },
}
const GENDERS = { male: 'Male', female: 'Female' }
const HAIRSTYLES = {
  male: {
    none: 'Shaven',
    'hair-cropped': 'Cropped',
    'hair-tied': 'Tied back',
    'hair-long': 'Shoulder length',
    'hair-curly': 'Short waves',
  },
  female: {
    none: 'Shaven',
    'hair-cropped': 'Pinned crown',
    'hair-tied': 'Low knot',
    'hair-long': 'Single plait',
    'hair-curly': 'Loose waves',
  },
}
const BEARDS = {
  none: 'None',
  'beard-short': 'Short',
  'beard-full': 'Full',
  'beard-goatee': 'Goatee',
  'beard-moustache': 'Moustache',
}
const OUTFITS = { none: 'Traveller', greek: 'Greek', roman: 'Roman', medieval: 'Medieval' }
const SLIDERS = { height: { low: 0.93, high: 1.07 }, weight: { low: 0.88, high: 1.16 } }
const STEP = 0.1 // of a slider, for keys and buttons

const pick = (list) => list[Math.floor(Math.random() * list.length)]
const nameFor = ({ race, body }) => pick(NAMES[race][body])
const orNull = (value) => (value === 'none' ? null : value)
const colour = (rgb) => `rgb(${rgb.map((share) => Math.round(255 * Math.min(1, share * 1.25) ** 0.4545)).join(' ')})`

function element(tag, props = {}, ...children) {
  const { dataset, style, ...rest } = props
  const node = Object.assign(document.createElement(tag), rest)
  Object.assign(node.dataset, dataset)
  for (const name in style) node.style.setProperty(name, style[name])
  node.append(...children)
  return node
}

// The hero of the last visit: { name, look }, or an empty object. What an older version of the game
// saved may no longer exist, then the hero is created anew.
export function savedHero() {
  try {
    const { name, look } = JSON.parse(localStorage.getItem(SAVED))
    const known = look.skin in RACES[look.race].skin && look.hair in HAIR && look.body in GENDERS
    return known ? { name: String(name), look } : {}
  } catch {
    return {} // nothing saved, or storage is switched off
  }
}

export class CreationScreen {
  #rows = []
  #done
  #figure = null
  #held = null

  onChange = () => {} // gets the parts of the look that changed

  constructor() {
    const { name, look } = savedHero()
    this.look = { ...DEFAULT_LOOK, ...look }
    this.canvas = element('canvas', { className: 'figure' })
    this.name = element('input', {
      className: 'name',
      maxLength: 16,
      spellcheck: false,
      autocomplete: 'off',
      ariaLabel: 'Name',
      value: name ?? nameFor(this.look),
    })
    this.story = element('p', { className: 'story' })
    this.progress = element('i')
    this.status = element('span', { role: 'status' })
    this.begin = element('button', { className: 'begin', disabled: true, onclick: () => this.#finish() }, 'Begin')
    const random = element('button', { className: 'quiet', onclick: () => this.#shuffle() }, 'Randomise')
    const turn = (way, label, glyph) =>
      element('button', { className: 'turn', ariaLabel: label, onclick: () => this.#turn(way * 0.6) }, glyph)

    this.options = element('section', { className: 'panel options' })
    this.races = element('section', { className: 'panel races' })
    this.root = element(
      'main',
      { className: 'creation' },
      element('header', {}, element('h1', {}, 'Create your hero')),
      this.races,
      element(
        'section',
        { className: 'stage' },
        this.canvas,
        element('div', { className: 'plinth' }, turn(-1, 'Turn left', '↺'), this.name, turn(1, 'Turn right', '↻')),
      ),
      this.options,
      element(
        'footer',
        {},
        random,
        element('div', { className: 'loading' }, element('div', { className: 'bar' }, this.progress), this.status),
        this.begin,
      ),
    )
    this.#attachTurning()
    this.#fill()
    document.body.append(this.root)
    // Before the game hears them, and wherever the focus is.
    addEventListener('keydown', this.#onKey, { capture: true })
    this.#focusRow(0)
    this.finished = new Promise((resolve) => (this.#done = resolve))
  }

  // --- What there is to choose ----------------------------------------------

  #fill() {
    const { race, body } = this.look
    const swatches = (colours) =>
      Object.fromEntries(Object.entries(colours).map(([key, rgb]) => [key, { title: key, rgb }]))
    const words = (names) => Object.fromEntries(Object.entries(names).map(([key, title]) => [key, { title }]))
    this.story.textContent = RACES[race].story
    this.#rows = []
    this.races.replaceChildren(
      this.#group(
        'Race',
        'race',
        words(Object.fromEntries(Object.entries(RACES).map(([key, { title }]) => [key, title]))),
        'tall',
      ),
      this.story,
      this.#group('Gender', 'body', words(GENDERS), 'wide'),
    )
    this.options.replaceChildren(
      this.#group('Skin', 'skin', swatches(RACES[race].skin), 'swatches'),
      this.#stepper('Hair', 'hairstyle', HAIRSTYLES[body]),
      this.#group('Hair colour', 'hair', swatches(HAIR), 'swatches'),
      ...(this.#mayHaveBeard() ? [this.#stepper('Beard', 'beard', BEARDS)] : []),
      this.#stepper('Outfit', 'era', OUTFITS),
      this.#slider('Height', 'height'),
      this.#slider('Build', 'weight'),
    )
  }

  #mayHaveBeard() {
    return this.look.body === 'male' || this.look.race === 'dwarf'
  }

  #row(label, key, control, step) {
    const row = element('div', { className: 'row', role: 'group', ariaLabel: label }, element('h2', {}, label), control)
    this.#rows.push({ key, row, control, step })
    return row
  }

  // A few buttons of which one is chosen.
  #group(label, key, choices, kind) {
    const names = Object.keys(choices)
    const buttons = names.map((name) => {
      const { title, rgb } = choices[name]
      return element(
        'button',
        {
          className: rgb ? 'swatch' : 'choice',
          ariaPressed: String(this.look[key] === name),
          ariaLabel: title,
          title: rgb ? title : '',
          style: rgb ? { '--colour': colour(rgb) } : {},
          onclick: () => this.#set({ [key]: name }),
        },
        rgb ? '' : title,
      )
    })
    const step = (way) => {
      const next = (names.indexOf(this.look[key]) + way + names.length) % names.length
      this.#set({ [key]: names[next] })
    }
    return this.#row(label, key, element('div', { className: `group ${kind}` }, ...buttons), step)
  }

  // One value between two arrows.
  #stepper(label, key, titles) {
    const names = Object.keys(titles)
    const now = Math.max(0, names.indexOf(this.look[key] ?? 'none'))
    const step = (way) => this.#set({ [key]: orNull(names[(now + way + names.length) % names.length]) })
    const arrow = (way, name, glyph) =>
      element(
        'button',
        { className: 'arrow', ariaLabel: `${name} ${label.toLowerCase()}`, onclick: () => step(way) },
        glyph,
      )
    const value = element('output', {}, titles[names[now]])
    return this.#row(
      label,
      key,
      element('div', { className: 'stepper' }, arrow(-1, 'Previous', '‹'), value, arrow(1, 'Next', '›')),
      step,
    )
  }

  #slider(label, key) {
    const { low, high } = SLIDERS[key]
    const share = (value) => (value - low) / (high - low)
    const input = element('input', {
      type: 'range',
      min: 0,
      max: 1,
      step: 0.01,
      ariaLabel: label,
      value: share(this.look[key]),
    })
    const apply = () => this.#set({ [key]: low + (high - low) * Number(input.value) }, false)
    input.oninput = apply
    const step = (way) => {
      input.value = Number(input.value) + way * STEP
      apply()
    }
    return this.#row(label, key, input, step)
  }

  // --- Changing it ----------------------------------------------------------

  #set(changes, redraw = true) {
    const next = { ...changes }
    const { race, body } = this.look
    const nameIsOurs = NAMES[race][body].includes(this.name.value)
    if (changes.race && changes.race !== race) {
      const skins = Object.keys(RACES[changes.race].skin)
      next.skin = skins[Math.max(0, Object.keys(RACES[race].skin).indexOf(this.look.skin))]
    }
    Object.assign(this.look, next)
    if (nameIsOurs && (race !== this.look.race || body !== this.look.body)) this.name.value = nameFor(this.look)
    if (!this.#mayHaveBeard() && this.look.beard) this.look.beard = next.beard = null
    if (redraw) this.#redraw()
    this.onChange(next)
  }

  // Builds the rows anew and puts the focus back where it was.
  #redraw() {
    const at = this.#rows.findIndex(({ row }) => row.contains(document.activeElement))
    const inside = at < 0 ? -1 : this.#controls(at).indexOf(document.activeElement)
    const key = this.#rows[at]?.key
    this.#fill()
    const again = this.#rows.findIndex((row) => row.key === key)
    if (again < 0) return
    const controls = this.#controls(again)
    ;(this.#rows[again].control.querySelector('[aria-pressed=true]') ?? controls[inside] ?? controls[0])?.focus({
      preventScroll: true,
    })
  }

  #focusRow(index) {
    const controls = this.#controls(index)
    ;(controls.find((control) => control.ariaPressed === 'true') ?? controls[0]).focus({ preventScroll: true })
  }

  #controls(index) {
    const { control } = this.#rows[index]
    return control.matches('input') ? [control] : [...control.querySelectorAll('button')]
  }

  #shuffle() {
    const race = pick(Object.keys(RACES))
    const body = pick(Object.keys(GENDERS))
    const [tall, heavy] = ['height', 'weight'].map(
      (key) => SLIDERS[key].low + (SLIDERS[key].high - SLIDERS[key].low) * Math.random(),
    )
    const bearded = body === 'male' || race === 'dwarf'
    this.look = {
      ...{ race, body, height: tall, weight: heavy },
      skin: pick(Object.keys(RACES[race].skin)),
      hair: pick(Object.keys(HAIR)),
      hairstyle: orNull(pick(Object.keys(HAIRSTYLES[body]))),
      beard: bearded ? orNull(pick(Object.keys(BEARDS))) : null,
      era: orNull(pick(Object.keys(OUTFITS))),
    }
    this.name.value = nameFor(this.look)
    this.#redraw()
    this.onChange({ ...this.look })
  }

  // --- Devices --------------------------------------------------------------

  // Up and down move between rows, left and right change the value of one.
  move(way) {
    const stops = [
      ...this.#rows.map(({ row }) => row),
      this.name,
      ...this.root.querySelectorAll('footer button:enabled'),
    ]
    const now = stops.findIndex((stop) => stop.contains(document.activeElement))
    const next = stops[(now + way + stops.length) % stops.length]
    const target = next.matches('.row')
      ? (next.querySelector('[aria-pressed=true]') ?? next.querySelector('button, input'))
      : next
    target.focus()
    target.scrollIntoView({ block: 'nearest' })
  }

  change(way) {
    const row = this.#rows.find((item) => item.row.contains(document.activeElement))
    if (row) row.step(way)
    else if (!this.root.contains(document.activeElement)) this.move(1)
  }

  confirm() {
    if (document.activeElement === this.begin || !this.root.contains(document.activeElement)) this.#finish()
    else if (document.activeElement instanceof HTMLButtonElement) document.activeElement.click()
    else this.move(1)
  }

  #onKey = (event) => {
    const { key, target } = event
    const typing = target === this.name
    event.stopPropagation() // the game must not walk off while a name is typed
    if (key === 'Enter' && typing) this.#finish()
    else if (key === 'ArrowUp') this.move(-1)
    else if (key === 'ArrowDown') this.move(1)
    else if (key === 'ArrowLeft' && !typing) this.change(-1)
    else if (key === 'ArrowRight' && !typing) this.change(1)
    else return
    event.preventDefault()
  }

  // Dragging the figure turns it.
  #attachTurning() {
    const { canvas } = this
    canvas.onpointerdown = (event) => {
      canvas.setPointerCapture(event.pointerId)
      this.#held = event.clientX
    }
    canvas.onpointermove = (event) => {
      if (this.#held === null) return
      this.#turn((event.clientX - this.#held) * 0.011)
      this.#held = event.clientX
    }
    canvas.onpointerup = canvas.onpointercancel = () => (this.#held = null)
  }

  #wish = 0.35 // where the figure is turned to, in radians
  #turn(by) {
    this.#wish += by
  }

  // --- The figure -----------------------------------------------------------

  // `portrait` comes from Engine.createPortrait.
  show(portrait) {
    this.#figure = portrait
    portrait.figure.heading = this.#wish
    this.root.classList.add('ready')
  }

  // Call once per frame.
  update(seconds, time) {
    if (!this.#figure) return
    const { figure } = this.#figure
    figure.heading += (this.#wish - figure.heading) * (1 - Math.exp(-9 * seconds))
    const clip = this.look.body === 'female' ? 'idle-female' : 'idle'
    figure.motion = [{ clip, phase: (time / 4) % 1, weight: 1 }]
    this.#figure.render(time)
  }

  // --- Loading and leaving --------------------------------------------------

  report(share, label) {
    this.progress.style.width = `${share * 100}%`
    this.status.textContent = share < 1 ? label : ''
    if (share < 1) return
    this.begin.disabled = false
    this.root.classList.add('loaded')
  }

  fail(message) {
    this.root.classList.remove('loaded')
    this.status.textContent = message
  }

  #finish() {
    if (this.begin.disabled) return
    const name = this.name.value.trim() || nameFor(this.look)
    try {
      localStorage.setItem(SAVED, JSON.stringify({ name, look: this.look }))
    } catch {
      // The game goes on without remembering the hero.
    }
    this.root.classList.add('leaving')
    this.#done({ name, look: this.look })
  }

  remove() {
    removeEventListener('keydown', this.#onKey, { capture: true })
    this.#figure?.destroy()
    this.#figure = null
    this.root.remove()
  }
}
