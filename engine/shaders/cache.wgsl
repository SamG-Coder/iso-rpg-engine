// Refreshes one slice of the radiance cache per frame. Its rays end in the cache itself,
// so light gains a bounce with every refresh.

@group(0) @binding(9) var<storage, read_write> cache: array<CacheCell>;

const SLICES = 8u; // frames needed to refresh everything
const RAYS = 4u;
const BELOW_GROUND = 2; // layers under the middle of a column, for slopes
const SETTLED = 256.0; // refreshes after which a cell rests, until the light changes
const LEARNING = 24.0; // the most that counts near the edge of the window, where the neighbours are missing
const EDGE = 48.0; // metres

// Counts up from `start` through the cells that share a slot and finds the one that is covered.
fn unwrap(slot: vec2i, start: vec2i, size: i32) -> vec2i { return start + ((slot - start) % size + size) % size; }

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let frame = u32(view.frame);
  // Interleave the slices, so neighbouring cells refresh at different times.
  let slot = vec3i(vec3u(id.x, id.y * SLICES + (id.x + id.z * 3u + frame) % SLICES, id.z));
  let column = unwrap(slot.xz, vec2i(view.cacheCorner), CACHE_SIDE);
  let middle = (vec2f(column) + 0.5) * CACHE_CELL;
  let most = select(SETTLED, LEARNING, windowEdge(middle) < EDGE);

  // The layers follow the ground up and down, so mountains need no taller cache than plains.
  let floorLayer = i32(floor(groundHeight(middle) / CACHE_CELL)) - BELOW_GROUND;
  let cell = vec3i(column.x, unwrap(vec2i(slot.y), vec2i(floorLayer), CACHE_LAYERS).x, column.y);
  let index = cacheIndex(cell);
  let old = cacheCell(cell);
  let refreshes = min(old.age, view.cacheRefreshes);
  if (refreshes >= SETTLED) { return; }
  seed = scramble(u32(index) ^ scramble(frame));

  let corner = vec3f(cell) * CACHE_CELL;
  let top = corner.y + CACHE_CELL;
  var p = corner + vec3f(random(), random(), random()) * CACHE_CELL;
  let ground = groundHeight(p.xz) + 0.1;
  if (ground > top) { return; }
  if (p.y < ground) { p.y = mix(ground, top, random()); }
  let roof = cells[cellIndex(vec2i(floor(p.xz / CELL)))].z;
  if (corner.y > roof + CACHE_CELL) { return; } // open air, where no ray can end

  var fresh = CacheCell();
  fresh.sun = visibility(p, sunSample(random2()), FAR);
  for (var i = 0u; i < RAYS; i++) {
    let direction = sphereDirection(vec2f((f32(i) + random()) / f32(RAYS), random()));
    gather(&fresh, incoming(p, direction, FAR) / f32(RAYS), direction);
  }
  let odds = lanternOdds(p);
  if (random() < odds) {
    let lamp = sampleLantern(p);
    gather(&fresh, lamp.irradiance * visibility(p, lamp.direction, lamp.distance) / (4.0 * PI * odds), lamp.direction);
  }

  // A plain average would hold on to light from before a change. Weighing fresh samples three times
  // as much lets old light fade with the cube of time.
  let t = select(min(0.5, 3.0 / (refreshes + 3.0)), 1.0, old.place == 0u);
  cache[index] = CacheCell(
    mix(old.mean, fresh.mean, t), mix(old.sun, fresh.sun, t),
    mix(old.red, fresh.red, t), placeOf(cell),
    mix(old.green, fresh.green, t), min(old.age + 1.0, most),
    mix(old.blue, fresh.blue, t), 0.0,
  );
}

fn gather(cell: ptr<function, CacheCell>, light: vec3f, direction: vec3f) {
  (*cell).mean += light;
  (*cell).red += light.r * direction;
  (*cell).green += light.g * direction;
  (*cell).blue += light.b * direction;
}
