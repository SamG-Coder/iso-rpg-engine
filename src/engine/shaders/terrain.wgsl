// Reads the height and the ground layers. Expects world.wgsl and the terrain texture.

fn terrainAt(p: vec2f) -> vec4f {
  return textureSampleLevel(terrain, linearClamp, p / (2.0 * world.halfSize) + 0.5, 0.0);
}

fn groundHeight(p: vec2f) -> f32 { return terrainAt(p).x; }

fn groundNormal(p: vec2f) -> vec3f {
  let e = 0.5;
  let dx = groundHeight(p + vec2f(e, 0.0)) - groundHeight(p - vec2f(e, 0.0));
  let dz = groundHeight(p + vec2f(0.0, e)) - groundHeight(p - vec2f(0.0, e));
  return normalize(vec3f(-dx, 2.0 * e, -dz));
}

// The last layer covers whatever the first three leave bare.
fn groundBlend(p: vec2f) -> vec4f {
  let layers = terrainAt(p).yzw;
  return vec4f(layers, max(0.0, 1.0 - dot(layers, vec3f(1.0))));
}
