import { Engine } from '../engine/engine.js'
import { attachControls } from './controls.js'
import { loadForest } from './forest.js'

const DAY = { start: 5, end: 20.5, steepest: 1.02 } // hours, and noon height in radians
const HOURS_PER_SECOND = 0.35
const VIEWS = ['Final', 'Albedo', 'Normals', 'Light only', 'Sun bridge', 'Calm mirror']

const $ = (id) => document.getElementById(id)
const canvas = $('view')

function sunAt(hour) {
  const progress = (hour - DAY.start) / (DAY.end - DAY.start)
  return {
    elevation: Math.max(0.02, Math.sin(progress * Math.PI) * DAY.steepest),
    azimuth: 0.4 + progress * Math.PI * 1.1,
  }
}

const clock = (hour) =>
  `${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.floor((hour % 1) * 60)).padStart(2, '0')}`

async function start() {
  const engine = await Engine.create(canvas)
  window.engine = engine // for the console
  const began = performance.now()
  await loadForest(engine, (share, label) => {
    $('bar').value = share
    $('loading-label').textContent = `Growing the forest: ${label}`
  })
  console.info(`Forest ready in ${Math.round(performance.now() - began)} ms`)
  $('loading').hidden = true
  $('panel').hidden = false

  const time = $('time')
  let playing = false
  let pointer = [canvas.clientWidth / 2, canvas.clientHeight / 2]

  const showTime = () => {
    engine.sun = sunAt(time.valueAsNumber)
    $('clock').textContent = clock(time.valueAsNumber)
  }
  const placeLantern = () => {
    if (!$('lantern').checked) return (engine.lantern = null)
    const [x, y, z] = engine.pick(...pointer)
    engine.lantern = { position: [x, y + 1.3, z], radius: 0.12, colour: [26, 13, 4.5] }
  }
  const togglePlay = () => {
    playing = !playing
    $('play').textContent = playing ? 'Pause' : 'Play day'
  }
  const toggleLantern = () => {
    $('lantern').checked = !$('lantern').checked
    placeLantern()
  }
  time.addEventListener('input', showTime)
  $('play').addEventListener('click', togglePlay)
  $('lantern').addEventListener('change', placeLantern)
  $('debug').append(...VIEWS.map((name, value) => new Option(name, value)))
  $('debug').addEventListener('change', ({ target }) => (engine.debugView = Number(target.value)))

  const update = attachControls(engine, canvas, {
    point(x, y) {
      pointer = [x, y]
      placeLantern()
    },
    keys: { q: () => engine.camera.turn(-1), e: () => engine.camera.turn(1), l: toggleLantern, p: togglePlay },
  })

  let last = performance.now()
  let interval = 16
  showTime()
  requestAnimationFrame(function frame(now) {
    const seconds = Math.min(0.1, (now - last) / 1000)
    interval += (now - last - interval) * 0.05
    last = now
    if (playing) {
      const next = time.valueAsNumber + seconds * HOURS_PER_SECOND
      time.value = next >= DAY.end ? DAY.start : next
      showTime()
    }
    update(seconds)
    const drawn = engine.render()
    const { gpuMilliseconds, samples, cards, waterInView } = engine.stats
    const speed = `${Math.round(1000 / interval)} fps · GPU ${gpuMilliseconds.toFixed(1)} ms`
    if (drawn) $('stats').textContent = `${speed} · ${samples} spp · ${cards} cards`
    else $('stats').textContent = waterInView ? `${speed} · Image finished, only the water moves` : 'Image finished · GPU idle'
    requestAnimationFrame(frame)
  })
}

start().catch((error) => {
  console.error(error)
  $('loading-label').textContent = error.message
  $('bar').hidden = true
})
