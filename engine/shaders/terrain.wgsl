// Reads the height and the ground layers. Expects world.wgsl and the terrain textures, which repeat
// with the window.

fn groundHeight(p: vec2f) -> f32 {
  return textureSampleLevel(heights, linearRepeat, p / WINDOW, 0.0).x;
}

fn groundNormal(p: vec2f) -> vec3f {
  let e = 0.5;
  let dx = groundHeight(p + vec2f(e, 0.0)) - groundHeight(p - vec2f(e, 0.0));
  let dz = groundHeight(p + vec2f(0.0, e)) - groundHeight(p - vec2f(0.0, e));
  return normalize(vec3f(-dx, 2.0 * e, -dz));
}

// The share of every ground layer. They add up to about one.
fn groundBlend(p: vec2f) -> array<f32, GROUND_LAYERS> {
  let a = textureSampleLevel(soil, linearRepeat, p / WINDOW, 0, 0.0);
  let b = textureSampleLevel(soil, linearRepeat, p / WINDOW, 1, 0.0);
  return array(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w);
}
