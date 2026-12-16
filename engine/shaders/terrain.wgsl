// Reads the height of the ground and of the water above it. Expects world.wgsl and a texture named
// `heights`, which repeats with the window.

fn groundHeight(p: vec2f) -> f32 {
  return textureSampleLevel(heights, linearRepeat, p / WINDOW, 0.0).x;
}

// Every lake and stream has a height of its own. Far from water the level lies deep below ground.
fn waterLevel(p: vec2f) -> f32 {
  return textureSampleLevel(heights, linearRepeat, p / WINDOW, 0.0).y;
}

fn groundNormal(p: vec2f) -> vec3f {
  let e = 0.5;
  let dx = groundHeight(p + vec2f(e, 0.0)) - groundHeight(p - vec2f(e, 0.0));
  let dz = groundHeight(p + vec2f(0.0, e)) - groundHeight(p - vec2f(0.0, e));
  return normalize(vec3f(-dx, 2.0 * e, -dz));
}
