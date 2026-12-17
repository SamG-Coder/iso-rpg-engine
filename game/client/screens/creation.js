// The first screen: choose a race, a gender and a look, and give the hero a name. The hero stands in
// the world behind it, see closeup.js.
//
// Every choice is a row that can be reached with the mouse, the keyboard, a controller or a finger.
// Rows know how to step to the next value, so all devices end up in the same place.
import { DEFAULT_LOOK, HAIR, SKIN } from '../../characters/character.js'
import { RACES } from '../../characters/races.js'
import './creation.css'

const SAVED = 'hero' // where the last hero is kept in this browser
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
const SLIDERS = { height: { low: 0.93, high: 1.07 }, weight: { low: 0.88, high: 1.16 } }
const STEP = 0.1 // of a slider, for keys and buttons
const ON_THE_FACE = ['skin', 'hairstyle', 'hair', 'beard'] // rows for which the camera comes nearer
const ZOOM = { min: 0.58, max: 1.8 }
const FADE = 900 // milliseconds in which the screen gives way to the game

const pick = (list) => list[Math.floor(Math.random() * list.length)]
const nameFor = ({ race, body }) => pick(RACES[race].names[body])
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
    const known = look.race in RACES && look.body in GENDERS && look.skin in SKIN && look.hair in HAIR
    return known ? { name: String(name), look } : {}
  } catch {
    return {} // nothing saved, or storage is switched off
  }
}

export class CreationScreen {
  heading = 0.3 // how far the hero is turned from the camera, in radians
  zoom = 1 // of the view, as the player wishes
  freeArea = null // the part of the window that nothing covers
  onChange = () => {} // gets the parts of the look that changed
  #rows = []
  #done

  constructor() {
    const { name, look } = savedHero()
    this.look = { ...DEFAULT_LOOK, ...look }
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
    this.status = element('span', { role: 'status' }, 'Growing the garden')
    this.begin = element('button', { className: 'begin', disabled: true, onclick: () => this.#finish() }, 'Begin journey')
    const button = (className, label, onclick, ...content) =>
      element('button', { className, ariaLabel: label, title: label, onclick }, ...content)

    this.stage = element('div', { className: 'stage' })
    this.people = element('section', { className: 'people' })
    this.options = element('section', { className: 'options' })
    this.root = element(
      'main',
      { className: 'creation' },
      this.stage,
      element('div', { className: 'choices' }, this.people, this.options),
      element(
        'footer',
        {},
        button('quiet', 'Random hero', () => this.#shuffle(), 'Random'),
        element(
          'div',
          { className: 'plate' },
          button('turn', 'Turn left', () => this.turn(-1), '↺'),
          this.name,
          button('turn', 'Turn right', () => this.turn(1), '↻'),
        ),
        this.begin,
      ),
      element('div', { className: 'loading' }, element('div', { className: 'bar' }, this.progress), this.status),
    )
    this.#attachStage()
    this.#fill()
    document.body.append(this.root)
    // Before the game hears them, and wherever the focus is.
    addEventListener('keydown', this.#onKey, { capture: true })
    new ResizeObserver(() => (this.freeArea = this.stage.getBoundingClientRect())).observe(this.stage)
    this.freeArea = this.stage.getBoundingClientRect()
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
    this.people.replaceChildren(
      this.#group('Heritage', 'race', RACES, 'tall'),
      this.story,
      this.#group('Gender', 'body', words(GENDERS), 'wide'),
    )
    this.options.replaceChildren(
      element('h1', {}, 'Appearance'),
      this.#group('Skin', 'skin', swatches(SKIN), 'swatches'),
      this.#stepper('Hair', 'hairstyle', HAIRSTYLES[body]),
      this.#group('Hair colour', 'hair', swatches(HAIR), 'swatches'),
      ...(body === 'male' ? [this.#stepper('Beard', 'beard', BEARDS)] : []),
      this.#slider('Height', 'height'),
      this.#slider('Build', 'weight'),
    )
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
          dataset: key === 'race' ? { origin: name } : {},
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
    const nameIsOurs = this.#nameIsOurs
    if (next.body === 'female') next.beard = null
    Object.assign(this.look, next)
    if (nameIsOurs && ('race' in next || 'body' in next)) this.name.value = nameFor(this.look)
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

  #controls(index) {
    const { control } = this.#rows[index]
    return control.matches('input') ? [control] : [...control.querySelectorAll('button')]
  }

  // Whether the name was picked here and not typed by the player, who would want to keep it.
  get #nameIsOurs() {
    return Object.values(RACES).some(({ names }) => Object.values(names).flat().includes(this.name.value))
  }

  #shuffle() {
    const race = pick(Object.keys(RACES))
    const body = pick(Object.keys(GENDERS))
    const [tall, heavy] = ['height', 'weight'].map(
      (key) => SLIDERS[key].low + (SLIDERS[key].high - SLIDERS[key].low) * Math.random(),
    )
    this.look = {
      ...{ race, body, height: tall, weight: heavy },
      skin: pick(Object.keys(SKIN)),
      hair: pick(Object.keys(HAIR)),
      hairstyle: orNull(pick(Object.keys(HAIRSTYLES[body]))),
      beard: body === 'male' ? orNull(pick(Object.keys(BEARDS))) : null,
    }
    if (this.#nameIsOurs) this.name.value = nameFor(this.look)
    this.#redraw()
    this.onChange({ ...this.look })
  }

  // --- Devices --------------------------------------------------------------

  // Up and down move between rows, left and right change the value of one.
  move(way) {
    const stops = [
      ...this.#rows.map(({ row }) => row),
      this.name,
      ...this.root.querySelectorAll('.quiet, .begin:enabled'),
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

  listen(input) {
    const whileOpen = (act) => (event) => this.root.isConnected && act(event.detail)
    input.addEventListener(
      'focus',
      whileOpen((way) => this.move(way)),
    )
    input.addEventListener(
      'change',
      whileOpen((way) => this.change(way)),
    )
    input.addEventListener(
      'confirm',
      whileOpen(() => this.confirm()),
    )
    input.addEventListener(
      'turn',
      whileOpen((way) => this.turn(way)),
    )
    input.addEventListener(
      'zoom',
      whileOpen((by) => this.#zoomBy(by)),
    )
  }

  turn(way) {
    this.heading += way * 0.6
  }

  #zoomBy(factor) {
    this.zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, this.zoom * factor))
  }

  // Dragging turns the hero, the wheel brings the camera nearer.
  #attachStage() {
    const { stage } = this
    let held = null
    stage.onpointerdown = (event) => {
      stage.setPointerCapture(event.pointerId)
      held = event.clientX
    }
    stage.onpointermove = (event) => {
      if (held === null) return
      this.heading += (event.clientX - held) * 0.011
      held = event.clientX
    }
    stage.onpointerup = stage.onpointercancel = () => (held = null)
    stage.addEventListener('wheel', ({ deltaY }) => this.#zoomBy(Math.exp(deltaY * 0.001)), { passive: true })
  }

  // Whether the player is choosing something that is best seen from near.
  get showsFace() {
    return this.#rows.some(({ key, row }) => ON_THE_FACE.includes(key) && row.contains(document.activeElement))
  }

  // --- Loading and leaving --------------------------------------------------

  // Call when the hero can be seen.
  open() {
    this.root.classList.add('open')
    this.status.textContent = 'Growing the land'
  }

  report(share) {
    this.progress.style.width = `${share * 100}%`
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
    removeEventListener('keydown', this.#onKey, { capture: true })
    this.root.classList.add('leaving')
    setTimeout(() => this.root.remove(), FADE)
    this.#done({ name, look: this.look })
  }
}
