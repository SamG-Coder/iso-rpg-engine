// One step of the water and the ground around the hero. Expects world.wgsl and terrain.wgsl.
//
//   red     how far the water stands above its level, in metres
//   green   how fast it rises
//   blue    how wet the ground is, from 0 to 1
//   alpha   foam
//
// Every cell lives at its place modulo the grid, so moving on costs nothing. Cells that came in anew
// start out calm and dry.

struct Mark {
  place: vec2f, before: vec2f,
  radius: f32, push: f32, splash: f32, wet: f32,
}

struct Step {
  corner: vec2i, cornerBefore: vec2i, // in cells
  seconds: f32, marks: f32,
  pad: vec2f,
  list: array<Mark, WAKE_MARKS>,
}

@group(0) @binding(0) var<uniform> tick: Step;
@group(0) @binding(1) var<uniform> world: World; // only needed by code that is not used here
@group(0) @binding(2) var heights: texture_2d<f32>;
@group(0) @binding(3) var linearRepeat: sampler;
@group(0) @binding(4) var old: texture_2d<f32>;
@group(0) @binding(5) var next: texture_storage_2d<rgba16float, write>;

const GRAVITY = 9.81;
const DEEP = 0.14; // metres. Deeper water carries these small waves no faster
const CALM = 0.75; // share of a wave that fades per second
const FOAM_FADES = 0.9; // the same for foam
const DRIES = 0.028; // of the wetness of the ground, per second
const HIGHEST = 0.16; // metres

fn cellAt(cell: vec2i) -> vec4f {
  if (any(cell < tick.cornerBefore) || any(cell >= tick.cornerBefore + WAKE_CELLS)) { return vec4f(0.0); }
  return textureLoad(old, cell & vec2i(WAKE_CELLS - 1), 0);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let cell = tick.corner + ((vec2i(id.xy) - tick.corner) & vec2i(WAKE_CELLS - 1));
  let p = (vec2f(cell) + 0.5) * WAKE_CELL;
  let depth = waterLevel(p) - groundHeight(p);
  var now = cellAt(cell);
  let dt = tick.seconds;

  if (depth > 0.0) {
    let around = cellAt(cell + vec2i(1, 0)).r + cellAt(cell - vec2i(1, 0)).r
      + cellAt(cell + vec2i(0, 1)).r + cellAt(cell - vec2i(0, 1)).r;
    let bend = (around - 4.0 * now.r) / (WAKE_CELL * WAKE_CELL);
    now.g += GRAVITY * min(depth, DEEP) * bend * dt;
    // Water falls asleep along the shore and the border of the grid.
    let inside = min(cell - tick.corner, tick.corner + WAKE_CELLS - 1 - cell);
    let border = smoothstep(0.0, 40.0, f32(min(inside.x, inside.y)));
    now.g *= exp(-dt * (CALM + 5.0 * (1.0 - border) + 3.0 * smoothstep(0.05, 0.0, depth)));
    now.r += now.g * dt;
    now.b = 0.0;
  } else {
    // A wave that runs up the bank wets it.
    let reach = max(max(cellAt(cell + vec2i(1, 0)).r, cellAt(cell - vec2i(1, 0)).r),
      max(cellAt(cell + vec2i(0, 1)).r, cellAt(cell - vec2i(0, 1)).r));
    now = vec4f(0.0, 0.0, max(now.b * exp(-dt * DRIES) - dt * 0.002, select(0.0, 0.9, reach > -depth + 0.004)), 0.0);
  }

  for (var i = 0; i < i32(tick.marks); i++) {
    let mark = tick.list[i];
    let away = (p - mark.place) / mark.radius;
    let shape = exp(-dot(away, away));
    if (depth > 0.0) {
      let was = (p - mark.before) / mark.radius;
      now.r += mark.push * (shape - exp(-dot(was, was)));
      now.g += mark.splash * shape;
      now.a += abs(mark.splash) * shape * 0.5;
    } else {
      now.b = max(now.b, mark.wet * smoothstep(1.35, 0.75, length(away)));
    }
  }
  // Churned water turns white.
  now.a = clamp(now.a * exp(-dt * FOAM_FADES) + dt * 3.0 * smoothstep(0.35, 1.1, abs(now.g)), 0.0, 1.0);
  now.r = clamp(now.r, -HIGHEST, HIGHEST);
  textureStore(next, id.xy, now);
}
