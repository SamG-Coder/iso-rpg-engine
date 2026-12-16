// Reads the ground layers. Expects world.wgsl and the soil texture, which repeats with the window.

// The share of every ground layer. They add up to about one.
fn groundBlend(p: vec2f) -> array<f32, GROUND_LAYERS> {
  let a = textureSampleLevel(soil, linearRepeat, p / WINDOW, 0, 0.0);
  let b = textureSampleLevel(soil, linearRepeat, p / WINDOW, 1, 0.0);
  return array(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w);
}
