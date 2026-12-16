// Puts texture detail back, then grades the image for the display. Expects tonemap.wgsl.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var lightBuffer: texture_2d<f32>;
@group(0) @binding(2) var albedoMean: texture_2d<f32>;
@group(0) @binding(3) var irradiance: texture_2d<f32>;
@group(0) @binding(4) var normalBuffer: texture_2d<f32>;
@group(0) @binding(5) var sunlight: texture_2d<f32>;
@group(0) @binding(6) var<uniform> world: World;
@group(0) @binding(7) var carried: texture_2d<f32>; // sun visibility, then bounce light
@group(0) @binding(8) var bedBuffer: texture_2d<f32>; // these three come from water.wgsl
@group(0) @binding(9) var mirrorBuffer: texture_2d<f32>;
@group(0) @binding(10) var waterBuffer: texture_2d<f32>;
@group(0) @binding(16) var heights: texture_2d<f32>;
@group(0) @binding(17) var linearRepeat: sampler;

override GUARD: f32 = 0.0; // pixels traced beyond each screen edge

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// Light leaving the surface under a pixel, smoothed while it is still young.
fn finishedColour(pixel: vec2i) -> vec3f {
  let light = textureLoad(lightBuffer, pixel, 0);
  let albedo = max(textureLoad(albedoMean, pixel, 0).rgb, vec3f(0.01));
  return mix(textureLoad(irradiance, pixel, 0).rgb * albedo, light.rgb, smoothstep(24.0, 96.0, light.a));
}

@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(position.xy + GUARD);
  var colour = shadeWorld(pixel, finishedColour(pixel));
  let bed = textureLoad(bedBuffer, pixel, 0);
  if (view.water != WATER_NONE && bed.a > 0.0) {
    // Along the shore a pixel is part land, part water.
    let share = bed.rgb / max(textureLoad(lightBuffer, pixel, 0).rgb, vec3f(1e-5));
    colour = colour * max(1.0 - share, vec3f(0.0)) + drawWater(pixel) * bed.a;
  }
  colour = withActors(pixel, colour);
  switch (u32(view.debugView)) {
    case 1u: { return vec4f(sqrt(textureLoad(albedoMean, pixel, 0).rgb), 1.0); }
    case 2u: { return vec4f(textureLoad(normalBuffer, pixel, 0).xyz * 0.5 + 0.5, 1.0); }
    case 3u: { return vec4f(agx(textureLoad(irradiance, pixel, 0).rgb * 0.3 * view.exposure), 1.0); }
    case 4u: {
      // Traced this frame is red, carried is green, turned away is blue.
      let state = textureLoad(sunlight, pixel, 0).x;
      let kind = vec3<bool>(state >= 0.0, state == -1.0, state == -2.0);
      return vec4f(select(vec3f(0.08), vec3f(0.9, 0.7, 0.6), kind) * (0.3 + 0.7 * agx(colour * view.exposure).g), 1.0);
    }
    case 5u: {
      let mirror = textureLoad(mirrorBuffer, pixel, 0) * f32(view.water != WATER_NONE);
      let open = sky(reflect(-view.toEye, vec3f(0.0, 1.0, 0.0))) * (1.0 - mirror.a);
      return vec4f(agx(mix(colour * 0.15, mirror.rgb + open, sign(bed.a)) * view.exposure), 1.0);
    }
    default: { return vec4f(agx(colour * view.exposure), 1.0); }
  }
}
