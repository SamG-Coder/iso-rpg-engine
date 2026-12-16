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
// Decoded only in lighting. Hair shares normal type zero with metal and
// uses the upper half of albedo alpha for its strand direction.
const HAIR = 4u;

// The share of the sun that the character itself leaves over at a point. The edge of a shadow widens
// with the distance to what casts it, so a first look around finds out how far away that is.
fn ownShadow(tile: ActorTile, p: vec3f, turn: f32) -> f32 {
  let place = sunPlace(tile, p);
  let texels = f32(textureDimensions(sunTiles).x) / TILE_METRES; // per metre
  let at = (place.xy * vec2f(0.5, -0.5) + 0.5) * TILE_METRES * texels;
  let layer = i32(tile.layer);
  let sharp = 1.5 / texels;

  // Only what reaches into the cone between the point and the disc of the sun is in the way.
  let reach = max(sharp, 0.5 * view.sunRadius);
  let looks = samplesFor(reach * texels);
  var gap = 0.0;
  var blockers = 0.0;
  for (var i = 0; i < looks; i++) {
    let offset = onDisc(i, looks, turn);
    let away = dot(offset, offset) * reach; // closer together in the middle, where the cone is narrow
    let depth = textureLoad(sunTiles, vec2i(at + offset * length(offset) * reach * texels), layer, 0);
    if (sunPasses(depth, place.z + away / max(view.sunRadius, 0.1)) > 0.0) { continue; }
    gap += (0.5 - depth) * SUN_RANGE - place.z;
    blockers += 1.0;
  }
  let blur = clamp(view.sunRadius * gap / max(blockers, 1.0), sharp, reach);
  let count = samplesFor(blur * texels);
  var lit = 0.0;
  for (var i = 0; i < count; i++) {
    let offset = onDisc(i, count, turn) * blur;
    lit += sunPasses(textureLoad(sunTiles, vec2i(at + offset * texels), layer, 0), place.z + length(offset));
  }
  return lit / f32(count);
}

// Wide discs need more samples to look smooth. `radius` in texels.
fn samplesFor(radius: f32) -> i32 { return clamp(i32(radius * 5.0), 8, 96); }

// Point `i` of `count`, spread evenly over a disc of radius one.
fn onDisc(i: i32, count: i32, turn: f32) -> vec2f {
  let angle = turn + f32(i) * 2.3999632;
  return vec2f(cos(angle), sin(angle)) * sqrt((f32(i) + 0.5) / f32(count));
}

// For places that the cache does not know: sky above and the ground that mirrors a little of it.
fn underOpenSky() -> CacheCell {
  let mean = mix(view.horizon, view.zenith, 0.5) * 0.6;
  let up = vec3f(0.0, 0.3, 0.0);
  return CacheCell(mean, 1.0, mean.r * up, 1u, mean.g * up, 0.0, mean.b * up, 0.0);
}

// All eight cache cells around a point, blended. Characters get no second frame to average over.
fn lightAround(p: vec3f) -> CacheCell {
  let place = p / CACHE_CELL - 0.5;
  let base = floor(place);
  let f = place - base;
  var sum = CacheCell();
  var total = 0.0;
  for (var i = 0; i < 8; i++) {
    let corner = vec3i(i & 1, (i >> 1) & 1, i >> 2);
    let near = mix(1.0 - f, f, vec3f(corner));
    let cell = cacheCell(vec3i(base) + corner);
    if (cell.place == 0u) { continue; }
    let weight = near.x * near.y * near.z;
    sum.mean += cell.mean * weight;
    sum.red += cell.red * weight;
    sum.green += cell.green * weight;
    sum.blue += cell.blue * weight;
    total += weight;
  }
  if (total == 0.0) { return underOpenSky(); }
  let scale = 1.0 / total;
  return CacheCell(sum.mean * scale, 0.0, sum.red * scale, 1u, sum.green * scale, 0.0, sum.blue * scale, 0.0);
}

fn heightAt(texel: vec2i, layer: i32) -> f32 { return (0.5 - textureLoad(depthTiles, texel, layer, 0)) * 2.0 * TILE_METRES; }

// Folds and the hollows between limbs see less of the sky.
fn openness(texel: vec2i, layer: i32, height: f32, turn: f32) -> f32 {
  let reach = 0.16 * actors.tilePixels * f32(SUPERSAMPLE) / TILE_METRES;
  var closed = 0.0;
  for (var i = 0; i < 12; i++) {
    let offset = onDisc(i, 12, turn);
    let rise = heightAt(texel + vec2i(offset * reach), layer) - height;
    let metres = length(offset) * 0.16;
    closed += clamp(rise / metres, 0.0, 1.0) * smoothstep(0.45, 0.1, rise);
  }
  return 1.0 - 0.75 * closed / 12.0;
}

// Soften the terminator on skin, with red light travelling furthest.
// Wool picks up a broad grazing sheen from the ends of its fibres.
fn actorReflection(albedo: vec4f, material: u32, normal: vec3f, tangent: vec3f, direction: vec3f) -> vec3f {
  let cosine = dot(normal, direction);
  if (material == HAIR) {
    // Hair reflects in a band across the strand, strongest when the
    // half-vector is perpendicular to the shaft (Kajiya-Kay).
    let alignment = dot(tangent, normalize(direction + view.toEye));
    let sheen = pow(max(0.0, 1.0 - alignment * alignment), 32.0);
    let glint = (0.045 + 0.30 * sqrt(albedo.rgb)) * sheen;
    return (albedo.rgb + glint) * max(cosine, 0.0) / PI;
  }
  if (material == SKIN) {
    let wrap = vec3f(0.38, 0.17, 0.10);
    let diffuse = max(vec3f(0.0), cosine + wrap) / (1.0 + wrap);
    return albedo.rgb * diffuse / PI + 0.55 * specular(normal, direction, albedo.a);
  }
  if (material == CLOTH) {
    let edge = 1.0 - clamp(dot(normal, view.toEye), 0.0, 1.0);
    let fibres = sqrt(albedo.rgb) * (0.48 * edge * edge);
    return (albedo.rgb + fibres) * max(cosine, 0.0) / PI;
  }
  return reflected(albedo.rgb, albedo.a, normal, direction);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.z >= actors.count || any(vec2f(id.xy) >= vec2f(actors.tilePixels))) { return; }
  let tile = actors.tiles[id.z];
  let layer = i32(id.z);
  var albedo = vec4f(0.0);
  var normal = vec3f(0.0);
  var material = 0u;
  var tangent = vec3f(0.0);
  var height = 0.0;
  var covered = 0.0;
  for (var i = 0; i < SUPERSAMPLE * SUPERSAMPLE; i++) {
    let texel = vec2i(id.xy) * SUPERSAMPLE + vec2i(i % SUPERSAMPLE, i / SUPERSAMPLE);
    if (textureLoad(depthTiles, texel, layer, 0) >= 1.0) { continue; }
    let colour = textureLoad(albedoTiles, texel, layer, 0);
    let surface = textureLoad(normalTiles, texel, layer, 0);
    let n = surface.xyz * 2.0 - 1.0;
    normal += n;
    let kind = u32(round(surface.a * 3.0));
    let hair = kind == 0u && colour.a > 0.5;
    let roughness = select(colour.a, colour.a * (255.0 / 127.0), kind == 0u);
    albedo += vec4f(colour.rgb * colour.rgb, select(roughness, 0.5, hair));
    if (covered == 0.0) {
      material = select(kind, HAIR, hair);
      if (hair) {
        let angle = (colour.a * 255.0 - 128.0) * (PI / 127.0);
        tangent = basisAround(normalize(n)) * vec3f(cos(angle), sin(angle), 0.0);
      }
    }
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

  if (dot(normal, view.sunDirection) > select(0.0, -0.38, material == SKIN)) {
    var lit = ownShadow(tile, p, turn);
    if (lit > 0.0) {
      var through = 0.0;
      for (var i = 0; i < SUN_RAYS; i++) { through += visibility(p, sunSample(random2()), FAR); }
      lit *= through / f32(SUN_RAYS);
    }
    light += actorReflection(albedo, material, normal, tangent, view.sunDirection) * view.sunColour * lit;
  }
  if (lanternOdds(p) > 0.0) {
    var lamp = vec3f(0.0);
    for (var i = 0; i < LANTERN_RAYS; i++) {
      let ray = sampleLantern(p);
      lamp += actorReflection(albedo, material, normal, tangent, ray.direction) * ray.irradiance * visibility(p, ray.direction, ray.distance);
    }
    light += lamp / f32(LANTERN_RAYS);
  }
  let share = covered / f32(SUPERSAMPLE * SUPERSAMPLE);
  textureStore(colourOut, id.xy, layer, vec4f(light * share, share));
  textureStore(heightOut, id.xy, layer, vec4f(height, 0.0, 0.0, 0.0));
}
