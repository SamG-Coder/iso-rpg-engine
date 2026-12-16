// Adds up the waves of both tiles, and shrinks the tiles for far zoom. See waves.js, and sizes.js for
// the sizes.
//
//   red, green   slope of the water
//   blue         height, in metres for a steepness of one
//   alpha        square of the slope. Its mean in a smaller copy tells how rough the water is
//                between the pixels, which no longer shows in the mean slope.
//
// The third layer holds clouds: how much of the sky they cover, then how thick they are.

struct Wave { fits: vec2f, steepness: f32, speed: f32 }

const TURN = 6.28318531;

@group(0) @binding(0) var<uniform> time: vec4f;
@group(0) @binding(1) var<storage, read> waves: array<Wave>;
@group(0) @binding(2) var tileOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(3) var larger: texture_2d_array<f32>;

@compute @workgroup_size(8, 8)
fn addWaves(@builtin(global_invocation_id) id: vec3u) {
  let place = vec2f(id.xy) / f32(WAVE_TEXELS);
  let metres = WAVE_TILES[id.z];
  var slope = vec2f(0.0);
  var height = 0.0;
  for (var i = 0u; i < WAVES; i++) {
    let wave = waves[id.z * WAVES + i];
    let phase = TURN * (dot(wave.fits, place) + fract(f32(i) * 0.7548776662)) - wave.speed * time.x;
    let k = TURN * wave.fits / metres;
    let size = max(length(k), 1e-3);
    slope += k / size * (wave.steepness * cos(phase));
    height += wave.steepness / size * sin(phase);
  }
  textureStore(tileOut, id.xy, id.z, vec4f(slope, height, dot(slope, slope)));
}

@compute @workgroup_size(8, 8)
fn shrink(@builtin(global_invocation_id) id: vec3u) {
  let corner = id.xy * 2u;
  var sum = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) { sum += textureLoad(larger, corner + vec2u(i & 1u, i >> 1u), id.z, 0); }
  textureStore(tileOut, id.xy, id.z, sum * 0.25);
}

fn lot(cell: vec2u) -> f32 {
  var bits = cell.x * 747796405u + cell.y * 2891336453u + 277803737u;
  bits = ((bits >> ((bits >> 28u) + 4u)) ^ bits) * 277803737u;
  return f32((bits >> 22u) ^ bits) / 4294967295.0;
}

// Noise that repeats after so many cells.
fn noise(place: vec2f, cells: u32) -> f32 {
  let p = place * f32(cells);
  let cell = vec2u(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let at = array(cell % cells, (cell + vec2u(1, 0)) % cells, (cell + vec2u(0, 1)) % cells, (cell + 1u) % cells);
  let salt = vec2u(cells * 31u, cells * 17u);
  return mix(mix(lot(at[0] + salt), lot(at[1] + salt), w.x), mix(lot(at[2] + salt), lot(at[3] + salt), w.x), w.y);
}

@compute @workgroup_size(8, 8)
fn drawClouds(@builtin(global_invocation_id) id: vec3u) {
  let place = (vec2f(id.xy) + 0.5) / f32(WAVE_TEXELS);
  // Broad shapes, torn by finer ones.
  let bend = vec2f(noise(place, 5u), noise(place + 0.37, 5u)) * 0.11;
  var sum = 0.0;
  var weight = 0.5;
  var cells = 4u;
  for (var i = 0; i < 5; i++) {
    sum += noise(fract(place + bend), cells) * weight;
    weight *= 0.52;
    cells *= 2u;
  }
  textureStore(tileOut, id.xy, 2, vec4f(smoothstep(0.54, 0.68, sum), smoothstep(0.35, 0.7, sum), 0.0, 0.0));
}
