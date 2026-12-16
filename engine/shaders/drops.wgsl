// Draws drops in the air as short bright streaks. Expects view.wgsl.

struct Drop { place: vec3f, start: f32, speed: vec3f, size: f32 }

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> drops: array<Drop>;
@group(0) @binding(2) var depthBuffer: texture_depth_2d;

override MARGIN: f32; // pixels that the traced image is wider on each side than the one drawn to

const EXPOSED = 0.014; // seconds for which an eye sees a drop in one place

struct Streak {
  @builtin(position) clip: vec4f,
  @location(0) across: f32,
  @location(1) height: f32,
  @location(2) strength: f32,
}

fn placeOf(drop: Drop, t: f32) -> vec3f { return drop.place + drop.speed * t - vec3f(0.0, 4.905 * t * t, 0.0); }

@vertex
fn vs(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> Streak {
  let drop = drops[index];
  let age = view.time - drop.start;
  if (drop.size == 0.0 || age < 0.0 || age > 2.0) { return Streak(vec4f(0.0, 0.0, 2.0, 1.0), 0.0, 0.0, 0.0); }
  let head = placeOf(drop, age);
  let a = screenPosition(head);
  let b = screenPosition(placeOf(drop, max(0.0, age - EXPOSED)));
  let along = (a - b) / max(length(a - b), 1e-3);
  let wide = max(drop.size * view.pixelsPerMetre, 1.3);
  let side = vec2f(-along.y, along.x) * (f32(corner & 1u) - 0.5) * wide;
  let end = select(b - along * wide * 0.5, a + along * wide * 0.5, corner >= 2u);
  let image = view.size - 2.0 * MARGIN;
  let place = (end + side - MARGIN) / image * 2.0 - 1.0;
  // Thinner than a pixel means fainter, not smaller.
  let strength = min(1.0, drop.size * view.pixelsPerMetre / 1.3);
  return Streak(vec4f(place.x, -place.y, 0.5, 1.0), f32(corner & 1u) * 2.0 - 1.0, dot(head - view.focus, view.toEye), strength);
}

@fragment
fn fs(in: Streak) -> @location(0) vec4f {
  let pixel = vec2i(in.clip.xy + MARGIN);
  if (fromDepth(textureLoad(depthBuffer, pixel, 0)) > in.height + 0.02) { discard; }
  let round = 1.0 - in.across * in.across;
  return vec4f(0.86, 0.93, 0.97, 0.75 * round * in.strength);
}
