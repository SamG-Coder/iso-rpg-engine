// The radiance cache: a dense block of cells around the camera. Expects rays.wgsl and a storage
// buffer named `cache`.
//
// Each cell keeps the light arriving from all directions (without the sun), its main
// direction, and how much of the sun gets through. Rays end here instead of bouncing on.
//
// The block never grows, however large the world is. It wraps around in all three directions, so
// ground that falls behind hands its cells to the ground ahead. Every cell remembers which place
// it holds. Whoever asks for another place finds it empty.

struct CacheCell {
  mean: vec3f, sun: f32,
  // Mean of radiance times direction, one vector per colour channel.
  red: vec3f, place: u32, // zero when empty
  green: vec3f, age: f32, // refreshes
  blue: vec3f, pad: f32,
}

const CACHE_CELL = 1.5; // metres. These three keep in step with renderer.js
const CACHE_SIDE = 128; // a power of two
const CACHE_LAYERS = 24;
const FOLIAGE_GAIN = 1.5; // reflected plus transmitted light, relative to albedo

fn cacheIndex(cell: vec3i) -> i32 {
  let c = cell.xz & vec2i(CACHE_SIDE - 1);
  return c.x + CACHE_SIDE * (c.y + CACHE_SIDE * ((cell.y + CACHE_LAYERS * 64) % CACHE_LAYERS));
}

// One number per cell of the whole world, up to six kilometres across.
fn placeOf(cell: vec3i) -> u32 {
  let c = vec3u(cell + vec3i(2048, 64, 2048));
  return c.x | (c.z << 12u) | (c.y << 24u);
}

fn cacheCell(cell: vec3i) -> CacheCell {
  let found = cache[cacheIndex(cell)];
  if (found.place != placeOf(cell)) { return CacheCell(); }
  return found;
}

fn cacheAt(p: vec3f) -> CacheCell { return cacheCell(vec3i(floor(p / CACHE_CELL))); }

// Jittering the lookup by one cell equals trilinear filtering once samples are averaged.
fn readCache(p: vec3f) -> CacheCell {
  let offset = vec3f(random(), random(), random()) - 0.5;
  var cell = cacheAt(p + offset * CACHE_CELL);
  if (cell.place == 0u) { cell = cacheAt(p); }
  if (cell.place == 0u) { cell = cacheAt(p + vec3f(0.0, CACHE_CELL, 0.0)); }
  return cell;
}

// Light leaving a surface toward a ray that just hit it.
fn shade(matter: Matter, p: vec3f) -> vec3f {
  let light = readCache(p);
  let n = matter.normal;
  if (all(n == vec3f(0.0))) {
    return matter.albedo * FOLIAGE_GAIN * (light.mean + view.sunColour * light.sun / (4.0 * PI));
  }
  let bounced = light.mean + 2.0 * vec3f(dot(light.red, n), dot(light.green, n), dot(light.blue, n));
  let direct = view.sunColour * light.sun * max(0.0, dot(n, view.sunDirection)) / PI;
  return matter.albedo * (max(bounced, vec3f(0.0)) + direct);
}

fn incoming(origin: vec3f, direction: vec3f, reach: f32) -> vec3f {
  let hit = traceRay(origin, direction, reach, false);
  if (hit.distance >= 0.0) {
    let p = origin + direction * hit.distance;
    return shade(matterAt(hit, p), p);
  }
  // A ray that stopped early asks the cache what lies further along. Open air means sky.
  let end = origin + direction * reach;
  let light = cacheAt(end);
  if (end.y > world.top || light.place == 0u) { return sky(direction); }
  let ahead = 3.0 * vec3f(dot(light.red, direction), dot(light.green, direction), dot(light.blue, direction));
  return max(light.mean + ahead, vec3f(0.0));
}

// --- Lantern --------------------------------------------------------------

const LANTERN_FULL = 0.05; // irradiance above which every frame gets a lantern ray

struct LanternSample { direction: vec3f, distance: f32, irradiance: vec3f }

fn sampleLantern(p: vec3f) -> LanternSample {
  let offset = view.lantern.xyz + sphereDirection(random2()) * view.lantern.w - p;
  let distance = length(offset);
  return LanternSample(offset / distance, distance, view.lanternColour / max(distance * distance, 0.04));
}

// The share of frames in which a point needs a lantern ray.
fn lanternOdds(p: vec3f) -> f32 {
  let offset = view.lantern.xyz - p;
  let odds = luminance(view.lanternColour) / (dot(offset, offset) * LANTERN_FULL);
  return select(0.0, min(odds, 1.0), odds > 0.02);
}
