// Traces sun rays for exactly the pixels the bridge listed. Every thread has work to do.

struct SunQueue { groups: vec3u, count: u32, pixels: array<u32> }

@group(1) @binding(3) var<storage, read> queue: SunQueue;
@group(1) @binding(4) var sunlightOut: texture_storage_2d<rg32float, write>; // visibility, frames between rays

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= queue.count) { return; }
  let entry = queue.pixels[id.x];
  let pixel = vec2i(vec2u(entry, entry >> 14u) & vec2u(0x3fffu));
  let hash = pixelHash(pixel);
  seed = scramble(hash ^ scramble(u32(view.frame) + 0x5bd1e995u));
  let surface = loadSurface(pixel);
  let direction = sunTarget(hash);
  var visible = 0.0;
  if (surface.position.y < waterLevel(surface.position.xz)) {
    visible = visibility(leaveWater(surface.position, direction), direction, FAR);
  } else {
    visible = reaches(surface, pixel, direction, FAR);
  }
  textureStore(sunlightOut, pixel, vec4f(visible, f32(entry >> 28u), 0.0, 0.0));
}
