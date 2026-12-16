// The visible surface under a pixel, and rays that start from it. Expects rays.wgsl.

@group(1) @binding(0) var albedoBuffer: texture_2d<f32>;
@group(1) @binding(1) var normalBuffer: texture_2d<f32>;
@group(1) @binding(2) var depthBuffer: texture_depth_2d;

const NEAR_REACH = 0.8; // metres covered by screen-space rays
const NEAR_STEPS = 12;
const NEAR_THICKNESS = 0.2;

struct Surface {
  position: vec3f,
  height: f32, // toward the eye, relative to the focus plane
  normal: vec3f,
  albedo: vec3f,
  leaf: bool,
}

fn loadSurface(pixel: vec2i) -> Surface {
  let albedo = textureLoad(albedoBuffer, pixel, 0);
  let normal = textureLoad(normalBuffer, pixel, 0).xyz * 2.0 - 1.0;
  let depth = textureLoad(depthBuffer, pixel, 0);
  let position = worldPosition(vec2f(pixel) + 0.5, depth) + view.toEye * 0.02;
  return Surface(position, fromDepth(depth), normalize(normal), albedo.rgb * albedo.rgb, albedo.a > 0.5);
}

// Follows a ray through the depth buffer to catch grass blades and single leaves.
// Orthographic depth is linear, so each step is a plain addition.
fn nearHit(pixel: vec2i, height: f32, direction: vec3f, reach: f32) -> vec2i {
  let across = vec2f(dot(direction, view.right), -dot(direction, view.up)) * view.pixelsPerMetre;
  let climb = dot(direction, view.toEye);
  let bias = 1.5 / view.pixelsPerMetre;
  let offset = random();
  for (var i = 0; i < NEAR_STEPS; i++) {
    let t = reach * pow((f32(i) + offset) / f32(NEAR_STEPS), 1.5);
    let q = vec2i(floor(vec2f(pixel) + 0.5 + across * t));
    if (all(q == pixel)) { continue; }
    if (!onScreen(q)) { break; }
    let gap = fromDepth(textureLoad(depthBuffer, q, 0)) - (height + climb * t);
    if (gap > bias && gap < bias + NEAR_THICKNESS) { return q; }
  }
  return vec2i(-1);
}

// Light bends as it enters water. A ray from the bed therefore starts where its light came in,
// a little below the surface so that floating leaves still block it.
fn leaveWater(p: vec3f, direction: vec3f) -> vec3f {
  let depth = world.waterLevel - p.y;
  let across = direction.xz / REFRACTION;
  let shift = across / sqrt(1.0 - dot(across, across)) * depth;
  return vec3f(p.x + shift.x, world.waterLevel, p.z + shift.y) - direction * min(depth, 0.12);
}

fn reaches(s: Surface, pixel: vec2i, direction: vec3f, distance: f32) -> f32 {
  if (nearHit(pixel, s.height, direction, min(distance, NEAR_REACH)).x >= 0) { return 0.0; }
  return visibility(s.position, direction, distance);
}

// Seeding by world pixel keeps the noise pattern fixed to the ground while panning.
fn pixelHash(pixel: vec2i) -> u32 {
  let worldPixel = vec2i(view.origin) + (pixel - vec2i(view.size) / 2) * vec2i(1, -1);
  return scramble(bitcast<u32>(worldPixel.x) + scramble(bitcast<u32>(worldPixel.y)));
}

// An R2 sequence per pixel converges faster than plain random numbers.
fn sequence(hash: u32, dimension: u32, index: u32) -> vec2f {
  let base = vec2f(f32(scramble(hash + dimension) >> 8u), f32(scramble(hash + dimension + 77u) >> 8u)) / 16777216.0;
  return fract(base + f32(index % 4096u) * vec2f(0.7548776662, 0.569840291));
}

// The point on the sun a pixel looks at this frame. The sun and light passes must agree on it.
fn sunTarget(hash: u32) -> vec3f { return sunSample(sequence(hash, 2u, u32(view.frame))); }
