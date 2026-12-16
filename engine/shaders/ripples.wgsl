// Moving water, drawn over the finished image. Expects present.wgsl.
//
// Nothing is traced here. Each ripple tilts the water a little, and the tilt says where in the
// finished mirror image and bed to look. That keeps moving water as free of noise as the rest.

const WAVES = 16;
const WIND = vec2f(0.8, 0.6);
const MIRROR_TAPS = 12;
const MOSTLY_WATER = 0.3; // share of samples from which a pixel may be looked up
const USUAL_DISTANCE = 6.0; // metres to whatever is mirrored, where the sky hides the answer
const EYE_DISTANCE = 70.0; // metres, for glints only
const BRIGHTEST_GLINT = 8.0;
const FOCUSING = 0.25; // sideways shift of light per metre of depth and unit of slope: 1 - 1/1.333

struct Ripples {
  slope: vec2f,
  bend: vec3f, // second derivatives: xx, zz and xz
  hidden: f32, // variance of the slopes too fine for a pixel
}

// A spread of waves that each travel at the speed real water gives their length.
fn ripplesAt(p: vec2f, depth: f32) -> Ripples {
  let drift = p - WIND * view.time * 0.4;
  let gust = 0.5 + 0.5 * sin(drift.x * 0.23 + 1.7 * sin(drift.y * 0.13)) * sin(drift.y * 0.19 + 1.3 * sin(drift.x * 0.11));
  let strength = world.ripple * mix(0.3, 1.0, gust) * smoothstep(0.0, 0.25, depth) * sqrt(2.0 / f32(WAVES));
  // Bent wave fronts keep the waves from lining up into a lattice.
  let q = p + 0.35 * sin(p.yx * vec2f(0.9, 1.1) + 1.3 * sin(p * 0.5));
  var slope = vec2f(0.0);
  var bend = vec3f(0.0);
  var hidden = 0.0;
  for (var i = 0; i < WAVES; i++) {
    let wavelength = 0.1 * pow(24.0, (f32(i) + 0.5) / f32(WAVES));
    let k = 2.0 * PI / wavelength;
    let turn = (fract(f32(i) * 0.6180339887) - 0.5) * 2.8; // radians away from the wind
    let d = vec2f(cos(turn) * WIND.x - sin(turn) * WIND.y, sin(turn) * WIND.x + cos(turn) * WIND.y);
    let phase = k * dot(d, q) - sqrt(9.81 * k + 7.3e-5 * k * k * k) * view.time + f32(i) * 2.4;
    let seen = smoothstep(3.0, 9.0, wavelength * view.pixelsPerMetre);
    slope += d * cos(phase) * seen;
    bend -= vec3f(d * d, d.x * d.y) * sin(phase) * k * seen;
    hidden += 0.5 * (1.0 - seen * seen);
  }
  return Ripples(slope * strength, bend * strength, hidden * strength * strength);
}

// Ripples act as lenses. The brightness of the bed is how much they squeeze the light together.
fn caustic(bed: vec2f, depth: f32) -> f32 {
  let across = view.sunDirection.xz / REFRACTION;
  let above = bed + across / sqrt(1.0 - dot(across, across)) * depth;
  let reach = min(depth, 1.5) * FOCUSING;
  let ripples = ripplesAt(above - ripplesAt(above, depth).slope * reach, depth);
  let squeeze = 1.0 + ripples.bend * reach * vec3f(1.0, 1.0, 0.0);
  let cross = ripples.bend.z * reach;
  return min(1.0 / max(abs(squeeze.x * squeeze.y - cross * cross), 0.1), 6.0);
}

fn waterNormal(slope: vec2f) -> vec3f { return normalize(vec3f(-slope.x, 1.0, -slope.y)); }

fn fresnel(cosine: f32) -> f32 { return 0.02 + 0.98 * pow(1.0 - cosine, 5.0); }

// The slopes within one pixel: those too fine to see, and the bend of those it does see.
fn slopeVariance(ripples: Ripples) -> f32 {
  let range = ripples.bend * 0.5 / view.pixelsPerMetre;
  return ripples.hidden + dot(range, range);
}

// Light of a small bright source, mirrored by the slopes within the pixel that happen to face it.
// Parallel view rays would make the whole lake flash at once, so glints see an eye at a distance.
fn glint(spot: vec3f, ripples: Ripples, toLight: vec3f, size: f32) -> f32 {
  let toEye = normalize(view.focus + view.toEye * EYE_DISTANCE - spot);
  let h = normalize(toLight + toEye);
  let miss = -h.xz / h.y - ripples.slope;
  let variance = slopeVariance(ripples) + 0.5 * size * size;
  let upright = h.y * h.y;
  let facing = exp(-dot(miss, miss) / variance) / (PI * variance * upright * upright);
  return facing * fresnel(dot(toEye, h)) / (4.0 * toEye.y);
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
  var sum = vec3f(0.0);
  for (var i = 0; i < MIRROR_TAPS; i++) {
    let angle = f32(i) * 2.3999632;
    let radius = spread * sqrt((f32(i) + 0.5) / f32(MIRROR_TAPS)) * 1.4;
    let tap = tiltedMirror(ripples.slope + vec2f(cos(angle), sin(angle)) * radius);
    let mirror = textureLoad(mirrorBuffer, mirrorPixel(pixel, spot, tap, distance), 0);
    sum += mirror.rgb + (1.0 - mirror.a) * sky(tap);
  }
  return sum / f32(MIRROR_TAPS);
}

// Light from the bed, bent at the surface and filtered by the water on its way.
fn bedLight(pixel: vec2i, spot: vec3f, ripples: Ripples) -> vec3f {
  let direction = refract(-view.toEye, waterNormal(ripples.slope), 1.0 / REFRACTION);
  var depth = textureLoad(waterBuffer, pixel, 0).y;
  var at = pixel;
  for (var i = 0; i < 2; i++) {
    at = waterPixel(pixel, spot + direction * (depth / -direction.y));
    depth = textureLoad(waterBuffer, at, 0).y;
  }
  let bed = textureLoad(bedBuffer, at, 0);
  let share = bed.rgb / max(textureLoad(lightBuffer, at, 0).rgb, vec3f(1e-5));
  let arriving = textureLoad(irradiance, at, 0).rgb;

  // Only direct sunlight gathers into bright lines.
  let direct = textureLoad(carried, at, 0).x * luminance(view.sunColour) * max(view.sunDirection.y, 0.0) / PI;
  let sunShare = min(direct / max(luminance(arriving), 1e-4), 1.0);
  let lines = mix(1.0, caustic(spot.xz + direction.xz * (depth / -direction.y), depth), sunShare);

  let clear = exp(-world.waterAbsorption * depth * (1.0 - 1.0 / direction.y));
  let shown = finishedColour(at) * min(share, vec3f(1.0)) / max(bed.a, 0.01);
  return shown * lines * clear + world.waterTint * arriving * (1.0 - clear);
}

// Where the view ray of a pixel meets the water. The bed below says which water that is. Streams
// slope a little, so the first guess is made once more from where it landed.
fn waterPoint(pixel: vec2i) -> vec3f {
  let depth = toDepth(textureLoad(normalBuffer, pixel, 0).a);
  let bed = worldPosition(vec2f(pixel) + 0.5 + view.jitter, depth);
  var spot = bed;
  for (var i = 0; i < 2; i++) {
    let level = waterLevel(spot.xz);
    if (level > bed.y - 1.0) { spot = bed + view.toEye * ((level - bed.y) / view.toEye.y); }
  }
  return spot;
}

fn drawWater(pixel: vec2i) -> vec3f {
  let spot = waterPoint(pixel);
  let water = textureLoad(waterBuffer, pixel, 0);
  let ripples = ripplesAt(spot.xz, water.y);
  let reflected = min(fresnel(dot(waterNormal(ripples.slope), view.toEye)) * world.reflectivity, 1.0);

  var sparkle = view.sunColour * glint(spot, ripples, view.sunDirection, 2.0 * view.sunRadius)
    * textureLoad(carried, pixel, 0).x;
  let toLantern = view.lantern.xyz - spot;
  let distance = length(toLantern);
  let hidden = select(0.0, textureLoad(mirrorBuffer, pixel, 0).a, water.x < distance);
  sparkle += view.lanternColour / (distance * distance) * (1.0 - hidden)
    * glint(spot, ripples, toLantern / distance, view.lantern.w / distance);

  return bedLight(pixel, spot, ripples) * (1.0 - reflected) + mirrorLight(pixel, spot, ripples) * reflected
    + min(sparkle, vec3f(BRIGHTEST_GLINT));
}
