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
    let below = clamp(1.0 - abs(offset.y + 0.95) / 1.2, 0.0, 1.0);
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
  return colour * ((1.0 - sunShare) * skyPastActors(p) + sunShare * sunPastActors(p));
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

fn withActors(pixel: vec2i, world: vec3f) -> vec3f {
  var colour = world;
  for (var i = 0u; i < actors.count; i++) {
    let place = vec2i(vec2f(pixel) - tileCorner(actors.tiles[i]));
    if (any(place < vec2i(0)) || any(vec2f(place) >= vec2f(actors.tilePixels))) { continue; }
    let seen = textureLoad(actorColour, place, i32(i), 0);
    if (seen.a == 0.0) { continue; }
    let free = 1.0 - inFront(pixel, textureLoad(actorHeight, place, i32(i), 0).x);
    colour = mix(colour, seen.rgb / seen.a, seen.a * free);
  }
  return colour;
}
