// Follows the water: what lies under it and what it mirrors.
//
// Every view ray meets calm water at the same angle, so all mirror rays run parallel. What a
// spot on the water mirrors therefore never changes while the camera pans. The mirror image
// sharpens over frames like all other light, and ripples.wgsl bends it afterwards.

@group(0) @binding(9) var<storage, read> cache: array<CacheCell>;

@group(1) @binding(3) var lightBefore: texture_2d<f32>;
@group(1) @binding(4) var lightNow: texture_2d<f32>;
@group(1) @binding(5) var bedBefore: texture_2d<f32>;
@group(1) @binding(6) var mirrorBefore: texture_2d<f32>;
@group(1) @binding(7) var waterBefore: texture_2d<f32>;
@group(1) @binding(8) var bedOut: texture_storage_2d<rgba16float, write>; // light from under water, share of samples under water
@group(1) @binding(9) var mirrorOut: texture_storage_2d<rgba16float, write>; // mirrored light, share of mirror rays that hit
@group(1) @binding(10) var waterOut: texture_storage_2d<rgba16float, write>; // mean hit distance, mean depth, mirror rays, basin

const MIRROR_SAMPLES = 256.0;
const MIRROR_NEAR = 1.2; // metres covered by screen-space rays, which catch the grass on the bank
const SAME_PLACE = 0.2; // metres between a hit and a visible surface that still count as one
const SOFTENING = 0.08; // metres, about one voxel of a tree. Jitter this wide smooths the voxels
const BRIGHTEST = 12.0;

struct Reflection { light: vec3f, distance: f32 } // the distance is negative for open sky

// Where the screen already shows the hit, its finished light is sharper than any new estimate.
fn mirrored(pixel: vec2i, origin: vec3f, height: f32) -> Reflection {
  let direction = reflect(-view.toEye, vec3f(0.0, 1.0, 0.0));
  let near = nearHit(pixel, height, direction, MIRROR_NEAR);
  if (near.x >= 0) {
    let distance = f32(pixel.y - near.y) / (dot(direction, view.up) * view.pixelsPerMetre);
    return Reflection(textureLoad(lightNow, near, 0).rgb, distance);
  }
  let jitter = (vec3f(random(), 0.5, random()) - 0.5) * SOFTENING;
  let hit = traceRay(origin + jitter, direction, FAR, false);
  if (hit.distance < 0.0) { return Reflection(vec3f(0.0), -1.0); }
  let p = origin + direction * hit.distance;
  let shown = vec2i(floor(screenPosition(p) + view.jitter));
  if (onScreen(shown)) {
    let gap = fromDepth(textureLoad(depthBuffer, shown, 0)) - dot(p - view.focus, view.toEye);
    if (abs(gap) < SAME_PLACE) { return Reflection(textureLoad(lightNow, shown, 0).rgb, hit.distance); }
  }
  return Reflection(shade(matterAt(hit, p), p), hit.distance);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let pixel = vec2i(id.xy);
  if (!onScreen(pixel)) { return; }
  let source = previousPixel(pixel);
  var before = vec4f(0.0);
  var bed = vec4f(0.0);
  var mirror = vec4f(0.0);
  var water = vec4f(0.0);
  if (onScreen(source)) {
    before = textureLoad(lightBefore, source, 0);
    if (view.water == WATER_FOLLOWED) {
      bed = textureLoad(bedBefore, source, 0);
      mirror = textureLoad(mirrorBefore, source, 0);
      water = textureLoad(waterBefore, source, 0);
    }
  }

  if (isFinished(before.a, pixel)) {
    textureStore(bedOut, pixel, bed);
    textureStore(mirrorOut, pixel, mirror);
    textureStore(waterOut, pixel, water);
    return;
  }

  seed = scramble(pixelHash(pixel) ^ scramble(u32(view.frame) + 0x9e3779b9u));
  let surface = loadSurface(pixel);
  // A lake is rasterised at its bed. A raised basin is rasterised at its
  // own waterline, even when several bowls share the same ground position.
  let code = textureLoad(albedoBuffer, pixel, 0).a;
  let basin = code > 0.0 && !surface.leaf;
  let depth = select(waterLevel(surface.position.xz) - surface.position.y, code / BASIN_SCALE, basin);
  let now = textureLoad(lightNow, pixel, 0);
  if (depth > 0.0 && now.a > 0.0) {
    // The light pass only keeps a mean. Undoing its last step gives back this frame's sample.
    bed = mix(bed, vec4f(max(before.rgb + (now.rgb - before.rgb) * now.a, vec3f(0.0)), 1.0), 1.0 / now.a);

    let rise = select(depth / view.toEye.y, 0.0, basin);
    let found = mirrored(pixel, surface.position + view.toEye * rise, surface.height + rise);
    let count = min(water.z, select(MIRROR_SAMPLES - 1.0, view.historyLimit, isZooming())) + 1.0;
    if (found.distance >= 0.0) {
      // The shape of the mirror image outlives a change of light. Its colours do not.
      let hits = round((count - 1.0) * mirror.a);
      let colours = mirror.rgb / max(mirror.a, 1e-4);
      let fresh = mix(colours, min(found.light, vec3f(BRIGHTEST)), 1.0 / (min(hits, view.historyLimit) + 1.0));
      mirror.a = mix(mirror.a, 1.0, 1.0 / count);
      mirror = vec4f(fresh * mirror.a, mirror.a);
      water.x = mix(water.x, found.distance, 1.0 / (hits + 1.0));
    } else {
      mirror *= 1.0 - 1.0 / count;
    }
    water = vec4f(water.x, mix(water.y, depth, 1.0 / count), count, f32(basin));
  } else {
    bed *= 1.0 - 1.0 / max(now.a, 1.0);
  }
  textureStore(bedOut, pixel, fairHalf(bed));
  textureStore(mirrorOut, pixel, fairHalf(mirror));
  textureStore(waterOut, pixel, fairHalf(water));
}
