// One set of intentions from mouse and keyboard, controller or touch. The game only asks for
// `steer`, `lead` and the events below, and never learns which device they came from.
import { readController } from './controller.js'
import { attachKeyboard } from './keyboard.js'
import { attachPointer } from './pointer.js'
import { attachTouch } from './touch.js'

export class Input extends EventTarget {
  device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse'
  steer = null // [right, up] on screen, up to length one
  lead = null // { x, y } on the canvas, the place to walk toward for as long as it is there
  #sources = []
  #mouse

  constructor(surface) {
    super()
    const report = (device) => this.#use(device)
    const send = (name, detail) =>
      this.dispatchEvent(new CustomEvent(name, { detail, cancelable: name === 'confirm' }))
    const tools = { report, send }
    this.#sources = [readController(tools), attachKeyboard(tools), attachTouch(surface, tools)]
    this.#mouse = attachPointer(surface, tools)
  }

  #use(device) {
    if (device === this.device) return
    this.device = device
    document.documentElement.dataset.device = device
    this.dispatchEvent(new CustomEvent('device', { detail: device }))
  }

  // Call once per frame.
  update(seconds) {
    this.lead = this.#mouse()
    this.steer = null
    for (const source of this.#sources) this.steer ??= source(seconds) ?? null
  }
}
