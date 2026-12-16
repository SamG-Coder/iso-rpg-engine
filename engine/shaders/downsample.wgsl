// Halves a card. Colour is averaged by coverage. Surface data cannot be averaged across
// depth edges, so the front-most of the best covered texels wins.

@group(0) @binding(0) var colourIn: texture_2d<f32>;
@group(0) @binding(1) var surfaceIn: texture_2d<f32>;
@group(0) @binding(2) var colourOut: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var surfaceOut: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(colourOut))) { return; }
  var colour = vec4f(0.0);
  var best = vec4f(0.0);
  var bestScore = -1.0;
  for (var i = 0u; i < 4u; i++) {
    let texel = min(id.xy * 2u + vec2u(i & 1u, i >> 1u), textureDimensions(colourIn) - 1u);
    let c = textureLoad(colourIn, texel, 0);
    let s = textureLoad(surfaceIn, texel, 0);
    colour += vec4f(c.rgb * c.rgb * c.a, c.a);
    let score = c.a * 4.0 + s.b;
    if (c.a > 0.0 && score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  textureStore(colourOut, id.xy, vec4f(sqrt(colour.rgb / max(colour.a, 1e-4)), colour.a * 0.25));
  textureStore(surfaceOut, id.xy, best);
}
