// The bridge between rasterising and ray tracing. As surfaces pass through, it sorts them by
// how they meet the sun and lists the pixels that need a sun ray this frame:
//
//   AWAY    turned from the sun. Never listed.
//   SETTLED well inside light or shade. Listed every few frames, otherwise the carried answer holds.
//   EDGE    on the terminator or a shadow outline. Always listed.
//
// Finished pixels rest, whatever they are.

struct SunQueue { groups: atomic<u32>, groupsY: u32, groupsZ: u32, count: atomic<u32>, pixels: array<u32> }

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var albedoBuffer: texture_2d<f32>;
@group(0) @binding(2) var normalBuffer: texture_2d<f32>;
@group(0) @binding(3) var carried: texture_2d<f32>; // sun visibility, then bounce light
@group(0) @binding(4) var previousLight: texture_2d<f32>; // sample count in alpha
@group(0) @binding(5) var sunlightOut: texture_storage_2d<rg32float, write>;
@group(0) @binding(6) var<storage, read_write> queue: SunQueue;

const AWAY = -2.0;
const CARRY = -1.0;
const SETTLED_INTERVAL = 4u; // frames between rays where the answer is settled
const MIN_SAMPLES = 8.0; // before the carried visibility can be trusted
const DISAGREEMENT = 0.08; // between neighbours, as a share of full sunlight
const SUN_GROUP = 256u; // threads per group in sun.wgsl

// Bark and ground turned away are dark. Leaves turned away still glow, so they count as facing.
fn facesSun(pixel: vec2i) -> bool {
  let normal = textureLoad(normalBuffer, pixel, 0).xyz;
  let leaf = textureLoad(albedoBuffer, pixel, 0).a > 0.5;
  return leaf || dot(normal, view.sunDirection) > 0.0;
}

fn onEdge(pixel: vec2i, source: vec2i, samples: f32) -> bool {
  if (samples < MIN_SAMPLES) { return true; }
  let facing = facesSun(pixel);
  let visible = textureLoad(carried, source, 0).x;
  for (var i = 0; i < 9; i++) {
    let offset = vec2i(i % 3, i / 3) - 1;
    if (onScreen(pixel + offset) && facesSun(pixel + offset) != facing) { return true; }
    if (onScreen(source + offset) && abs(textureLoad(carried, source + offset, 0).x - visible) > DISAGREEMENT) { return true; }
  }
  return false;
}

var<workgroup> found: atomic<u32>;
var<workgroup> firstSlot: u32;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) thread: u32) {
  let pixel = vec2i(id.xy);
  var interval = 0u; // zero when no ray is needed
  if (onScreen(pixel)) {
    if (facesSun(pixel)) {
      let source = previousPixel(pixel);
      let previous = select(0.0, textureLoad(previousLight, source, 0).a, onScreen(source));
      let samples = min(previous, historyLimitAt(pixel));
      if (samples < FINISHED) {
        let due = (scramble(id.x + scramble(id.y)) + u32(view.frame)) % SETTLED_INTERVAL == 0u;
        interval = select(select(0u, SETTLED_INTERVAL, due), 1u, onEdge(pixel, source, samples));
      }
      textureStore(sunlightOut, pixel, vec4f(CARRY, 1.0, 0.0, 0.0));
    } else {
      textureStore(sunlightOut, pixel, vec4f(AWAY, 1.0, 0.0, 0.0));
    }
  }

  // Each tile claims its slots in one go. Its pixels stay together, so their rays do too.
  var slot = 0u;
  if (interval > 0u) { slot = atomicAdd(&found, 1u); }
  workgroupBarrier();
  if (thread == 0u) {
    let count = atomicLoad(&found);
    firstSlot = atomicAdd(&queue.count, count);
    atomicMax(&queue.groups, (firstSlot + count + SUN_GROUP - 1u) / SUN_GROUP);
  }
  let first = workgroupUniformLoad(&firstSlot);
  if (interval > 0u) { queue.pixels[first + slot] = id.x | (id.y << 14u) | (interval << 28u); }
}
