// Ray queries against the world. Expects view.wgsl and world.wgsl.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<uniform> world: World;
@group(0) @binding(2) var heights: texture_2d<f32>;
@group(0) @binding(3) var linearRepeat: sampler;
@group(0) @binding(4) var soil: texture_2d_array<f32>;
@group(0) @binding(5) var groundAlbedo: texture_2d_array<f32>;
@group(0) @binding(6) var voxels: texture_3d<u32>; // of filled blocks, see below
@group(0) @binding(7) var<storage, read> cells: array<vec4f>; // first part, count, roof, ground top
@group(0) @binding(8) var<storage, read> brickParts: array<BrickPart>;
@group(0) @binding(10) var<storage, read> directories: array<u32>; // what each block of a brick holds

// Rays carry only what finds the surface again. `matterAt` works out the rest for the last hit.
struct Hit {
  distance: f32, // negative on a miss
  texel: u32, // colour and opacity of the voxel
  source: u32, // brick part, then two bits per axis for the faces crossed last
}

struct Matter {
  albedo: vec3f,
  normal: vec3f, // zero for foliage, which scatters in all directions
}

const MISS = Hit(-1.0, 0u, 0u);
const GROUND = 0xffffffffu; // as a source
const MOVING_TREE = 0x02000000u; // brick index outside the grid
const FAR = 400.0;
const SOLID = 217u; // opacity of 255 above which a voxel counts as a surface
override STOP_ABOVE = false; // pays off in small shaders only, the light pass gets slower
const SELF_SKIP = 2.0; // voxels ignored around the ray origin. Screen-space rays cover that gap.

// A brick is a box of blocks, and a block is 8 x 8 x 8 voxels. Only blocks that hold something are
// stored. The directory tells where, or how far a ray may go from an empty one. A stored
// voxel is a colour and an opacity, or tells how many voxels a ray may jump if it is empty.
// Keep in step with voxelize.js. BLOCK and DIRECTORY_STEP come from sizes.js.
const FILLED = 0x80000000u;

// Where a stored block lies in the texture, which is 32 blocks wide and high.
fn blockPlace(entry: u32) -> vec3i {
  return vec3i((vec3u(entry & ~FILLED) >> vec3u(0u, 5u, 10u)) & vec3u(31u, 31u, 0xffffu)) * BLOCK;
}

fn unpackBlocks(bits: u32) -> vec3i { return vec3i((vec3u(bits) >> vec3u(0u, 5u, 10u)) & vec3u(31u)) * BLOCK; }

// How far a ray may jump, from three bits for each way it can head. Either 1, 2, 3, 4, 6, 8, 12 or 16
// voxels from an empty voxel, or 8, 10, 12, 14, 16, 24, 32 or 38 from the near corner of an empty block.
fn reachOf(bits: u32, shift: u32, isBlock: bool) -> i32 {
  let code = ((bits >> shift) & 7u) * 4u;
  return select(i32((0xFB753210u >> code) & 15u) + 1, i32((0xFC843210u >> code) & 15u) * 2 + BLOCK, isBlock);
}

// Walks one brick between two distances. Empty voxels know how much open space lies ahead.
fn traceBrick(index: u32, part: BrickPart, origin: vec3f, direction: vec3f, near: f32, far: f32) -> Hit {
  let c = part.cosine;
  let s = part.sine;
  let offset = origin - part.corner;
  let start = vec3f(c * offset.x - s * offset.z, offset.y / part.voxelMetres, s * offset.x + c * offset.z);
  let turned = vec3f(c * direction.x - s * direction.z, direction.y / part.voxelMetres, s * direction.x + c * direction.z);
  // Never exactly along an axis. Mirror rays often are, because plants and camera share headings.
  let ray = select(turned, vec3f(1e-4), abs(turned) < vec3f(1e-4));
  let inverse = 1.0 / ray;

  let low = unpackBlocks(part.low);
  let high = unpackBlocks(part.high);
  let t0 = (vec3f(low) - start) * inverse;
  let t1 = (vec3f(high) - start) * inverse;
  let enter = min(t0, t1);
  let leave = max(t0, t1);
  var t = max(max(near, SELF_SKIP * part.voxelMetres), max(enter.x, max(enter.y, enter.z)));
  let end = min(far, min(leave.x, min(leave.y, leave.z)));
  if (t >= end) { return MISS; }

  let forward = sign(ray);
  let ahead = ray > vec3f(0.0);
  let shift = dot(vec3u(ahead), vec3u(3u, 6u, 12u)); // to the three bits for this way
  let towards = select(vec3i(-1), vec3i(1), ahead);
  let cornerNear = select(vec3i(1), vec3i(0), ahead); // corner of a box, seen from where the ray comes from
  let directory = (part.low >> 15u) * DIRECTORY_STEP;
  let size = vec2i((vec2u(part.high) >> vec2u(15u, 20u)) & vec2u(31u));
  // One random number decides how much opacity the ray survives. Multiplying up the
  // transmittance gives the same odds as rolling a die in every voxel.
  let luck = random();
  var transmittance = 1.0;
  var voxel = clamp(vec3i(floor(start + ray * t)), low, high - 1);
  var axis = vec3f(0.0); // the faces crossed last, pointing along the ray
  for (var i = 0; i < 200 && t < end; i++) {
    let block = voxel >> vec3u(3u);
    let entry = directories[directory + u32(block.x + size.x * (block.y + size.y * block.z))];
    var corner = (block + cornerNear) * BLOCK;
    var reach = 0;
    if (entry < FILLED) {
      reach = reachOf(entry, shift, true);
    } else {
      let texel = textureLoad(voxels, blockPlace(entry) + (voxel & vec3i(BLOCK - 1)), 0).x;
      let opacity = texel >> 24u;
      corner = voxel + cornerNear;
      reach = select(reachOf(texel, shift, false), 1, opacity > 0u);
      transmittance *= 1.0 - f32(opacity) / 255.0;
      if (transmittance < luck) {
        let faces = dot(vec3u(axis + 1.0), vec3u(1u, 4u, 16u));
        return Hit(t, texel, (index << 6u) | faces);
      }
    }
    let edge = vec3f(corner + towards * reach);
    let exits = (edge - start) * inverse;
    t = max(t, min(exits.x, min(exits.y, exits.z)));
    axis = select(vec3f(0.0), forward, exits <= vec3f(t));
    voxel = clamp(vec3i(floor(start + ray * t + axis * 1e-3)), low, high - 1);
  }
  return MISS;
}

// Refines a crossing between a point above the ground and one below it.
fn groundHit(origin: vec3f, direction: vec3f, above: f32, below: f32) -> f32 {
  var range = vec2f(above, below);
  for (var i = 0; i < 6; i++) {
    let middle = (range.x + range.y) * 0.5;
    let p = origin + direction * middle;
    range = select(vec2f(range.x, middle), vec2f(middle, range.y), p.y > groundHeight(p.xz));
  }
  return range.x;
}

fn groundMatter(p: vec2f) -> Matter {
  var blend = groundBlend(p);
  var albedo = vec3f(0.0);
  var total = 0.0;
  for (var layer = 0u; layer < GROUND_LAYERS; layer++) {
    if (blend[layer] < 0.01) { continue; }
    albedo += blend[layer] * textureSampleLevel(groundAlbedo, linearRepeat, p / GROUND_METRES, layer, 7.0).rgb;
    total += blend[layer];
  }
  // Water darkens the bed below it on the way in and out.
  let depth = max(0.0, waterLevel(p) - groundHeight(p));
  return Matter(albedo / max(total, 0.01) * exp(-2.4 * depth * world.waterAbsorption), groundNormal(p));
}

fn matterAt(hit: Hit, p: vec3f) -> Matter {
  if (hit.source == GROUND) { return groundMatter(p.xz); }
  let texel = unpack4xU8(hit.texel);
  let colour = vec3f(texel.rgb) / 255.0;
  if (texel.a <= SOLID) { return Matter(colour * colour, vec3f(0.0)); }
  let index = hit.source >> 6u;
  var part = view.treeBrick;
  if (index != MOVING_TREE) { part = brickParts[index]; }
  let n = 1.0 - vec3f((vec3u(hit.source) >> vec3u(0u, 2u, 4u)) & vec3u(3u)); // against the ray
  let turn = vec2f(part.cosine, part.sine) * part.voxelMetres;
  var normal = vec3f(turn.x * n.x + turn.y * n.z, n.y, turn.x * n.z - turn.y * n.x);
  if (index == MOVING_TREE) { normal = leanTree(normal, view.tiltDirection, view.tree.z + view.tree.y); }
  return Matter(colour * colour, normal);
}

// Steps through the flat grid. Everything inside a cell is tested before moving on, so the
// first cell with a hit ends the ray. With `anyHit` the first blocker found ends it.
fn traceRay(origin: vec3f, along: vec3f, limit: f32, anyHit: bool) -> Hit {
  // Transform the ray back into the standing tree's frame. Its crown can
  // now shadow cells well outside its original footprint.
  var treeHit = MISS;
  if (view.tree.x > 0.0) {
    let pivot = view.root.xyz + hinge(view.tree.z);
    let angle = -view.tree.z - view.tree.y;
    let start = view.root.xyz + hinge(0.0) + leanTree(origin - pivot, view.tiltDirection, angle);
    let ray = leanTree(along, view.tiltDirection, angle);
    var near = 0.0;
    var far = limit;
    if (view.tree.z > 0.0) {
      // Only the wood above the cut follows the rotating frame.
      let plane = (view.root.y + view.trunk.x - start.y) / select(ray.y, 1e-6, abs(ray.y) < 1e-6);
      if (ray.y < 0.0) { far = min(far, plane); }
      else { near = max(near, plane); }
    }
    treeHit = traceBrick(MOVING_TREE, view.treeBrick, start, ray, near, far);
    if (anyHit && treeHit.distance >= 0.0) { return treeHit; }
  }
  let direction = select(along, vec3f(1e-5), abs(along) < vec3f(1e-5));
  let p = origin.xz / CELL;
  let low = vec2i(world.corner / CELL);
  var cell = vec2i(floor(p));
  let forward = vec2i(sign(direction.xz));
  let delta = abs(CELL / direction.xz);
  var next = (vec2f(cell) + vec2f(direction.xz > vec2f(0.0)) - p) * CELL / direction.xz;
  // Distance at which a climbing ray clears the tallest tree.
  let end = select(limit, treeHit.distance, treeHit.distance >= 0.0);
  let clear = select(end, min(end, (world.top - origin.y) / direction.y), direction.y > 0.0);
  // A ray that climbs faster than the steepest slope leaves the ground for good.
  let mayDescend = direction.y < world.steepest * length(direction.xz);
  var t = 0.0;
  while (t < clear && all(cell >= low) && all(cell < low + WINDOW_CELLS)) {
    let leave = min(min(next.x, next.y), clear);
    let data = cells[cellIndex(cell)];
    let lowest = origin.y + direction.y * select(t, leave, direction.y < 0.0);
    if (lowest < data.z) {
      var hit = MISS;
      var nearest = leave;
      if (lowest < data.w && mayDescend) {
        // Four samples per cell are enough for rolling hills.
        var before = t;
        for (var i = 1; i <= 4; i++) {
          let after = mix(t, leave, f32(i) * 0.25);
          let q = origin + direction * after;
          if (q.y < groundHeight(q.xz)) {
            nearest = groundHit(origin, direction, before, after);
            hit = Hit(nearest, 0u, GROUND);
            break;
          }
          before = after;
        }
        if (anyHit && hit.distance >= 0.0) { return hit; }
      }
      for (var i = 0u; i < u32(data.y); i++) {
        let index = u32(data.x) + i;
        let part = brickParts[index];
        // The tallest come first. Once the ray passes over one, it passes over the rest.
        if (STOP_ABOVE && lowest > part.corner.y + f32(unpackBlocks(part.high).y) * part.voxelMetres) { break; }
        var near = t;
        var far = nearest;
        if (view.tree.x > 0.0 && all(abs(part.corner - view.treeBrick.corner) < vec3f(0.001))) {
          if (view.tree.z <= 0.0) { continue; }
          // Keep just the stump in the standing tree's grid cells.
          let plane = (view.root.y + view.trunk.x - origin.y) / direction.y;
          if (direction.y < 0.0) { near = max(near, plane); }
          else { far = min(far, plane); }
        }
        let found = traceBrick(index, part, origin, direction, near, far);
        if (found.distance >= 0.0) {
          if (anyHit) { return found; }
          hit = found;
          nearest = found.distance;
        }
      }
      if (hit.distance >= 0.0) { return hit; }
    }
    t = leave;
    let alongX = next.x < next.y;
    cell += select(vec2i(0, forward.y), vec2i(forward.x, 0), alongX);
    next += select(vec2f(0.0, delta.y), vec2f(delta.x, 0.0), alongX);
  }
  return treeHit;
}

fn visibility(origin: vec3f, direction: vec3f, limit: f32) -> f32 {
  return select(1.0, 0.0, traceRay(origin, direction, limit, true).distance >= 0.0);
}
