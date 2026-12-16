// The radiance cache: a dense grid over the low, wide world. Expects rays.wgsl and a
// storage buffer named `cache`.
//
// Each cell keeps the light arriving from all directions (without the sun), its main
// direction, and how much of the sun gets through. Rays end here instead of bouncing on.

struct CacheCell {
  mean: vec3f, sun: f32,
  // Mean of radiance times direction, one vector per colour channel.
  red: vec3f, valid: f32,
  green: vec3f, pad0: f32,
  blue: vec3f, pad1: f32,
}

const CACHE_CELL = 1.5; // metres. Keep in step with renderer.js
const CACHE_BASE = -3.0; // lowest height covered
const CACHE_LAYERS = 24;
const FOLIAGE_GAIN = 1.5; // reflected plus transmitted light, relative to albedo

fn cacheSide() -> i32 { return i32(2.0 * world.halfSize / CACHE_CELL); }

fn cacheIndex(cell: vec3i) -> i32 {
  let side = cacheSide();
  let c = clamp(cell, vec3i(0), vec3i(side, CACHE_LAYERS, side) - 1);
  return c.x + side * (c.z + side * c.y);
}

fn cacheAt(p: vec3f) -> CacheCell {
  let corner = vec3f(-world.halfSize, CACHE_BASE, -world.halfSize);
  return cache[cacheIndex(vec3i(floor((p - corner) / CACHE_CELL)))];
}

// Jittering the lookup by one cell equals trilinear filtering once samples are averaged.
fn readCache(p: vec3f) -> CacheCell {
  let offset = vec3f(random(), random(), random()) - 0.5;
  var cell = cacheAt(p + offset * CACHE_CELL);
  if (cell.valid < 0.5) { cell = cacheAt(p); }
  if (cell.valid < 0.5) { cell = cacheAt(p + vec3f(0.0, CACHE_CELL, 0.0)); }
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
  if (end.y > world.top || light.valid < 0.5) { return sky(direction); }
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
