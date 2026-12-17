// Where the tiles of the characters lie, for every pass that looks at them. Expects view.wgsl.

const TILE_METRES = 3.0; // keep in step with actors.js
const SUPERSAMPLE = 2;

// The alpha channel of the RGB10A2 normal tile carries the surface type.
const SKIN = 1u;
const CLOTH = 2u;
const LEATHER = 3u;

struct ActorTile {
  middle: vec3f, layer: f32,
  cloak: vec4f, // upper and lower bend (sideways, back)
  hem: vec2f, // sway and flare
  hair: vec2f, // lateral swing and trailing ends
  mantle: vec4f, // left and right sleeve displacement in chest space (out, forward)
  wet: array<vec4f, 2>, // wetness of eight bands, from the soles up, see wading.js
  // Depth, pose (-1 afloat, 0 standing, 1 entering rest, 2 grounded),
  // then the ground slope in x and z or the bed offset and zero when afloat.
  water: vec4f,
  bankSlope: vec2f,
}

fn groundContact(tile: ActorTile) -> f32 {
  return max(0.0, tile.water.y - 1.0);
}

fn centreHeight(tile: ActorTile) -> f32 {
  return mix(1.12, 0.45, groundContact(tile)) + 0.4 * min(0.0, tile.water.y);
}

struct ActorList {
  count: u32,
  tilePixels: f32, // screen pixels across a tile
  pad: vec2f,
  tiles: array<ActorTile>,
}

// Tiles lie on whole pixels, so that nothing is resampled when they are laid over the image.
fn tileCorner(tile: ActorTile) -> vec2f {
  return round(screenPosition(tile.middle) - actors.tilePixels * 0.5);
}

fn heightToEye(p: vec3f) -> f32 { return dot(p - view.focus, view.toEye); }

// Place in the tile that the sun sees: -1 to 1 across, and the distance toward the sun in metres.
fn sunPlace(tile: ActorTile, p: vec3f) -> vec3f {
  return transpose(basisAround(view.sunDirection)) * (p - tile.middle) * vec3f(vec2f(2.0 / TILE_METRES), 1.0);
}

const SUN_RANGE = 4.0; // metres covered by the depth of a sun tile

// Whether the sun gets past what a texel of a sun tile holds. An empty texel stops nothing.
fn sunPasses(depth: f32, height: f32) -> f32 {
  return select(0.0, 1.0, depth >= 1.0 || (0.5 - depth) * SUN_RANGE < height + 0.025);
}
