// Puts texture detail back, then grades the image for the display.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var lightBuffer: texture_2d<f32>;
@group(0) @binding(2) var albedoMean: texture_2d<f32>;
@group(0) @binding(3) var irradiance: texture_2d<f32>;
@group(0) @binding(4) var normalBuffer: texture_2d<f32>;
@group(0) @binding(6) var<uniform> world: World;
@group(0) @binding(7) var carried: texture_2d<f32>; // sun visibility, then bounce light
@group(0) @binding(8) var bedBuffer: texture_2d<f32>; // these three come from water.wgsl
@group(0) @binding(9) var mirrorBuffer: texture_2d<f32>;
@group(0) @binding(10) var waterBuffer: texture_2d<f32>;
@group(0) @binding(16) var heights: texture_2d<f32>;
@group(0) @binding(17) var linearRepeat: sampler;
@group(0) @binding(18) var softWorld: texture_2d<f32>; // the world at half size, see softFs
@group(0) @binding(19) var waves: texture_2d_array<f32>; // see waves.wgsl
@group(0) @binding(20) var wakeMap: texture_2d<f32>; // see wake.wgsl

override GUARD: f32 = 0.0; // pixels traced beyond each screen edge

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// AgX by Troy Sobotka, polynomial fit by Benjamin Wrensch. Keeps sunlit leaves from turning neon.
fn agx(colour: vec3f) -> vec3f {
  let inset = mat3x3f(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104,
  );
  let outset = mat3x3f(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116,
  );
  let x = clamp((log2(max(inset * colour, vec3f(1e-10))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  let x2 = x * x;
  let x4 = x2 * x2;
  var y = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  // A little contrast and saturation.
  y = pow(max(y, vec3f(0.0)), vec3f(1.2));
  y = mix(vec3f(luminance(y)), y, 1.08);
  return clamp(outset * y, vec3f(0.0), vec3f(1.0));
}

// Light leaving the surface under a pixel, smoothed while it is still young.
fn litColour(pixel: vec2i, albedo: vec3f) -> vec3f {
  let light = textureLoad(lightBuffer, pixel, 0);
  if (light.a >= 96.0) { return light.rgb; }
  let filtered = textureLoad(irradiance, pixel, 0).rgb * max(albedo, vec3f(0.01));
  return mix(filtered, light.rgb, smoothstep(24.0, 96.0, light.a));
}

fn finishedColour(pixel: vec2i) -> vec3f {
  return litColour(pixel, textureLoad(albedoMean, pixel, 0).rgb);
}

// Pin bark, ground and structures on both sides of a foliage edge.
fn leafSample(pixel: vec2i, original: vec3f) -> vec3f {
  let albedo = textureLoad(albedoMean, pixel, 0);
  return mix(original, litColour(pixel, albedo.rgb), smoothstep(0.3, 0.8, albedo.a));
}

// Distant crowns keep their accumulated light. Sample it at the displaced
// leaf position before adding characters, water and fire. The focus plane
// keeps a gust coherent across gaps between leaves at different depths.
fn inWind(pixel: vec2i) -> vec3f {
  let albedo = textureLoad(albedoMean, pixel, 0);
  let original = litColour(pixel, albedo.rgb);
  if (albedo.a <= 0.5) { return original; }
  let point = worldPosition(vec2f(pixel) + 0.5 + view.jitter, 0.5);
  let wind = breeze(point);
  let shift = vec2f(-dot(wind, view.right), dot(wind, view.up)) * min(view.pixelsPerMetre, 110.0);
  let offset = shift * smoothstep(0.5, 0.95, albedo.a);
  let base = clamp(pixel + vec2i(floor(offset)), vec2i(0), vec2i(view.size) - 2);
  let f = fract(offset);
  let top = mix(leafSample(base, original), leafSample(base + vec2i(1, 0), original), f.x);
  let bottom = mix(leafSample(base + vec2i(0, 1), original), leafSample(base + 1, original), f.x);
  return mix(top, bottom, f.y);
}

// The finished world without the characters, but with their shadows.
fn worldAt(pixel: vec2i) -> vec3f {
  var colour = inWind(pixel);
  if (view.fireCount > 0.0 || view.torch.w > 0.0) {
    let point = worldPosition(vec2f(pixel) + 0.5 + view.jitter, textureLoad(depthBuffer, pixel, 0));
    let normal = textureLoad(normalBuffer, pixel, 0).xyz;
    colour += textureLoad(albedoMean, pixel, 0).rgb * fireLight(point, normal);
  }
  colour = shadeWorld(pixel, colour);
  if (view.water == WATER_NONE) { return colour; }
  let bed = textureLoad(bedBuffer, pixel, 0);
  if (bed.a < 1.0) { colour = withSwash(pixel, colour); }
  if (bed.a <= 0.0) { return colour; }
  // Along the shore a pixel is part land, part water.
  let share = bed.rgb / max(textureLoad(lightBuffer, pixel, 0).rgb, vec3f(1e-5));
  return colour * max(1.0 - share, vec3f(0.0)) + drawWater(pixel) * bed.a;
}

// Draws the world at half size, as the source of the blur. Two pixels on a diagonal stand for four.
@fragment
fn softFs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy) * 2;
  return vec4f((worldAt(pixel) + worldAt(pixel + 1)) * 0.5, 1.0);
}

// An even disc around a pixel, like a lens that is focused on the characters.
fn blurredWorld(pixel: vec2i) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0; i < 24; i++) {
    let angle = f32(i) * 2.3999632;
    let offset = vec2f(cos(angle), sin(angle)) * sqrt((f32(i) + 0.5) / 24.0) * view.softness;
    sum += textureSampleLevel(softWorld, linearRepeat, (vec2f(pixel) + 0.5 + offset) / view.size, 0.0).rgb;
  }
  return sum / 24.0;
}

@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy + GUARD);
  var colour = vec3f(0.0);
  if (view.softness < 1.0) { colour = worldAt(pixel); }
  // The first pixel of blur fades in, because half size alone is already a little soft.
  if (view.softness > 0.0) { colour = mix(colour, blurredWorld(pixel), min(view.softness, 1.0)); }
  colour = withActors(pixel, withMarker(pixel, colour));
  switch (u32(view.debugView)) {
    case 1u: { return vec4f(sqrt(textureLoad(albedoMean, pixel, 0).rgb), 1.0); }
    case 2u: { return vec4f(textureLoad(normalBuffer, pixel, 0).xyz * 0.5 + 0.5, 1.0); }
    case 3u: { return vec4f(agx(textureLoad(irradiance, pixel, 0).rgb * 0.3 * view.exposure), 1.0); }
    case 4u: { return vec4f(vec3f(textureLoad(carried, pixel, 0).x), 1.0); } // the share of the sun that gets through
    case 5u: {
      let mirror = textureLoad(mirrorBuffer, pixel, 0) * f32(view.water != WATER_NONE);
      let open = sky(reflect(-view.toEye, vec3f(0.0, 1.0, 0.0))) * (1.0 - mirror.a);
      return vec4f(agx(mix(colour * 0.15, mirror.rgb + open, sign(textureLoad(bedBuffer, pixel, 0).a)) * view.exposure), 1.0);
    }
    default: { return vec4f(agx(colour * view.exposure), 1.0); }
  }
}
