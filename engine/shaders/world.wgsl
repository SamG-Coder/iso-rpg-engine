// World data shared by all passes that know the land. Expects view.wgsl.

// The world is far larger than what is in memory. A square window of it follows the camera, and
// everything stored per place wraps around: a spot always lives at its position modulo the window,
// so moving the window only touches the strip that comes into it.
struct World {
  corner: vec2f, // of the window, in metres
  top: f32, steepest: f32, // highest point of any tree, and the slope of the land
  waterAbsorption: vec3f, waterLevel: f32, // absorption is per metre
  waterTint: vec3f, reflectivity: f32,
  ripple: f32, // steepness of the waves
}

// Keep in step with chunk.js
const CHUNK = 32.0; // metres
const WINDOW = 256.0; // metres
const WINDOW_CHUNKS = 8u;
const CELL = 4.0; // metres
const WINDOW_CELLS = 64; // a power of two, so that wrapping is a single mask

fn cellIndex(cell: vec2i) -> i32 {
  let wrapped = cell & vec2i(WINDOW_CELLS - 1);
  return wrapped.y * WINDOW_CELLS + wrapped.x;
}

// Metres from a spot to the edge of the window.
fn windowEdge(p: vec2f) -> f32 {
  let inside = min(p - world.corner, world.corner + WINDOW - p);
  return min(inside.x, inside.y);
}

struct Instance {
  position: vec3f, scale: f32,
  heading: f32, species: f32, tint: f32, pad: f32,
}

struct Species {
  rect: vec4f, // card bounds in metres: right, up
  depthRadius: f32, texelsPerMetre: f32, levels: f32, followsGround: f32,
}

const REFRACTION = 1.333;
const GROUND_LAYERS = 8u;
const GROUND_METRES = 4.0; // one repeat of the ground textures
const GROUND_TEXELS = 256.0; // per metre

// Where the view ray of a pixel meets the water.
fn waterPoint(pixel: vec2f) -> vec3f {
  let p = worldPosition(pixel + view.jitter, 0.5);
  return p + view.toEye * ((world.waterLevel - p.y) / view.toEye.y);
}
