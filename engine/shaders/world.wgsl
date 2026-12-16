// World data shared by all passes that know the land. Expects view.wgsl.

struct World {
  halfSize: f32, cellSize: f32, cellsPerSide: f32, top: f32,
  waterAbsorption: vec3f, waterLevel: f32, // absorption is per metre
  waterTint: vec3f, reflectivity: f32,
  ripple: f32, // steepness of the waves
  steepest: f32, // slope of the land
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
const GROUND_LAYERS = 4u;
const GROUND_METRES = 4.0; // one repeat of the ground textures
const GROUND_TEXELS = 256.0; // per metre

// Where the view ray of a pixel meets the water.
fn waterPoint(pixel: vec2f) -> vec3f {
  let p = worldPosition(pixel + view.jitter, 0.5);
  return p + view.toEye * ((world.waterLevel - p.y) / view.toEye.y);
}
