// Draws skinned characters into their tiles. Expects view.wgsl and actors.wgsl.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> actors: ActorList;
@group(0) @binding(2) var<storage, read> joints: array<mat4x4f>;

struct Look {
  tint: vec3f, hair: f32, pin: f32, inverseLength: f32, train: f32, material: f32,
  mount: mat4x4f, // rigid attachment to world, zero for skinned parts
}
@group(1) @binding(0) var<uniform> look: Look;

const MAX_JOINTS = 32u;

struct Vertex {
  @builtin(instance_index) actor: u32,
  @location(0) position: vec3f,
  @location(1) normal: vec4f,
  @location(2) colour: vec4f, // roughness in alpha
  @location(3) hair: vec2f, // across the card in hairs, then root to tip
  @location(4) joint: vec4u,
  @location(5) weight: vec4f,
}

struct Drawn {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
  @location(1) colour: vec4f,
  @location(2) hair: vec2f,
  @location(3) point: vec3f,
  @location(4) rest: vec3f,
  @location(5) wet: f32,
}

const BAND = 0.22; // metres, keep in step with wading.js

fn wetnessAt(actor: u32, height: f32) -> f32 {
  let band = clamp(height / BAND - 0.5, 0.0, 6.999);
  let low = u32(band);
  let high = low + 1u;
  let wet = actors.tiles[actor].wet;
  return mix(wet[low / 4u][low % 4u], wet[high / 4u][high % 4u], fract(band));
}

fn posed(v: Vertex) -> Drawn {
  if (look.mount[3].w > 0.0) {
    let p = (look.mount * vec4f(v.position, 1.0)).xyz;
    let n = (look.mount * vec4f(v.normal.xyz, 0.0)).xyz;
    return Drawn(vec4f(), n, v.colour, v.hair, p, v.position, 0.0);
  }
  let first = v.actor * MAX_JOINTS;
  let total = dot(v.weight, vec4f(1.0));
  var m = joints[first + v.joint.x] * (v.weight.x / total);
  for (var i = 1; i < 4; i++) { m += joints[first + v.joint[i]] * (v.weight[i] / total); }
  var point = v.position;
  var normal = v.normal.xyz;
  let tile = actors.tiles[v.actor];
  let contact = groundContact(tile);
  let swimming = max(0.0, -tile.water.y);
  if (contact > 0.0 && look.material == f32(SKIN) && point.z > 0.082 && abs(point.y - 1.672) < 0.02) {
    // Close the fitted lids as the head settles sideways. The upper lid
    // travels farther. Both rims move out over the globe as they meet.
    let across = (abs(point.x) - 0.031) / 0.015;
    let seam = 1.669 + 0.001 * across + 0.002 * across * across;
    let side = 1.0 - smoothstep(0.93, 1.25, abs(across));
    let lid = 1.0 - smoothstep(0.009, 0.018, abs(point.y - seam));
    let closed = side * lid * (1.0 - smoothstep(0.01, 0.32, m[1].y));
    point.y = mix(point.y, seam, closed);
    point.z += 0.0035 * closed;
  }
  if (look.train > 0.5 && point.y > 1.20 && abs(point.x) > 0.105) {
    // The neckline and brooch stay pinned. Each side lifts and folds
    // forward or back over its own sleeve, most strongly at the binding.
    let arms = actors.tiles[v.actor].mantle;
    let sleeve = select(arms.zw, arms.xy, point.x > 0.0);
    let side = sign(point.x);
    let panel = smoothstep(0.105, 0.235, abs(point.x)) * smoothstep(1.20, 1.28, point.y);
    let fall = clamp((1.51 - point.y) / 0.20, 0.0, 1.0);
    let fold = vec3f(side * (0.008 + 0.42 * sleeve.x), 0.017 + 0.27 * abs(sleeve.y), 0.42 * sleeve.y);
    point += panel * (vec3f(side * 0.020, 0.027, 0.0) + smoothstep(0.0, 1.0, fall) * fold);
    normal.y += dot(normal, fold) * panel * (6.0 * fall * (1.0 - fall) / 0.20);
  }
  var inverseLength = look.inverseLength;
  let skirt = look.pin > 0.0 && look.train == 0.0 && look.hair == 0.0;
  if (skirt && (swimming > 0.0 || inverseLength < 1.0 / 0.39) && abs(point.x) < 0.34) {
    // The extra length below the knee gathers up as the legs separate.
    // Reuse the train's stride clearance, which is tracked even without a cape.
    let length = 1.0 / inverseLength;
    let stride = select(0.0, min(1.0, max(tile.cloak.w * 3.9, contact)), length > 0.39);
    let lift = smoothstep(0.0, 0.55, swimming);
    let gather = max(stride * (length - 0.38), lift * (length - 0.26));
    // Make room at the hips, opening the front pleats for the knees only
    // during the tuck. The waist remains pinned under the belt.
    let hips = smoothstep(0.59, 0.79, point.y) * (1.0 - smoothstep(1.0, 1.08, point.y));
    let tuck = lift * (1.0 - smoothstep(0.67, 0.98, swimming));
    let front = smoothstep(0.014, 0.084, point.z);
    let flare = normalize(point.xz + vec2f(1e-6)) * (0.036 * lift * hips);
    point += vec3f(flare.x, 0.0, flare.y + 0.14 * tuck * front * hips);
    point.y += gather * clamp((0.94 - point.y) / (length - 0.05), 0.0, 1.0);
    inverseLength = 1.0 / (length - gather);
  }
  let t = clamp((look.pin - point.y) * inverseLength, 0.0, 1.0);
  if (t > 0.0) {
    // Quadratic bend from the pinned edge, before skinning. A long train
    // trails behind the body, a closed hem flares away from both thighs.
    var bend = vec2f(tile.hem.x, 0.0) + normalize(point.xz + vec2f(1e-6)) * tile.hem.y;
    var slope = bend * (2.0 * t);
    if (look.hair > 0.5) {
      // Guide the rear locks over the folded hood, leaving cheek wisps free.
      if (look.hair > 1.5) {
        let back = smoothstep(0.0, 0.08, -point.z);
        point.z -= back * smoothstep(0.0, 0.32, t) * 0.115;
      }
      bend = tile.hair * vec2f(1.0, -1.0);
      slope = bend * (2.0 * t);
    } else if (look.train > 0.5) {
      bend = mix(tile.cloak.xy, tile.cloak.zw, t);
      slope = bend * (2.0 * t) + (tile.cloak.zw - tile.cloak.xy) * (t * t);
      bend.y = -bend.y;
      slope.y = -slope.y;
    } else {
      // The advancing knee pushes out the front pleats.
      bend.y += tile.hem.y * smoothstep(0.0, 0.14, point.z);
      bend.y += contact * 0.065 * smoothstep(0.0, 0.1, point.z);
      slope = bend * (2.0 * t);
    }
    // Raise the lower edge as it swings out and tilt the shading normal.
    var rise = 0.5 * dot(bend, bend) * inverseLength + 0.16 * abs(bend.y) * look.train;
    if (look.train == 0.0 && look.hair == 0.0) {
      rise += tile.hem.y * smoothstep(0.0, 0.12, -point.z);
    }
    point += vec3f(bend.x, rise, bend.y) * (t * t);
    normal.y += dot(normal.xz, slope) * inverseLength;
  }
  var p = (m * vec4f(point, 1.0)).xyz;
  if (t > 0.0) {
    // Cancel part of the joint tilt along the hanging length. Gravity
    // stays vertical in world space when the head or torso leans.
    let down = m[1].xyz - vec3f(0.0, 1.0, 0.0);
    let free = select(0.24, 0.75, look.hair > 0.5);
    p += down * (free * (1.0 - swimming) * t * t / inverseLength);
  }
  // Keep the soles above the support plane through clip blends as well as
  // kneeling. The bank is a lower bound, not a tilt of the whole swimmer.
  let floorY = tile.middle.y - centreHeight(tile) + select(0.0, tile.water.z, swimming > 0.0);
  let slope = dot(p.xz - tile.middle.xz, tile.water.zw);
  let bed = floorY + dot(p.xz - tile.middle.xz, tile.bankSlope);
  p.y = max(p.y, bed + 0.004) + contact * slope;
  return Drawn(vec4f(), (m * vec4f(normal, 0.0)).xyz, v.colour, v.hair, p, v.position, wetnessAt(v.actor, v.position.y));
}

@vertex
fn seenByCamera(v: Vertex) -> Drawn {
  var out = posed(v);
  let tile = actors.tiles[v.actor];
  let place = (screenPosition(out.point) - tileCorner(tile)) / actors.tilePixels * 2.0 - 1.0;
  let height = heightToEye(out.point) - heightToEye(tile.middle);
  out.clip = vec4f(place * vec2f(1.0, -1.0), 0.5 - height / (2.0 * TILE_METRES), 1.0);
  return out;
}

@vertex
fn seenBySun(v: Vertex) -> Drawn {
  var out = posed(v);
  let place = sunPlace(actors.tiles[v.actor], out.point);
  out.clip = vec4f(place.xy, 0.5 - place.z / SUN_RANGE, 1.0);
  return out;
}

fn luck(n: f32) -> vec2f {
  let bits = scramble(u32(n));
  return vec2f(f32(bits & 0xffffu), f32(bits >> 16u)) / 65535.0;
}

// Cards carry 24 single hairs each. They thin out toward the sides and tips. Numbers below zero
// mark the closed coat right on the skin.
fn isHair(place: vec2f) -> bool {
  if (place.x < 0.0) { return true; }
  let side = fract(place.x / 64.0) * 64.0 / 24.0;
  let middle = 1.0 - abs(side * 2.0 - 1.0);
  let ends = luck(floor(place.x)).x * 0.5 + min(middle * 1.1 + 0.12, 0.6);
  return abs(fract(place.x) - 0.5) < 0.47 * (1.0 - pow(place.y / ends, 3.0));
}

struct Seen {
  @location(0) albedo: vec4f,
  @location(1) normal: vec4f,
}

// How visible a pattern is when its threads are this many samples wide. Finer ones would shimmer.
fn visible(width: vec2f) -> f32 {
  let coarse = 1.0 - smoothstep(vec2f(0.16), vec2f(0.62), width);
  return coarse.x * coarse.y;
}

// Threads that pass over and under each other, from -1 to 1.
fn weave(uv: vec2f, width: vec2f) -> f32 {
  let thread = 1.0 - 4.0 * abs(fract(uv) - 0.5);
  let over = select(1.0, -1.0, (i32(floor(uv.x)) + i32(floor(uv.y))) % 2 == 0);
  return over * (thread.x - thread.y) * 0.5 * visible(width);
}

// Uneven yarn, dye and wear: smooth noise from -1 to 1.
fn mottle(uv: vec2f, width: vec2f) -> f32 {
  let cell = floor(uv);
  let f = smoothstep(vec2f(0.0), vec2f(1.0), uv - cell);
  let row = vec2f(cell.y, cell.y + 1.0) * 4099.0 + cell.x + 1e6;
  let low = mix(luck(row.x).x, luck(row.x + 1.0).x, f.x);
  let high = mix(luck(row.y).x, luck(row.y + 1.0).x, f.x);
  return (mix(low, high, f.y) * 2.0 - 1.0) * visible(width);
}

@fragment
fn drawActor(in: Drawn) -> Seen {
  var colour = in.colour.rgb * look.tint;
  var normal = normalize(in.normal);
  var roughness = in.colour.a;
  // Metal fasteners keep their own polish. Use rest coordinates so fibres
  // and grain stay attached to the surface through skinning and cloth bends.
  let wood = look.material == 4.0;
  let material = select(u32(look.material), 0u, wood || roughness < 0.32);
  let uv = vec2f(in.rest.x + in.rest.z * 0.76, in.rest.y + in.rest.x * 0.19);
  let width = fwidth(uv);
  // Grain follows the long axis in prop space. Fade the fine fibres at game scale.
  let board = vec2f(in.rest.x + 0.7 * in.rest.z, in.rest.y);
  let grainWidth = fwidth(board);
  // A constant U follows a strand. Recover its direction even as the
  // head turns and the loose ends bend, without uploading vertex tangents.
  let along = dpdx(in.point) * dpdy(in.hair.x) - dpdy(in.point) * dpdx(in.hair.x);
  let strandWidth = fwidth(in.hair.x);
  if (dot(normal, view.toEye) < 0.0) { normal = -normal; } // cloth and hair have two sides
  if (look.hair > 0.5) {
    if (!isHair(in.hair)) { discard; }
    let own = luck(floor(abs(in.hair.x))).y;
    let group = luck(floor(abs(in.hair.x) / 4.0) + 9000.0).x;
    colour *= 1.0 + (own - 0.5) * (1.0 - smoothstep(0.5, 2.0, strandWidth));
    colour *= 1.0 + (group - 0.5) * (1.0 - smoothstep(2.0, 9.0, strandWidth));
    // Material zero shares alpha between ordinary roughness (0..127)
    // and the angle of a hair tangent in the normal plane (128..255).
    let plane = basisAround(normal);
    let angle = atan2(dot(along, plane[1]), dot(along, plane[0]) + 1e-10);
    roughness = (128.0 + 127.0 * fract(angle / PI)) / 255.0;
  } else if (material == 0u) {
    if (wood) {
      let warp = mottle(board * vec2f(19, 6), grainWidth * vec2f(19, 6));
      let rings = sin(430.0 * board.x + 3.5 * warp) * visible(grainWidth * vec2f(65, 6));
      let fibre = mottle(board * vec2f(275, 13), grainWidth * vec2f(275, 13));
      colour *= 1.0 + 0.18 * warp + 0.14 * rings + 0.16 * fibre;
      roughness = 0.58 + 0.08 * warp;
    }
    roughness *= 127.0 / 255.0;
  } else if (material == CLOTH) {
    // Wool yarn of about two millimetres, spun and dyed by hand.
    let yarn = weave(uv * 520.0, width * 520.0);
    let slub = mottle(uv * vec2f(40.0, 300.0), width * vec2f(40.0, 300.0));
    let dye = mottle(uv * 19.0, width * 19.0) + 0.6 * mottle(uv * 47.0, width * 47.0);
    colour *= 1.0 + 0.16 * yarn + 0.09 * slub + 0.07 * dye;
    roughness = clamp(roughness + 0.06 * yarn, 0.72, 1.0);
  } else if (material == LEATHER) {
    let grain = mottle(uv * 260.0, width * 260.0);
    let wear = mottle(uv * 31.0, width * 31.0);
    colour *= 1.0 + 0.1 * grain + 0.12 * wear;
    roughness = clamp(roughness - 0.1 + 0.07 * grain + 0.05 * wear, 0.31, 0.68);
  }
  // Water fills the gaps between fibres: cloth turns darker and deeper in colour, and a film on top
  // shines. On skin it stands in beads.
  if (in.wet > 0.005 && look.hair < 0.5) {
    // It shows fully long before the cloth is full, and dries in patches.
    let soaked = smoothstep(0.02, 0.5, in.wet);
    let spots = clamp(soaked + 0.35 * mottle(uv * 22.0, width * 22.0) * (1.0 - abs(soaked * 2.0 - 1.0)), 0.0, 1.0);
    if (material == CLOTH || material == LEATHER) {
      colour = mix(colour, colour * (0.2 + 0.22 * colour / max(luminance(colour), 0.02)), spots);
      roughness = mix(roughness, select(0.36, 0.24, material == LEATHER), spots);
    } else if (material == SKIN) {
      roughness = mix(roughness, 0.3 + 0.2 * mottle(uv * 90.0, width * 90.0), spots * 0.9);
    }
  }
  return Seen(vec4f(sqrt(colour), roughness), vec4f(normal * 0.5 + 0.5, f32(material) / 3.0));
}

@fragment
fn castShadow(in: Drawn) {
  if (look.hair > 0.5 && !isHair(in.hair)) { discard; }
}
