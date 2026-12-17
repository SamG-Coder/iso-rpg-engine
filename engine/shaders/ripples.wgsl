// Moving water, drawn over the finished image. Expects present.wgsl.
//
// Nothing is traced here. The waves come from waves.js. Each ripple tilts the water a little, and the tilt says where in the
// finished mirror image and bed to look. That keeps moving water as free of noise as the rest.

const WIND = vec2f(0.8, 0.6);
const MIRROR_TAPS = 12;
const MOSTLY_WATER = 0.3; // share of samples from which a pixel may be looked up
const USUAL_DISTANCE = 6.0; // metres to whatever is mirrored, where the sky hides the answer
const EYE_DISTANCE = 70.0; // metres, for glints only
const BRIGHTEST_GLINT = 16.0;
const SPARK = 0.018; // metres, the size of a facet that flashes
const GLITTER = 0.3; // strength of sun and lantern in the waves. All of it would hide the water
const GLOW = 0.05; // share of the glitter that is an even shine, the rest is sparks
const FOCUSING = 0.25; // sideways shift of light per metre of depth and unit of slope: 1 - 1/1.333
const WAVE_TURN = mat2x2f(0.82, 0.57, -0.57, 0.82); // of the second tile against the first
const FINE_TURN = mat2x2f(0.28, -0.96, 0.96, 0.28); // of its small copy, which makes the finest ripples
const FINE = 3.3; // how much smaller that is
const CLOUD_HEIGHT = 130.0; // metres. Low, so that their mirror images keep a shape between the waves
const CLOUD_TILE = 210.0; // metres after which they repeat

struct Ripples {
  slope: vec2f,
  hidden: f32, // variance of the slopes that no tile shows
}

// How strong the wind is over a spot. Gusts wander over open water as darker, rougher patches, and
// between them it lies almost smooth.
fn windAt(p: vec2f) -> f32 {
  let drift = p - WIND * view.time * 1.1;
  let broad = textureSampleLevel(waves, linearRepeat, drift / 97.0, 2, 2.0).y;
  let fine = textureSampleLevel(waves, linearRepeat, drift.yx / 41.0 + 0.3, 2, 1.0).x;
  return 0.25 + 0.55 * broad + 0.35 * fine;
}

// What wake.wgsl knows about a spot.
fn wakeAt(p: vec2f) -> vec4f {
  let inside = min(p - view.wake.xy, view.wake.xy + view.wake.z - p);
  let edge = min(inside.x, inside.y);
  if (view.wake.w == 0.0 || edge <= 0.0) { return vec4f(0.0); }
  return textureSampleLevel(wakeMap, linearRepeat, p / view.wake.z, 0.0) * smoothstep(0.0, 1.5, edge);
}

fn wakeSlope(p: vec2f) -> vec2f {
  if (view.wake.w == 0.0) { return vec2f(0.0); }
  let e = vec2f(WAKE_CELL, 0.0);
  return vec2f(wakeAt(p + e).r - wakeAt(p - e).r, wakeAt(p + e.yx).r - wakeAt(p - e.yx).r) / (2.0 * WAKE_CELL);
}

// One tile of waves: slope, height, and square of the slope. Far zoom reads its smaller copies.
fn waveTile(p: vec2f, layer: u32, smaller: f32) -> vec4f {
  let metres = WAVE_TILES[layer] / smaller;
  let lod = max(0.0, log2(f32(WAVE_TEXELS) / (metres * view.pixelsPerMetre)));
  return textureSampleLevel(waves, linearRepeat, p / metres, layer, lod);
}

// `wind` is world.ripple times windAt(), which hardly changes from one pixel to the next.
fn ripplesAt(p: vec2f, depth: f32, wind: f32) -> Ripples {
  // Long waves die out first where it gets shallow. Ripples gather on the crests.
  let long = waveTile(p, 0u, 1.0);
  let short = waveTile(WAVE_TURN * p, 1u, 1.0);
  let fine = waveTile(FINE_TURN * p, 1u, FINE);
  let crest = clamp(0.75 + 0.9 * long.b, 0.35, 1.5);
  let strength = wind * vec3f(smoothstep(0.0, 0.9, depth), smoothstep(0.0, 0.2, depth), 0.85 * crest * smoothstep(0.0, 0.1, depth));
  let unseen = max(vec3f(0.0), vec3f(long.a - dot(long.xy, long.xy), short.a - dot(short.xy, short.xy), fine.a - dot(fine.xy, fine.xy)));
  // Small waves ride on those of the wake and break up the light on them.
  let wake = wakeSlope(p);
  let slope = long.xy * strength.x + short.xy * WAVE_TURN * strength.y + fine.xy * FINE_TURN * strength.z + wake;
  return Ripples(slope, dot(unseen, strength * strength) + 0.12 * dot(wake, wake));
}

// How high the water stands at this moment, waves included.
fn surfaceOf(p: vec2f) -> f32 {
  let level = waterLevel(p);
  let strength = world.ripple * windAt(p) * smoothstep(0.0, 0.9, level - groundHeight(p));
  return level + waveTile(p, 0u, 1.0).b * strength + wakeAt(p).r;
}

const CAUSTICS_END = 1.5; // metres of depth from where on the bed is too dim for them

// Ripples act as lenses. The brightness of the bed is how much they squeeze the light together.
fn caustic(bed: vec2f, depth: f32, wind: f32) -> f32 {
  let shown = smoothstep(CAUSTICS_END, 0.6 * CAUSTICS_END, depth);
  if (shown == 0.0) { return 1.0; }
  let across = view.sunDirection.xz / REFRACTION;
  let above = bed + across / sqrt(1.0 - dot(across, across)) * depth;
  let reach = depth * FOCUSING;
  let e = max(0.035, 0.8 / view.pixelsPerMetre);
  let middle = ripplesAt(above, depth, wind).slope;
  let dx = (ripplesAt(above + vec2f(e, 0.0), depth, wind).slope - middle) / e;
  let dz = (ripplesAt(above + vec2f(0.0, e), depth, wind).slope - middle) / e;
  let squeeze = (1.0 - dx.x * reach) * (1.0 - dz.y * reach) - dx.y * dz.x * reach * reach;
  return mix(1.0, min(1.0 / max(abs(squeeze), 0.14), 5.0), shown);
}

// The sky as water mirrors it, with clouds that drift over the land. `spread` is the range of slopes
// that a pixel sees, which blurs them.
fn cloudySky(spot: vec2f, direction: vec3f, spread: f32) -> vec3f {
  let clear = sky(direction);
  let rise = max(direction.y, 0.12);
  let place = spot + direction.xz / rise * CLOUD_HEIGHT - WIND * view.time * 2.3;
  let lod = log2(1.0 + spread * 2.0 * CLOUD_HEIGHT / rise * f32(WAVE_TEXELS) / CLOUD_TILE);
  let cloud = textureSampleLevel(waves, linearRepeat, place / CLOUD_TILE, 2, clamp(lod, 2.5, 5.0));
  let white = mix(view.sunColour, vec3f(luminance(view.sunColour)), 0.7);
  let lit = white * (0.12 + 0.1 * pow(max(dot(direction, view.sunDirection), 0.0), 3.0)) + view.zenith * 0.6;
  return mix(clear, lit, cloud.x * 0.45);
}

fn waterNormal(slope: vec2f) -> vec3f { return normalize(vec3f(-slope.x, 1.0, -slope.y)); }

fn fresnel(cosine: f32) -> f32 { return 0.02 + 0.98 * pow(1.0 - cosine, 5.0); }

// The slopes within one pixel: those too fine to see, and a little for what the tiles leave out.
fn slopeVariance(ripples: Ripples) -> f32 { return ripples.hidden + 2e-4; }

// Light of a small bright source, mirrored by the slopes within the pixel that happen to face it.
// Parallel view rays would make the whole lake flash at once, so glints see an eye at a distance.
fn glint(spot: vec3f, ripples: Ripples, toLight: vec3f, size: f32) -> f32 {
  let toEye = normalize(view.focus + view.toEye * EYE_DISTANCE - spot);
  let h = normalize(toLight + toEye);
  let miss = -h.xz / h.y - ripples.slope;
  // The facets lean every way around the slope that can be seen.
  let variance = slopeVariance(ripples) + 0.0012 + 0.5 * size * size;
  let upright = h.y * h.y;
  let facing = exp(-dot(miss, miss) / variance) / (PI * variance * upright * upright);
  return facing * fresnel(dot(toEye, h)) / (4.0 * toEye.y);
}

// Glitter is thousands of small facets that each flash for a moment when they tilt just right. This
// field of flashes is one on average and belongs to the water, not to the screen.
fn sparks(p: vec2f) -> f32 {
  let size = SPARK * exp2(ceil(log2(max(1.0, 1.1 / (view.pixelsPerMetre * SPARK)))));
  let cell = vec2i(floor(p / size));
  let bits = scramble(bitcast<u32>(cell.x) + scramble(bitcast<u32>(cell.y)));
  let lots = vec2f(f32(bits & 0xffffu), f32(bits >> 16u)) / 65535.0;
  let away = fract(p / size) - 0.5 - (vec2f(lots.x, fract(lots.y * 7.3)) - 0.5) * 0.45;
  let turn = fract(view.time * (0.7 + 0.9 * lots.x) + lots.y);
  let flash = smoothstep(0.0, 0.07, turn) * smoothstep(0.24, 0.1, turn);
  let isBright = step(0.6, fract(lots.x * 13.7));
  return 60.0 * isBright * flash * smoothstep(0.48, 0.08, length(away));
}

// The pixel that shows a point, or the nearest one toward `pixel` that looks into water.
fn waterPixel(pixel: vec2i, point: vec3f) -> vec2i {
  var shift = screenPosition(point) - vec2f(pixel) - 0.5;
  for (var i = 0; i < 4; i++) {
    let q = vec2i(floor(vec2f(pixel) + 0.5 + shift));
    if (onScreen(q) && textureLoad(bedBuffer, q, 0).a > MOSTLY_WATER) { return q; }
    shift *= 0.5;
  }
  return pixel;
}

// Finds what a tilted mirror shows. A tilted ray that travels `distance` ends where a straight
// one from another spot on the water would, so the answer is already in the mirror image.
fn mirrorPixel(pixel: vec2i, spot: vec3f, direction: vec3f, distance: f32) -> vec2i {
  let straight = reflect(-view.toEye, vec3f(0.0, 1.0, 0.0));
  return waterPixel(pixel, spot + (direction - straight * direction.y / straight.y) * distance);
}

fn tiltedMirror(slope: vec2f) -> vec3f { return reflect(-view.toEye, waterNormal(slope)); }

fn mirrorLight(pixel: vec2i, spot: vec3f, ripples: Ripples) -> vec3f {
  let direction = tiltedMirror(ripples.slope);
  var distance = USUAL_DISTANCE;
  for (var i = 0; i < 3; i++) {
    let at = mirrorPixel(pixel, spot, direction, distance);
    if (textureLoad(mirrorBuffer, at, 0).a > 0.1) { distance = textureLoad(waterBuffer, at, 0).x; }
  }
  // The range of slopes within a pixel blurs the image. The taps never sit closer than a pixel.
  let sharpest = 0.5 / (view.pixelsPerMetre * distance);
  let spread = sqrt(slopeVariance(ripples) + sharpest * sharpest);
  let above = cloudySky(spot.xz, direction, spread);
  var sum = vec3f(0.0);
  for (var i = 0; i < MIRROR_TAPS; i++) {
    let angle = f32(i) * 2.3999632;
    let radius = spread * sqrt((f32(i) + 0.5) / f32(MIRROR_TAPS)) * 1.4;
    let tap = tiltedMirror(ripples.slope + vec2f(cos(angle), sin(angle)) * radius);
    let mirror = textureLoad(mirrorBuffer, mirrorPixel(pixel, spot, tap, distance), 0);
    sum += mirror.rgb + (1.0 - mirror.a) * above;
  }
  return sum / f32(MIRROR_TAPS);
}

// Light from the bed, bent at the surface and filtered by the water on its way.
fn bedLight(pixel: vec2i, spot: vec3f, ripples: Ripples, wind: f32, basin: bool) -> vec3f {
  let direction = refract(-view.toEye, waterNormal(ripples.slope), 1.0 / REFRACTION);
  var depth = textureLoad(waterBuffer, pixel, 0).y;
  var at = pixel;
  if (basin) {
    // A flat basin stores its lining at the waterline. Project just the
    // horizontal travel of the refracted ray onto that plane.
    let offset = direction.xz * (depth / -direction.y);
    let lining = waterPixel(pixel, spot + vec3f(offset.x, 0.0, offset.y));
    // A nearby pixel can belong to a different tier of the fountain.
    if (abs(textureLoad(waterBuffer, lining, 0).y - depth) < 0.01) { at = lining; }
  } else {
    for (var i = 0; i < 2; i++) {
      at = waterPixel(pixel, spot + direction * (depth / -direction.y));
      depth = textureLoad(waterBuffer, at, 0).y;
    }
  }
  let bed = textureLoad(bedBuffer, at, 0);
  let share = bed.rgb / max(textureLoad(lightBuffer, at, 0).rgb, vec3f(1e-5));
  let arriving = textureLoad(irradiance, at, 0).rgb;

  // Only direct sunlight gathers into bright lines.
  let direct = textureLoad(carried, at, 0).x * luminance(view.sunColour) * max(view.sunDirection.y, 0.0) / PI;
  let sunShare = min(direct / max(luminance(arriving), 1e-4), 1.0);
  let lines = mix(1.0, caustic(spot.xz + direction.xz * (depth / -direction.y), depth, wind), sunShare);

  let clear = exp(-world.waterAbsorption * depth * (1.0 - 1.0 / direction.y));
  let shown = finishedColour(at) * min(share, vec3f(1.0)) / max(bed.a, 0.01);
  return shown * lines * clear + world.waterTint * arriving * (1.0 - clear);
}

// Where the view ray of a pixel meets the water. The bed below says which water that is. Streams
// slope a little, so the first guess is made once more from where it landed.
fn waterPoint(pixel: vec2i, basin: bool) -> vec3f {
  let depth = toDepth(textureLoad(normalBuffer, pixel, 0).a);
  let bed = worldPosition(vec2f(pixel) + 0.5 + view.jitter, depth);
  if (basin) { return bed; }
  var spot = bed;
  for (var i = 0; i < 2; i++) {
    let level = waterLevel(spot.xz);
    if (level > bed.y - 1.0) { spot = bed + view.toEye * ((level - bed.y) / view.toEye.y); }
  }
  return spot;
}

// The part of a character that is under water, seen through the moving surface. The view ray is bent,
// so it looks for the body a little away from where it would be in air.
fn withSunkActors(pixel: vec2i, spot: vec3f, ripples: Ripples, bed: vec3f) -> vec3f {
  var colour = bed;
  let direction = refract(-view.toEye, waterNormal(ripples.slope), 1.0 / REFRACTION);
  let arriving = textureLoad(irradiance, pixel, 0).rgb;
  for (var i = 0u; i < actors.count; i++) {
    let tile = actors.tiles[i];
    let depth = tile.water.x;
    let corner = tileCorner(tile);
    let place = vec2f(pixel) - corner;
    if (depth <= 0.0 || any(place < vec2f(0.0)) || any(place >= vec2f(actors.tilePixels))) { continue; }
    // First to where the ray passes closest to the middle of the body, then to its skin.
    // A deep tread can reach below the waist-relative origin.
    let kick = select(0.0, min(-tile.water.z, 0.6), tile.water.y < 0.0);
    let deepest = (depth + kick + 0.1) / -direction.y;
    var t = clamp(dot(tile.middle.xz - spot.xz, direction.xz) / dot(direction.xz, direction.xz), 0.0, deepest);
    var seen = vec4f(0.0);
    var body = vec3f(0.0);
    var height = 0.0;
    var at = vec2i(0);
    for (var round = 0; round < 3; round++) {
      at = vec2i(floor(screenPosition(spot + direction * t)));
      let q = at - vec2i(corner);
      if (any(q < vec2i(0)) || any(vec2f(q) >= vec2f(actors.tilePixels))) { seen = vec4f(0.0); break; }
      seen = textureLoad(actorColour, q, i32(i), 0);
      if (seen.a == 0.0) { break; }
      height = textureLoad(actorHeight, q, i32(i), 0).x;
      body = worldPosition(vec2f(at) + 0.5 + view.jitter, toDepth(height));
      t = clamp((spot.y - body.y) / -direction.y, 0.0, deepest);
    }
    let under = spot.y - body.y;
    if (seen.a == 0.0 || under < 0.0) { continue; }
    let clear = exp(-world.waterAbsorption * under * (1.0 - 1.0 / direction.y));
    let sunk = seen.rgb / seen.a * clear + world.waterTint * arriving * (1.0 - clear);
    colour = mix(colour, sunk, seen.a * (1.0 - inFront(at, height)));
  }
  return colour;
}

// White water: what the wake churned up, torn into flecks.
fn withFoam(pixel: vec2i, spot: vec3f, water: vec3f) -> vec3f {
  let foam = wakeAt(spot.xz).a;
  if (foam < 0.01) { return water; }
  let drift = view.time * 0.05;
  let broad = textureSampleLevel(waves, linearRepeat, spot.xz / 1.7 + drift, 2, 0.0).y;
  let fine = textureSampleLevel(waves, linearRepeat, spot.zx / 0.61 - drift, 2, 0.0).y;
  let cover = smoothstep(0.0, 0.3, foam * 1.1 - 1.0 + broad * 0.55 + fine * 0.5);
  return mix(water, textureLoad(irradiance, pixel, 0).rgb * 0.6, cover * 0.75);
}

const SWASH = 0.035; // metres above the level that small waves run up the shore

// Waves that lap at the shore: a film of water that comes and goes, with a thin white edge.
fn withSwash(pixel: vec2i, land: vec3f) -> vec3f {
  let depth = textureLoad(depthBuffer, pixel, 0);
  let p = worldPosition(vec2f(pixel) + 0.5 + view.jitter, depth);
  let above = p.y - waterLevel(p.xz);
  if (above < 0.0 || above > 1.5 * SWASH) { return land; }
  // Every stretch of shore has a rhythm of its own.
  let place = textureSampleLevel(waves, linearRepeat, p.xz / 19.0, 2, 1.0).xy;
  let beat = view.time * (0.75 + 0.3 * place.x) + 14.0 * place.y;
  let reach = SWASH * (0.5 + 0.35 * sin(beat) + 0.15 * sin(beat * 2.3 + 1.0)) * (0.6 + 0.8 * windAt(p.xz));
  let film = smoothstep(0.0, 0.006, reach - above);
  let damp = smoothstep(0.0, 0.012, SWASH * 0.95 - above);
  let edge = smoothstep(0.0045, 0.0, abs(above - reach)) * smoothstep(0.25, 0.8, cos(beat) * 0.5 + 0.7);
  let shine = film * 0.12 * sky(reflect(-view.toEye, vec3f(0.0, 1.0, 0.0)));
  return mix(land * (1.0 - 0.3 * damp) * (1.0 - 0.2 * film) + shine, textureLoad(irradiance, pixel, 0).rgb * 0.5, edge * 0.5);
}

fn drawWater(pixel: vec2i) -> vec3f {
  let water = textureLoad(waterBuffer, pixel, 0);
  let basin = water.w > 0.5;
  let spot = waterPoint(pixel, basin);
  let wind = world.ripple * windAt(spot.xz) * select(1.0, 0.8, basin);
  let ripples = ripplesAt(spot.xz, water.y, wind);
  // Keep the physical Fresnel response on shallow tiled basins. Boosting
  // reflections for open water can obscure the lining in the shade.
  let reflectivity = select(world.reflectivity, min(1.0, world.reflectivity), basin);
  let reflected = min(fresnel(dot(waterNormal(ripples.slope), view.toEye)) * reflectivity, 1.0);

  let flashes = GLITTER * (GLOW + (1.0 - GLOW) * sparks(spot.xz));
  var sparkle = flashes * view.sunColour * glint(spot, ripples, view.sunDirection, 2.0 * view.sunRadius)
    * textureLoad(carried, pixel, 0).x;
  let toLantern = view.lantern.xyz - spot;
  let distance = length(toLantern);
  let hidden = select(0.0, textureLoad(mirrorBuffer, pixel, 0).a, water.x < distance);
  sparkle += flashes * view.lanternColour / (distance * distance) * (1.0 - hidden)
    * glint(spot, ripples, toLantern / distance, view.lantern.w / distance);

  let below = withSunkActors(pixel, spot, ripples, bedLight(pixel, spot, ripples, wind, basin));
  let whole = below * (1.0 - reflected) + mirrorLight(pixel, spot, ripples) * reflected + min(sparkle, vec3f(BRIGHTEST_GLINT));
  return withFoam(pixel, spot, whole);
}
