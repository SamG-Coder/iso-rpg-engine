// Lays the characters over the finished world, with the shadows they cast on it.
// Expects present.wgsl, ripples.wgsl and actors.wgsl.

@group(0) @binding(11) var<storage, read> actors: ActorList;
@group(0) @binding(12) var actorColour: texture_2d_array<f32>;
@group(0) @binding(13) var actorHeight: texture_2d_array<f32>;
@group(0) @binding(14) var actorSun: texture_depth_2d_array;
@group(0) @binding(15) var depthBuffer: texture_depth_2d;

const MOST_SUN = 0.86; // of the light on a surface, some always comes from the sky
const BODY = 0.34; // metres, how far a standing body darkens the ground around it

// The share of sunlight that the characters leave over at a point of the world.
fn sunPastActors(p: vec3f) -> f32 {
  var lit = 1.0;
  for (var i = 0u; i < actors.count; i++) {
    let tile = actors.tiles[i];
    let place = sunPlace(tile, p);
    if (any(abs(place.xy) > vec2f(0.99)) || place.z > 1.5) { continue; }
    let size = f32(textureDimensions(actorSun).x);
    let at = (place.xy * vec2f(0.5, -0.5) + 0.5) * size;
    // The sun is a disc, so shadows soften with the distance to what casts them.
    let blur = max(1.5, -place.z * view.sunRadius * size / TILE_METRES);
    var free = 0.0;
    for (var k = 0; k < 12; k++) {
      let angle = f32(k) * 2.3999632;
      let texel = vec2i(at + vec2f(cos(angle), sin(angle)) * sqrt((f32(k) + 0.5) / 12.0) * blur);
      free += sunPasses(textureLoad(actorSun, texel, i32(i), 0), place.z);
    }
    lit *= free / 12.0;
  }
  return lit;
}

// The share of sky that the characters leave over near their feet.
fn skyPastActors(p: vec3f) -> f32 {
  var open = 1.0;
  for (var i = 0u; i < actors.count; i++) {
    let offset = p - actors.tiles[i].middle;
    let away = length(offset.xz) / BODY;
    let below = clamp(1.0 - abs(offset.y + centreHeight(actors.tiles[i])) / 1.2, 0.0, 1.0);
    open *= 1.0 - 0.6 * below * exp(-away * away);
  }
  return open;
}

fn shadeWorld(pixel: vec2i, colour: vec3f) -> vec3f {
  let depth = textureLoad(depthBuffer, pixel, 0);
  if (actors.count == 0u || depth >= 1.0) { return colour; }
  let p = worldPosition(vec2f(pixel) + 0.5 + view.jitter, depth);
  let normal = textureLoad(normalBuffer, pixel, 0).xyz;
  let facing = dot(normal, view.sunDirection);
  let direct = textureLoad(carried, pixel, 0).x * luminance(view.sunColour) * max(facing, -0.5 * facing) / PI;
  let sunShare = clamp(direct / max(luminance(textureLoad(irradiance, pixel, 0).rgb), 1e-4), 0.0, MOST_SUN);
  return colour * ((1.0 - sunShare) * skyPastActors(p) + sunShare * sunPastActors(p)) * dampness(p, pixel);
}

// Wet ground is darker. Grass hardly shows it.
fn dampness(p: vec3f, pixel: vec2i) -> f32 {
  if (view.wake.w == 0.0) { return 1.0; }
  let low = smoothstep(0.3, 0.08, p.y - groundHeight(p.xz));
  let leaf = textureLoad(albedoMean, pixel, 0).g > 1.25 * textureLoad(albedoMean, pixel, 0).r;
  return 1.0 - wakeAt(p.xz).b * low * select(0.68, 0.35, leaf);
}

// How much of the world around a pixel stands in front of a height. Single leaves come out soft.
fn inFront(pixel: vec2i, height: f32) -> f32 {
  let spacing = 1 + i32(view.softness); // what is blurred has no sharp edge either
  var count = 0.0;
  for (var i = 0; i < 9; i++) {
    count += select(0.0, 1.0, fromDepth(textureLoad(depthBuffer, pixel + (vec2i(i % 3, i / 3) - 1) * spacing, 0)) > height + 0.05);
  }
  return count / 9.0;
}

const RING_WIDTH = 0.034; // metres, half of it
const RING_COLOUR = vec3f(5.2, 4.3, 2.7); // as bright as the exposure makes it

// The place to which the hero walks: a thin ring on the ground. It lies on the land or the water and
// shines faintly through whatever stands in front of it.
fn withMarker(pixel: vec2i, world: vec3f) -> vec3f {
  let ring = view.marker;
  if (ring.w <= 0.0) { return world; }
  let middle = vec3f(ring.x, surfaceHeight(ring.xy), ring.y);
  let place = vec2f(pixel) + 0.5;
  if (distance(place, screenPosition(middle)) > (ring.z + 0.3) * 1.5 * view.pixelsPerMetre) { return world; }
  var spot = middle;
  for (var i = 0; i < 3; i++) {
    let offset = (place - view.size * 0.5) * vec2f(1.0, -1.0) / view.pixelsPerMetre;
    let start = view.focus + view.right * offset.x + view.up * offset.y;
    spot = start + view.toEye * ((surfaceHeight(spot.xz) - start.y) / view.toEye.y);
  }
  let pixelWidth = 1.2 / view.pixelsPerMetre;
  let away = distance(spot.xz, ring.xy);
  let line = smoothstep(RING_WIDTH + pixelWidth, RING_WIDTH, abs(away - ring.z));
  let shade = smoothstep(RING_WIDTH * 3.5 + pixelWidth, RING_WIDTH, abs(away - ring.z));
  let rise = fromDepth(textureLoad(depthBuffer, pixel, 0)) - dot(spot - view.focus, view.toEye);
  let shown = ring.w * mix(1.0, 0.3, smoothstep(0.35, 0.8, rise));
  return mix(world * (1.0 - 0.5 * shade * shown), RING_COLOUR / view.exposure, line * shown * 0.9);
}

// Where feet or a boat would be: the ground, or the water above it.
fn surfaceHeight(p: vec2f) -> f32 { return max(groundHeight(p), waterLevel(p)); }

fn withActors(pixel: vec2i, world: vec3f) -> vec3f {
  var colour = world;
  let burning = view.fireCount > 0.0 || view.torch.w > 0.0;
  if (burning) {
    colour = withFlames(pixel, colour, fromDepth(textureLoad(depthBuffer, pixel, 0)));
  }
  var nearest = -1e30;
  for (var i = 0u; i < actors.count; i++) {
    let place = vec2i(vec2f(pixel) - tileCorner(actors.tiles[i]));
    if (any(place < vec2i(0)) || any(vec2f(place) >= vec2f(actors.tilePixels))) { continue; }
    let seen = textureLoad(actorColour, place, i32(i), 0);
    if (seen.a == 0.0) { continue; }
    let height = textureLoad(actorHeight, place, i32(i), 0).x;
    if (height < nearest) { continue; }
    nearest = height;
    var free = 1.0 - inFront(pixel, height);
    if (actors.tiles[i].water.x > 0.0) {
      // What is under water was drawn with it.
      let p = worldPosition(vec2f(pixel) + 0.5 + view.jitter, toDepth(height));
      free *= smoothstep(-0.008, 0.008, p.y - surfaceOf(p.xz));
    }
    var surface = seen.rgb / seen.a;
    if (burning) { surface = withFlames(pixel, surface, height); }
    colour = mix(colour, surface, seen.a * free);
  }
  return colour;
}
