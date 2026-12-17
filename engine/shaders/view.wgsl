// Shared by every frame pass: the view, the sky and small maths helpers.

// Bounds of a voxel brick, shared by the grid and the moving tree.
struct BrickPart {
  corner: vec3f, cosine: f32, // scaled to convert metres to voxels
  sine: f32, voxelMetres: f32,
  low: u32, // occupied bounds in blocks, 3 x 5 bits. Then the start of the directory
  high: u32, // upper bounds, then width and height in blocks, 5 bits each
}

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
  cutDepth: f32, cutMoved: f32, // chest depth in metres from the focus plane, and whether the cut moves
  cut: vec4f, // a see-through circle: middle and radius in pixels, and how open it is
  cacheCorner: vec2f, // of the light cache, in whole cells
  softness: f32, // radius in pixels by which everything but the characters is blurred
  fireCount: f32,
  marker: vec4f, // a ring on the ground: its middle, radius and strength
  shift: vec2f, // the part of a pixel by which final.wgsl moves the image, right and up
  tiltDirection: vec2f,
  wake: vec4f, // the grid of wake.wgsl: its corner and width in metres, and whether anything is on it
  changed: vec4f, // bounds of moving world objects in pixels
  tree: vec4f, // instance id plus one, shake, fall and crown bend in radians
  root: vec4f, // base of the trunk and total height
  treeBrick: BrickPart,
  trunk: vec2f, // cut height above the roots, radius
  treeRadius: f32, // bounds of the entire tree through the fall
  torch: vec4f, // flame base and strength, independent of the camp limit
  fires: array<vec4f, 8>, // centre and strength, MAX_FIRES in sizes.js
}

// Rotate in the vertical plane through the trunk and the direction of fall.
fn leanTree(p: vec3f, direction: vec2f, angle: f32) -> vec3f {
  let along = dot(p.xz, direction);
  let shift = p.y * sin(angle) + along * (cos(angle) - 1.0);
  return vec3f(p.x + direction.x * shift, p.y * cos(angle) - along * sin(angle), p.z + direction.y * shift);
}

fn hinge(fall: f32) -> vec3f {
  let slide = smoothstep(1.2, 1.57, fall);
  let along = view.tiltDirection * (view.trunk.y * 2.0 * slide);
  return vec3f(along.x, mix(view.trunk.x, view.trunk.y, slide), along.y);
}

// A travelling gust with a shorter crosswind. Anchor both to the same
// world coordinates at every camera heading.
fn breeze(p: vec3f) -> vec3f {
  let phase = dot(p.xz, vec2f(0.81, 0.59)) - view.time * 2.2;
  let gust = sin(phase * 0.63 + p.y * 0.47) + 0.46 * sin(phase * 1.41 - p.z);
  let eddy = sin(phase * 2.9 + p.y * 4.0 + 2.0 * p.x);
  return vec3f(0.022, 0.004, 0.013) * gust + vec3f(-0.006, 0.009, 0.008) * eddy;
}

// Local light is added after temporal filtering so the flame can flicker
// without restarting the path tracer. Use the same phase on skin and ground.
fn fireFalloff(delta: vec3f, normal: vec3f, t: f32) -> f32 {
  let d2 = dot(delta, delta);
  if (d2 > 25.0) { return 0.0; }
  let pulse = 1.0 + 0.1 * sin(t * 9.1) + 0.064 * sin(t * 16.4) + 0.05 * sin(t * 26.3);
  let facing = max(0.0, dot(normal, delta) * inverseSqrt(d2 + 0.04));
  return pulse * (0.12 + 0.88 * facing) * (1.0 - smoothstep(9.0, 25.0, d2)) / (0.36 + d2);
}

fn fireLight(point: vec3f, normal: vec3f) -> vec3f {
  var light = vec3f(0.0);
  if (view.torch.w > 0.0) {
    let delta = view.torch.xyz + vec3f(0.0, 0.12, 0.0) - point;
    light += vec3f(2.6, 1.04, 0.24) * fireFalloff(delta, normal, view.time);
  }
  for (var i = 0u; i < u32(view.fireCount); i++) {
    let fire = view.fires[i];
    if (fire.w == 0.0) { continue; }
    let delta = fire.xyz + vec3f(0.0, 0.42, 0.0) - point;
    light += vec3f(3.8, 1.08, 0.19) * fire.w * fireFalloff(delta, normal, view.time + fire.x);
  }
  return light;
}

const WATER_NONE = 0.0; // no water on screen
const WATER_NEW = 1.0; // water came into view, so nothing is known about it yet
const WATER_FOLLOWED = 2.0;
// Albedo alpha is 0 on land, 1 on leaves and 0.75 on grass and live mesh foliage.
// Codes 1..127 of rgba8unorm
// hold centimetres of water beneath a rigid surface, below the leaf threshold.
const BASIN_SCALE = 100.0 / 255.0;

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

// Where the middle of this pixel was last frame. Panning moves the image by whole pixels, so the match
// is exact. Zooming scales it, and without perspective it stays the same image.
fn previousPlace(pixel: vec2i) -> vec2f {
  let flip = vec2f(1.0, -1.0);
  let centre = view.size * 0.5;
  let worldPixel = view.origin + (vec2f(pixel) + 0.5 - centre) * flip;
  let ratio = view.previousPixelsPerMetre / view.pixelsPerMetre;
  return (worldPixel * ratio - view.previousOrigin) * flip + centre;
}

fn previousPixel(pixel: vec2i) -> vec2i { return vec2i(floor(previousPlace(pixel))); }

fn isZooming() -> bool { return view.previousPixelsPerMetre != view.pixelsPerMetre; }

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
  if (all(vec2f(pixel) >= view.changed.xy) && all(vec2f(pixel) < view.changed.zw)) { return 0.0; }
  // A low sun throws the old and new shadows beyond the tree's bounds.
  // Refresh the strip swept by those bounds along the projected shadow.
  if (view.tree.x > 0.0 && view.sunDirection.y > 0.0) {
    let offset = vec2f(pixel) + 0.5 - screenPosition(view.root.xyz);
    let shadow = vec2f(-dot(view.sunDirection, view.right), dot(view.sunDirection, view.up));
    let along = max(0.0, dot(offset, shadow) / max(dot(shadow, shadow), 1e-8));
    let radius = view.treeRadius * view.pixelsPerMetre + along * view.sunRadius + 2.0;
    if (length(offset - shadow * along) <= radius) { return min(view.historyLimit, RIM_HISTORY); }
  }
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
