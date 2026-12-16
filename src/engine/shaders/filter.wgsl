// One pass of an edge-aware blur over irradiance. It fades out as real samples arrive.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var irradianceIn: texture_2d<f32>;
@group(0) @binding(2) var normalBuffer: texture_2d<f32>;
@group(0) @binding(3) var depthBuffer: texture_depth_2d;
@group(0) @binding(4) var irradianceOut: texture_storage_2d<rgba16float, write>;

override SPACING: i32 = 1;
const ENOUGH_SAMPLES = 96.0;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let pixel = vec2i(id.xy);
  if (!onScreen(pixel)) { return; }
  let centre = textureLoad(irradianceIn, pixel, 0);
  if (centre.a >= ENOUGH_SAMPLES) {
    textureStore(irradianceOut, pixel, centre);
    return;
  }
  let normal = textureLoad(normalBuffer, pixel, 0).xyz * 2.0 - 1.0;
  let height = fromDepth(textureLoad(depthBuffer, pixel, 0));
  let brightness = luminance(centre.rgb);
  let tolerance = 4.0 / sqrt(centre.a + 1.0) * (brightness + 0.3);
  let slope = 0.15 + 2.0 * f32(SPACING) / view.pixelsPerMetre;

  var kernel = array(0.375, 0.25, 0.0625);
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let q = pixel + vec2i(x, y) * SPACING;
      if (!onScreen(q)) { continue; }
      let other = textureLoad(irradianceIn, q, 0);
      let otherNormal = textureLoad(normalBuffer, q, 0).xyz * 2.0 - 1.0;
      let otherHeight = fromDepth(textureLoad(depthBuffer, q, 0));
      let facing = max(0.0, dot(normal, otherNormal));
      let facing2 = facing * facing;
      let facing4 = facing2 * facing2;
      let apart = abs(height - otherHeight) / slope + abs(brightness - luminance(other.rgb)) / tolerance;
      // Trust settled neighbours more than fresh ones.
      let trust = min(other.a, 16.0);
      let weight = kernel[abs(x)] * kernel[abs(y)] * (facing4 * facing4 + 0.02) * exp(-apart) * trust;
      sum += other.rgb * weight;
      total += weight;
    }
  }
  textureStore(irradianceOut, pixel, vec4f(sum / max(total, 1e-6), centre.a));
}
