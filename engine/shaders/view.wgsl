// Shared by every frame pass: the view, the sky and small maths helpers.

struct View {
  right: vec3f, pixelsPerMetre: f32,
  up: vec3f, previousPixelsPerMetre: f32,
  toEye: vec3f, heading: f32,
  focus: vec3f, frame: f32,
  origin: vec2f, previousOrigin: vec2f, // screen centre in whole world-pixels
  size: vec2f, jitter: vec2f,
  sunDirection: vec3f, sunRadius: f32,
  sunColour: vec3f, historyLimit: f32,
  zenith: vec3f, cacheRefreshes: f32, // since the light last changed
  horizon: vec3f, exposure: f32,
  lantern: vec4f, // position and radius
  lanternColour: vec3f, debugView: f32,
  time: f32, water: f32, // seconds, and one of the states below
  cutFeet: f32, cutMoved: f32, // ground height of who stands behind the cut, and whether it moves
  cut: vec4f, // a see-through circle: middle and radius in pixels, and how open it is
  cacheCorner: vec2f, // of the light cache, in whole cells
  softness: f32, // radius in pixels by which everything but the characters is blurred
}

const WATER_NONE = 0.0; // no water on screen
const WATER_NEW = 1.0; // water came into view, so nothing is known about it yet
const WATER_FOLLOWED = 2.0;

const PI = 3.14159265;
const DEPTH_RANGE = 512.0; // metres covered by the depth buffer, centred on the focus plane

fn toDepth(height: f32) -> f32 { return 0.5 - height / DEPTH_RANGE; }
fn fromDepth(depth: f32) -> f32 { return (0.5 - depth) * DEPTH_RANGE; }

// Orthographic: one direction for all pixels and depth that is linear in metres.
fn worldPosition(pixel: vec2f, depth: f32) -> vec3f {
  let offset = (pixel - view.jitter - view.size * 0.5) * vec2f(1.0, -1.0) / view.pixelsPerMetre;
  return view.focus + view.right * offset.x + view.up * offset.y + view.toEye * fromDepth(depth);
}

// The inverse, without the jitter.
fn screenPosition(point: vec3f) -> vec2f {
  let offset = point - view.focus;
  return vec2f(dot(offset, view.right), -dot(offset, view.up)) * view.pixelsPerMetre + view.size * 0.5;
}

fn clipPosition(point: vec3f) -> vec4f {
  let clip = ((screenPosition(point) + view.jitter) * 2.0 / view.size - 1.0) * vec2f(1.0, -1.0);
  return vec4f(clip, toDepth(dot(point - view.focus, view.toEye)), 1.0);
}

// Where this pixel was last frame. Panning moves the image by whole pixels, so the match is exact.
fn previousPixel(pixel: vec2i) -> vec2i {
  let flip = vec2f(1.0, -1.0);
  let centre = view.size * 0.5;
  let worldPixel = view.origin + (vec2f(pixel) + 0.5 - centre) * flip;
  let ratio = view.previousPixelsPerMetre / view.pixelsPerMetre;
  return vec2i(floor((worldPixel * ratio - view.previousOrigin) * flip + centre));
}

fn onScreen(pixel: vec2i) -> bool {
  return all(pixel >= vec2i(0)) && all(pixel < vec2i(view.size));
}

fn sky(direction: vec3f) -> vec3f {
  let gradient = mix(view.horizon, view.zenith, pow(max(direction.y, 0.0), 0.45));
  let glow = pow(max(dot(direction, view.sunDirection), 0.0), 24.0);
  return gradient + view.sunColour * glow * 0.06;
}

// A pixel with this many samples is finished. It rests until the light changes, which lowers
// the history limit. Panning carries it along unchanged. Keep in step with engine.js
const FINISHED = 256.0;

fn isFinished(samples: f32, pixel: vec2i) -> bool { return min(samples, historyLimitAt(pixel)) >= FINISHED; }

const CUT_HISTORY = 10.0; // samples kept while the see-through circle moves over a pixel
const RIM_HISTORY = 2.0; // along its rim, where nothing is see-through any more

// The rim makes a pixel forget what it saw through the circle before the circle leaves it.
fn historyLimitAt(pixel: vec2i) -> f32 {
  let away = (distance(vec2f(pixel) + 0.5, view.cut.xy) - 2.0) / view.cut.z;
  if (view.cutMoved == 0.0 || away > 1.0) { return view.historyLimit; }
  return min(view.historyLimit, select(CUT_HISTORY, RIM_HISTORY, away > 0.93));
}

fn luminance(colour: vec3f) -> f32 { return dot(colour, vec3f(0.2126, 0.7152, 0.0722)); }

// --- Random numbers -------------------------------------------------------

var<private> seed: u32;

fn scramble(value: u32) -> u32 {
  let state = value * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn random() -> f32 {
  seed = scramble(seed);
  return f32(seed >> 8u) / 16777216.0;
}

fn random2() -> vec2f { return vec2f(random(), random()); }

// Rounds to a 16-bit float, up or down by chance, so that the average stays exact. Plain
// rounding makes a running mean drift a little further with every frame.
fn fairHalf(value: vec4f) -> vec4f {
  let unit = exp2(floor(log2(max(abs(value), vec4f(1e-4)))) - 10.0);
  return floor(value / unit + vec4f(random2(), random2())) * unit;
}

fn basisAround(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z);
  let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}

fn cosineDirection(n: vec3f, xi: vec2f) -> vec3f {
  let r = sqrt(xi.x);
  let phi = 2.0 * PI * xi.y;
  return basisAround(n) * vec3f(r * cos(phi), r * sin(phi), sqrt(1.0 - xi.x));
}

fn sphereDirection(xi: vec2f) -> vec3f {
  let y = 1.0 - 2.0 * xi.x;
  let r = sqrt(max(0.0, 1.0 - y * y));
  let phi = 2.0 * PI * xi.y;
  return vec3f(r * cos(phi), y, r * sin(phi));
}

fn sunSample(xi: vec2f) -> vec3f {
  let r = sqrt(xi.x) * view.sunRadius;
  let phi = 2.0 * PI * xi.y;
  return normalize(basisAround(view.sunDirection) * vec3f(r * cos(phi), r * sin(phi), 1.0));
}
