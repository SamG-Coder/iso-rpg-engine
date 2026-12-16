// Shows the finished image. The path tracer works on whole pixels of the world, but the camera glides
// between them, so the image is moved by the part of a pixel that is left. Expects view.wgsl.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;

override EDGE: f32 = 2.0; // spare pixels around the image

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// A Catmull-Rom curve through four by four pixels, read with five filtered taps. It keeps edges sharp
// where plain filtering would blur them, and leaves an image alone that does not move at all.
@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let place = position.xy + EDGE + view.shift * vec2f(1.0, -1.0);
  let middle = floor(place - 0.5) + 0.5;
  let f = place - middle;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let both = w1 + w2;
  let size = vec2f(textureDimensions(image));
  let low = (middle - 1.0) / size;
  let mid = (middle + w2 / both) / size;
  let high = (middle + 2.0) / size;
  let sum = vec4f(textureSampleLevel(image, linearClamp, mid, 0.0).rgb, 1.0) * both.x * both.y
    + vec4f(textureSampleLevel(image, linearClamp, vec2f(low.x, mid.y), 0.0).rgb, 1.0) * w0.x * both.y
    + vec4f(textureSampleLevel(image, linearClamp, vec2f(high.x, mid.y), 0.0).rgb, 1.0) * w3.x * both.y
    + vec4f(textureSampleLevel(image, linearClamp, vec2f(mid.x, low.y), 0.0).rgb, 1.0) * both.x * w0.y
    + vec4f(textureSampleLevel(image, linearClamp, vec2f(mid.x, high.y), 0.0).rgb, 1.0) * both.x * w3.y;
  return vec4f(sum.rgb / sum.a, 1.0);
}
