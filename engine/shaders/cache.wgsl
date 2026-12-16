// Refreshes one slice of the radiance cache per frame. Its rays end in the cache itself,
// so light gains a bounce with every refresh.

@group(0) @binding(9) var<storage, read_write> cache: array<CacheCell>;

const SLICES = 8u; // frames needed to refresh everything
const RAYS = 4u;

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let frame = u32(view.frame);
  // Interleave the slices, so neighbouring cells refresh at different times.
  let cell = vec3i(vec3u(id.x, id.y * SLICES + (id.x + id.z * 3u + frame) % SLICES, id.z));
  if (any(cell >= vec3i(cacheSide(), CACHE_LAYERS, cacheSide()))) { return; }
  let index = cacheIndex(cell);
  seed = scramble(u32(index) ^ scramble(frame));

  let corner = vec3f(-world.halfSize, CACHE_BASE, -world.halfSize) + vec3f(cell) * CACHE_CELL;
  let top = corner.y + CACHE_CELL;
  var p = corner + vec3f(random(), random(), random()) * CACHE_CELL;
  let ground = groundHeight(p.xz) + 0.1;
  if (ground > top) { return; }
  if (p.y < ground) { p.y = mix(ground, top, random()); }
  let grid = vec2i((p.xz + world.halfSize) / world.cellSize);
  let roof = cells[grid.y * i32(world.cellsPerSide) + grid.x].z;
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

  let old = cache[index];
  let t = select(1.0, view.cacheBlend, old.valid > 0.5);
  cache[index] = CacheCell(
    mix(old.mean, fresh.mean, t), mix(old.sun, fresh.sun, t),
    mix(old.red, fresh.red, t), 1.0,
    mix(old.green, fresh.green, t), 0.0,
    mix(old.blue, fresh.blue, t), 0.0,
  );
}

fn gather(cell: ptr<function, CacheCell>, light: vec3f, direction: vec3f) {
  (*cell).mean += light;
  (*cell).red += light.r * direction;
  (*cell).green += light.g * direction;
  (*cell).blue += light.b * direction;
}
