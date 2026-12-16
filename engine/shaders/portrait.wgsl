// Shows the tile of a single character on a canvas of its own, with nothing behind it.
// Expects view.wgsl and tonemap.wgsl.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var figure: texture_2d_array<f32>; // covered share in alpha

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// `view.size` is the tile in use, `view.origin` the place of the canvas in it.
@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let place = vec2i(position.xy + view.origin);
  if (any(place < vec2i(0)) || any(vec2f(place) >= view.size)) { return vec4f(0.0); }
  let seen = textureLoad(figure, place, 0, 0);
  if (seen.a == 0.0) { return vec4f(0.0); }
  return vec4f(agx(seen.rgb / seen.a * view.exposure) * seen.a, seen.a);
}
