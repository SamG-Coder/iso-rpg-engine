// Draws skinned characters into their tiles. Expects view.wgsl and actors.wgsl.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> actors: ActorList;
@group(0) @binding(2) var<storage, read> joints: array<mat4x4f>;

struct Look { tint: vec3f, hair: f32, pin: f32, inverseLength: f32, train: f32, material: f32 }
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
}

fn posed(v: Vertex) -> Drawn {
  let first = v.actor * MAX_JOINTS;
  let total = dot(v.weight, vec4f(1.0));
  var m = joints[first + v.joint.x] * (v.weight.x / total);
  for (var i = 1; i < 4; i++) { m += joints[first + v.joint[i]] * (v.weight[i] / total); }
  var point = v.position;
  var normal = v.normal.xyz;
  let t = clamp((look.pin - point.y) * look.inverseLength, 0.0, 1.0);
  if (t > 0.0) {
    let tile = actors.tiles[v.actor];
    // Quadratic bend from the pinned edge, before skinning. A long train
    // trails behind the body, a closed hem flares away from both thighs.
    var bend = vec2f(tile.hem.x, 0.0) + normalize(point.xz + vec2f(1e-6)) * tile.hem.y;
    var slope = bend * (2.0 * t);
    if (look.train > 0.5) {
      bend = mix(tile.cloak.xy, tile.cloak.zw, t);
      slope = bend * (2.0 * t) + (tile.cloak.zw - tile.cloak.xy) * (t * t);
      bend.y = -bend.y;
      slope.y = -slope.y;
    }
    // Raise the lower edge as it swings out and tilt the shading normal.
    let rise = 0.5 * dot(bend, bend) * look.inverseLength + 0.32 * abs(bend.y);
    point += vec3f(bend.x, rise, bend.y) * (t * t);
    normal.y += dot(normal.xz, slope) * look.inverseLength;
  }
  let p = (m * vec4f(point, 1.0)).xyz;
  return Drawn(vec4f(), (m * vec4f(normal, 0.0)).xyz, v.colour, v.hair, p, v.position);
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
  out.clip = vec4f(place.xy * vec2f(1.0, -1.0), 0.5 - place.z / SUN_RANGE, 1.0);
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

// Filter out yarn finer than one sample instead of letting it shimmer as we zoom.
fn weave(uv: vec2f, width: vec2f) -> f32 {
  let thread = 1.0 - 4.0 * abs(fract(uv) - 0.5);
  return dot(thread, 1.0 - smoothstep(vec2f(0.16), vec2f(0.62), width));
}

@fragment
fn drawActor(in: Drawn) -> Seen {
  var colour = in.colour.rgb * look.tint;
  var normal = normalize(in.normal);
  var roughness = in.colour.a;
  // Metal fasteners keep their own polish. Use rest coordinates so fibres
  // and grain stay attached to the surface through skinning and cloth bends.
  let material = select(u32(look.material), 0u, roughness < 0.32);
  let uv = vec2f(in.rest.x + in.rest.z * 0.76, in.rest.y + in.rest.x * 0.19);
  let width = fwidth(uv);
  if (look.hair > 0.5) {
    if (!isHair(in.hair)) { discard; }
    let own = luck(floor(abs(in.hair.x))).y;
    let group = luck(floor(abs(in.hair.x) / 4.0) + 9000.0).x;
    colour *= (own * 0.9 + 0.55) * (group * 0.8 + 0.6);
  } else if (material == CLOTH) {
    let yarn = weave(uv * 86.0, width * 86.0);
    let dye = weave(uv * vec2f(17.0, 35.0), width * vec2f(17.0, 35.0));
    colour *= 1.0 + 0.105 * yarn + 0.045 * dye;
    roughness = clamp(roughness + 0.06 * yarn, 0.72, 1.0);
  } else if (material == LEATHER) {
    let grain = weave(uv * vec2f(64.0, 25.0), width * vec2f(64.0, 25.0));
    colour *= 1.0 + grain * 0.09;
    roughness = clamp(roughness - 0.10 + grain * 0.09, 0.31, 0.68);
  }
  if (dot(normal, view.toEye) < 0.0) { normal = -normal; } // cloth and hair have two sides
  return Seen(vec4f(sqrt(colour), roughness), vec4f(normal * 0.5 + 0.5, f32(material) / 3.0));
}

@fragment
fn castShadow(in: Drawn) {
  if (look.hair > 0.5 && !isHair(in.hair)) { discard; }
}
