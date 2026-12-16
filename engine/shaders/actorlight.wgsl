// Lights the characters. They cover few pixels, so each one can afford many rays per frame and
// needs no history: nothing trails behind a moving character.
// Expects rays.wgsl, radiance.wgsl, material.wgsl and actors.wgsl.

@group(0) @binding(9) var<storage, read> cache: array<CacheCell>;

@group(1) @binding(0) var<storage, read> actors: ActorList;
@group(1) @binding(1) var albedoTiles: texture_2d_array<f32>;
@group(1) @binding(2) var normalTiles: texture_2d_array<f32>;
@group(1) @binding(3) var depthTiles: texture_depth_2d_array;
@group(1) @binding(4) var sunTiles: texture_depth_2d_array;
@group(1) @binding(5) var colourOut: texture_storage_2d_array<rgba16float, write>;
@group(1) @binding(6) var heightOut: texture_storage_2d_array<r32float, write>;

const SUN_RAYS = 12;
const LANTERN_RAYS = 4;

// The share of the sun that the character itself leaves over at a point.
fn ownShadow(tile: ActorTile, p: vec3f) -> f32 {
  let place = sunPlace(tile, p);
  let size = f32(textureDimensions(sunTiles).x);
  let at = (place.xy * vec2f(0.5, -0.5) + 0.5) * size;
  var lit = 0.0;
  for (var i = 0; i < 9; i++) {
    lit += sunPasses(textureLoad(sunTiles, vec2i(at) + vec2i(i % 3, i / 3) * 2 - 2, i32(tile.layer), 0), place.z);
  }
  return lit / 9.0;
}

// All eight cache cells around a point, blended. Characters get no second frame to average over.
fn lightAround(p: vec3f) -> CacheCell {
  let place = (p - vec3f(-world.halfSize, CACHE_BASE, -world.halfSize)) / CACHE_CELL - 0.5;
  let base = floor(place);
  let f = place - base;
  var sum = CacheCell();
  for (var i = 0; i < 8; i++) {
    let corner = vec3i(i & 1, (i >> 1) & 1, i >> 2);
    let near = mix(1.0 - f, f, vec3f(corner));
    let cell = cache[cacheIndex(vec3i(base) + corner)];
    let weight = near.x * near.y * near.z * cell.valid;
    sum.mean += cell.mean * weight;
    sum.red += cell.red * weight;
    sum.green += cell.green * weight;
    sum.blue += cell.blue * weight;
    sum.valid += weight;
  }
  let scale = 1.0 / max(sum.valid, 1e-3);
  return CacheCell(sum.mean * scale, 0.0, sum.red * scale, 1.0, sum.green * scale, 0.0, sum.blue * scale, 0.0);
}

fn heightAt(texel: vec2i, layer: i32) -> f32 { return (0.5 - textureLoad(depthTiles, texel, layer, 0)) * 2.0 * TILE_METRES; }

// Folds and the hollows between limbs see less of the sky.
fn openness(texel: vec2i, layer: i32, height: f32, turn: f32) -> f32 {
  let reach = 0.16 * actors.tilePixels * f32(SUPERSAMPLE) / TILE_METRES;
  var closed = 0.0;
  for (var i = 0; i < 12; i++) {
    let angle = turn + f32(i) * 2.3999632;
    let radius = reach * sqrt((f32(i) + 0.5) / 12.0);
    let rise = heightAt(texel + vec2i(vec2f(cos(angle), sin(angle)) * radius), layer) - height;
    let metres = radius / reach * 0.16;
    closed += clamp(rise / metres, 0.0, 1.0) * smoothstep(0.45, 0.1, rise);
  }
  return 1.0 - 0.75 * closed / 12.0;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.z >= actors.count || any(vec2f(id.xy) >= vec2f(actors.tilePixels))) { return; }
  let tile = actors.tiles[id.z];
  let layer = i32(id.z);
  var albedo = vec4f(0.0);
  var normal = vec3f(0.0);
  var height = 0.0;
  var covered = 0.0;
  for (var i = 0; i < SUPERSAMPLE * SUPERSAMPLE; i++) {
    let texel = vec2i(id.xy) * SUPERSAMPLE + vec2i(i % SUPERSAMPLE, i / SUPERSAMPLE);
    if (textureLoad(depthTiles, texel, layer, 0) >= 1.0) { continue; }
    let colour = textureLoad(albedoTiles, texel, layer, 0);
    albedo += vec4f(colour.rgb * colour.rgb, colour.a);
    normal += textureLoad(normalTiles, texel, layer, 0).xyz * 2.0 - 1.0;
    height += heightAt(texel, layer);
    covered += 1.0;
  }
  if (covered == 0.0) {
    textureStore(colourOut, id.xy, layer, vec4f(0.0));
    return;
  }
  albedo /= covered;
  normal = normalize(normal + view.toEye * 1e-3);
  height = height / covered + heightToEye(tile.middle);
  let pixel = tileCorner(tile) + vec2f(id.xy) + 0.5;
  let p = worldPosition(pixel + view.jitter, toDepth(height)) + normal * 0.015;

  // The pattern of random numbers belongs to the tile and never changes, so shadows do not flicker.
  seed = scramble(id.x + scramble(id.y + 1u));
  let turn = random() * 6.2831853;
  let around = lightAround(p);
  let bounced = around.mean + 1.6 * vec3f(dot(around.red, normal), dot(around.green, normal), dot(around.blue, normal));
  let open = openness(vec2i(id.xy) * SUPERSAMPLE, layer, height - heightToEye(tile.middle), turn);
  var light = albedo.rgb * max(bounced, around.mean * 0.15) * open;

  if (dot(normal, view.sunDirection) > 0.0) {
    var lit = ownShadow(tile, p);
    if (lit > 0.0) {
      var through = 0.0;
      for (var i = 0; i < SUN_RAYS; i++) { through += visibility(p, sunSample(random2()), FAR); }
      lit *= through / f32(SUN_RAYS);
    }
    light += reflected(albedo.rgb, albedo.a, normal, view.sunDirection) * view.sunColour * lit;
  }
  if (lanternOdds(p) > 0.0) {
    var lamp = vec3f(0.0);
    for (var i = 0; i < LANTERN_RAYS; i++) {
      let ray = sampleLantern(p);
      lamp += reflected(albedo.rgb, albedo.a, normal, ray.direction) * ray.irradiance * visibility(p, ray.direction, ray.distance);
    }
    light += lamp / f32(LANTERN_RAYS);
  }
  let share = covered / f32(SUPERSAMPLE * SUPERSAMPLE);
  textureStore(colourOut, id.xy, layer, vec4f(light * share, share));
  textureStore(heightOut, id.xy, layer, vec4f(height, 0.0, 0.0, 0.0));
}
