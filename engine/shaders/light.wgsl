// Gathers the light of every pixel: the traced sun, one bounce ray and, when close, one lantern ray.
// Rays are skipped for whole 8x8 tiles: a GPU only saves time when neighbours skip together.

@group(0) @binding(9) var<storage, read> cache: array<CacheCell>;

@group(1) @binding(3) var sunlight: texture_2d<f32>; // from the bridge and the sun pass
@group(1) @binding(4) var previousLight: texture_2d<f32>;
@group(1) @binding(5) var previousAlbedo: texture_2d<f32>;
@group(1) @binding(6) var lightOut: texture_storage_2d<rgba32float, write>; // mean radiance, sample count
@group(1) @binding(7) var albedoOut: texture_storage_2d<rgba16float, write>; // mean albedo
@group(1) @binding(8) var irradianceOut: texture_storage_2d<rgba16float, write>; // input of the filter
@group(1) @binding(9) var previousCarried: texture_2d<f32>;
@group(1) @binding(10) var carriedOut: texture_storage_2d<rgba16float, write>; // mean sun visibility, mean bounce light

const AWAY = -2.0; // Keep in step with bridge.wgsl
const BOUNCE_INTERVAL = 2u; // frames between bounce rays once a pixel has some history
const ESTABLISHED = 8.0; // samples before rays may be skipped

const BOUNCE_REACH = 8.0; // metres traced before the cache takes over
const BRIGHTEST = 12.0; // clamps rare samples that would show up as sparkles
const LEAF_TRANSMISSION = 0.5;
const LEAF_ROUGHNESS = 0.42;
const BARK_ROUGHNESS = 0.8;

// Thin leaves glow with light from behind. Bark and ground only reflect.
fn scatter(s: Surface, l: vec3f) -> vec3f {
  let facing = dot(s.normal, l);
  if (facing < 0.0) {
    if (!s.leaf) { return vec3f(0.0); }
    return s.albedo * vec3f(1.1, 1.0, 0.5) * LEAF_TRANSMISSION * -facing / PI;
  }
  return reflected(s.albedo, select(BARK_ROUGHNESS, LEAF_ROUGHNESS, s.leaf), s.normal, l);
}

// Light reaching the surface from everywhere but the sun and lantern, before its albedo.
fn bounceLight(s: Surface, pixel: vec2i, xi: vec2f) -> vec3f {
  var n = s.normal;
  var gain = 1.0;
  if (s.leaf) {
    gain += LEAF_TRANSMISSION;
    if (random() * gain < LEAF_TRANSMISSION) { n = -n; }
  }
  let direction = cosineDirection(n, xi);
  let near = nearHit(pixel, s.height, direction, NEAR_REACH);
  if (near.x < 0) { return gain * incoming(s.position, direction, BOUNCE_REACH); }
  let other = loadSurface(near);
  let normal = select(other.normal, vec3f(0.0), other.leaf);
  return gain * shade(Matter(other.albedo, normal), other.position);
}

// Reads between the pixels. While zooming, the nearest one would make the image crawl.
fn between(map: texture_2d<f32>, place: vec2f) -> vec4f {
  let corner = floor(place - 0.5);
  let f = place - 0.5 - corner;
  let low = clamp(vec2i(corner), vec2i(0), vec2i(view.size) - 2);
  return mix(
    mix(textureLoad(map, low, 0), textureLoad(map, low + vec2i(1, 0), 0), f.x),
    mix(textureLoad(map, low + vec2i(0, 1), 0), textureLoad(map, low + 1, 0), f.x),
    f.y,
  );
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let pixel = vec2i(id.xy);
  if (!onScreen(pixel)) { return; }
  if (textureLoad(depthBuffer, pixel, 0) >= 1.0) {
    textureStore(lightOut, pixel, vec4f(0.0));
    textureStore(albedoOut, pixel, vec4f(1.0, 1.0, 1.0, 0.0));
    textureStore(irradianceOut, pixel, vec4f(0.0));
    textureStore(carriedOut, pixel, vec4f(0.0));
    return;
  }
  let source = previousPixel(pixel);
  var history = vec4f(0.0);
  var albedo = vec4f(0.0);
  var carried = vec4f(0.0);
  if (onScreen(source) && isZooming()) {
    let place = previousPlace(pixel);
    history = between(previousLight, place);
    albedo = between(previousAlbedo, place);
    carried = between(previousCarried, place);
  } else if (onScreen(source)) {
    history = textureLoad(previousLight, source, 0);
    albedo = textureLoad(previousAlbedo, source, 0);
    carried = textureLoad(previousCarried, source, 0);
  }
  if (isFinished(history.a, pixel)) {
    textureStore(lightOut, pixel, history);
    textureStore(albedoOut, pixel, albedo);
    textureStore(irradianceOut, pixel, vec4f(history.rgb / max(albedo.rgb, vec3f(0.01)), history.a));
    textureStore(carriedOut, pixel, carried);
    return;
  }

  let hash = pixelHash(pixel);
  let frame = u32(view.frame);
  seed = scramble(hash ^ scramble(frame));
  let surface = loadSurface(pixel);
  let past = min(history.a, historyLimitAt(pixel));
  let established = past >= ESTABLISHED;
  let tile = scramble(id.x / 8u + scramble(id.y / 8u));

  // Bounce light. On skipped frames the carried mean stands in for a fresh ray.
  var bounce = carried.yzw;
  if (!established || (tile + frame) % BOUNCE_INTERVAL == 0u) {
    bounce = min(bounceLight(surface, pixel, sequence(hash, 1u, frame / BOUNCE_INTERVAL)), vec3f(BRIGHTEST));
    let samples = select(past, past / f32(BOUNCE_INTERVAL), established);
    carried = vec4f(carried.x, mix(carried.yzw, bounce, 1.0 / (samples + 1.0)));
  }
  var light = surface.albedo * bounce;

  // Sunlight. Pixels without a fresh ray use the visibility they carry.
  let traced = textureLoad(sunlight, pixel, 0).xy;
  if (traced.x != AWAY) {
    var reached = carried.x;
    if (traced.x >= 0.0) {
      reached = traced.x;
      carried.x = mix(carried.x, reached, 1.0 / (past / traced.y + 1.0));
    }
    light += scatter(surface, sunTarget(hash)) * view.sunColour * reached;
  }

  // Faint lantern light gets fewer rays that count for more, so the average stays exact.
  let odds = lanternOdds(surface.position);
  if (fract(f32(tile % 1024u) / 1024.0 + f32(frame % 1024u) * 0.6180339887) < odds) {
    let lamp = sampleLantern(surface.position);
    let reached = reaches(surface, pixel, lamp.direction, lamp.distance);
    light += min(scatter(surface, lamp.direction) * lamp.irradiance * reached, vec3f(BRIGHTEST * 2.0)) / odds;
  }

  let count = past + 1.0;
  light = mix(history.rgb, light, 1.0 / count);
  // Accumulate coverage alongside colour so tiny leaf edges don't flicker with the jitter.
  let leaf = select(0.0, 1.0, textureLoad(albedoBuffer, pixel, 0).a > 0.9);
  albedo = mix(albedo, vec4f(surface.albedo, leaf), 1.0 / count);
  textureStore(lightOut, pixel, vec4f(light, count));
  textureStore(albedoOut, pixel, fairHalf(albedo));
  textureStore(irradianceOut, pixel, vec4f(light / max(albedo.rgb, vec3f(0.01)), count));
  textureStore(carriedOut, pixel, fairHalf(carried));
}
