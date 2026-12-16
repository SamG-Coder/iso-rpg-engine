// Rasterises what the camera sees. This replaces primary rays.

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<uniform> world: World;
@group(0) @binding(2) var heights: texture_2d<f32>;
@group(0) @binding(3) var linearRepeat: sampler;
@group(0) @binding(4) var soil: texture_2d_array<f32>;
@group(0) @binding(5) var groundAlbedo: texture_2d_array<f32>;
@group(0) @binding(6) var groundDetail: texture_2d_array<f32>;
@group(0) @binding(7) var<storage, read> instances: array<Instance>;
@group(0) @binding(8) var<storage, read> speciesTable: array<Species>;
@group(0) @binding(9) var<storage, read> visible: array<u32>;

@group(1) @binding(0) var cardColour: texture_2d_array<f32>;
@group(1) @binding(1) var cardSurface: texture_2d_array<f32>;

struct Pixel {
  @location(0) albedo: vec4f, // square-root encoded, leaf mask in alpha
  @location(1) normal: vec4f, // height toward the eye in alpha, so the filter reads one texture less
}

// --- Terrain: one instance per chunk in view ------------------------------

const TERRAIN_QUADS = 64u; // along one side of a chunk

struct Ground {
  @builtin(position) clip: vec4f,
  @location(0) point: vec2f,
}

@vertex
fn terrainVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) chunk: u32) -> Ground {
  let quad = index / 6u;
  var corners = array(vec2u(0, 0), vec2u(0, 1), vec2u(1, 0), vec2u(1, 0), vec2u(0, 1), vec2u(1, 1));
  let cell = vec2u(quad % TERRAIN_QUADS, quad / TERRAIN_QUADS) + corners[index % 6u];
  let corner = world.corner + vec2f(vec2u(chunk % WINDOW_CHUNKS, chunk / WINDOW_CHUNKS)) * CHUNK;
  let p = corner + vec2f(cell) / f32(TERRAIN_QUADS) * CHUNK;
  return Ground(clipPosition(vec3f(p.x, groundHeight(p), p.y)), p);
}

// Two scales turned against each other hide the repeat.
fn groundLayer(maps: texture_2d_array<f32>, p: vec2f, layer: u32, lod: f32) -> vec4f {
  let a = textureSampleLevel(maps, linearRepeat, p / GROUND_METRES, layer, lod);
  let q = vec2f(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) * 0.37;
  let b = textureSampleLevel(maps, linearRepeat, q / GROUND_METRES, layer, max(0.0, lod - 1.4));
  return mix(a, b, 0.5);
}

@fragment
fn terrainFragment(in: Ground) -> Pixel {
  let lod = max(0.0, log2(GROUND_TEXELS / view.pixelsPerMetre));
  var blend = groundBlend(in.point);
  var albedo = vec3f(0.0);
  var detail = vec3f(0.0, 0.0, 1e-4);
  var total = 0.0;
  for (var layer = 0u; layer < GROUND_LAYERS; layer++) {
    if (blend[layer] < 0.01) { continue; }
    let colour = groundLayer(groundAlbedo, in.point, layer, lod);
    // Raised parts of a layer cover the edge first.
    let weight = pow(blend[layer] * (0.3 + colour.a), 3.0);
    albedo += colour.rgb * weight;
    detail += (groundLayer(groundDetail, in.point, layer, lod).xyz * 2.0 - 1.0) * weight;
    total += weight;
  }
  detail = normalize(detail);
  // Soaked ground along the water is darker.
  let height = groundHeight(in.point) - waterLevel(in.point);
  albedo *= mix(0.5, 1.0, smoothstep(0.03, 0.16, height));
  let normal = normalize(groundNormal(in.point) + vec3f(detail.x, 0.0, -detail.y));
  return Pixel(vec4f(sqrt(albedo / max(total, 1e-5)), 0.0), vec4f(normal, fromDepth(in.clip.z)));
}

// --- Impostor cards -------------------------------------------------------

struct Card {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) height: f32, // toward the eye, relative to the focus plane
  @location(2) @interpolate(flat) layer: u32,
  @location(3) @interpolate(flat) level: u32,
  @location(4) @interpolate(flat) depthRadius: f32,
  @location(5) @interpolate(flat) tint: vec3f,
  @location(6) @interpolate(flat) salt: u32,
}

fn leafTint(variation: f32) -> vec3f {
  let warm = variation - 0.5;
  let shade = 1.0 + 0.2 * (fract(variation * 7.3) - 0.5);
  return vec3f(1.0 + 0.35 * warm, 1.0 + 0.08 * warm, 1.0 - 0.2 * warm) * shade;
}

// Height of the ground where a point of a card meets it, relative to the instance.
fn groundRise(position: vec3f, corner: vec2f) -> f32 {
  let back = normalize(view.toEye.xz) * (-corner.y / view.toEye.y);
  return groundHeight(position.xz + view.right.xz * corner.x + back) - position.y;
}

@vertex
fn cardVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Card {
  let id = visible[index];
  let item = instances[id];
  let species = speciesTable[u32(item.species)];
  let side = vec2f(f32(vertex & 1u), f32(vertex >> 1u));
  let uv = vec2f(side.x, 1.0 - side.y); // texture rows run downward
  let corner = mix(species.rect.xy, species.rect.zw, side) * item.scale;
  var point = item.position + view.right * corner.x + view.up * corner.y;
  var height = dot(item.position - view.focus, view.toEye);

  if (species.followsGround > 0.5) {
    // Shear low plants along the slope. Valid because they hug the ground plane.
    // On a rounded bank the middle would sink in, so the whole card is raised by that much.
    let low = species.rect.xy * item.scale;
    let high = species.rect.zw * item.scale;
    let corners = groundRise(item.position, low) + groundRise(item.position, high)
      + groundRise(item.position, vec2f(low.x, high.y)) + groundRise(item.position, vec2f(high.x, low.y));
    let sag = groundRise(item.position, (low + high) * 0.5) - corners * 0.25;
    let rise = groundRise(item.position, corner) + max(0.0, sag);
    point.y += rise;
    height += rise * view.toEye.y;
  }

  // Cards line up with the screen, so one mip level is exact for the whole card.
  let density = species.texelsPerMetre / (view.pixelsPerMetre * item.scale);
  let level = u32(clamp(round(log2(density)), 0.0, species.levels - 1.0));
  let layer = (u32(view.heading) + 8u - u32(item.heading)) % 8u;
  return Card(
    clipPosition(point), uv, height, layer, level,
    species.depthRadius * item.scale, leafTint(item.tint), scramble(id),
  );
}

struct CardPixel {
  @location(0) albedo: vec4f,
  @location(1) normal: vec4f,
  @builtin(frag_depth) depth: f32,
}

fn decodeNormal(e: vec2f) -> vec3f {
  let p = e * 2.0 - 1.0;
  let q = vec2f(p.x + p.y, p.x - p.y) * 0.5;
  return normalize(vec3f(q, 1.0 - abs(q.x) - abs(q.y)));
}

// How see-through a plant is at a pixel. Only what rises in front of the character opens up, and
// it does so by chance: accumulated frames turn that into smooth transparency.
fn openingAt(pixel: vec2f, height: f32) -> f32 {
  if (view.cut.w <= 0.0) { return 0.0; }
  let away = distance(pixel, view.cut.xy) / view.cut.z;
  if (away >= 1.0 || worldPosition(pixel, toDepth(height)).y < view.cutFeet + 0.6) { return 0.0; }
  return view.cut.w * (1.0 - smoothstep(0.55, 1.0, away));
}

@fragment
fn cardFragment(in: Card) -> CardPixel {
  let size = vec2f(textureDimensions(cardColour, in.level));
  let texel = vec2u(clamp(in.uv * size, vec2f(0.0), size - 1.0));
  let colour = textureLoad(cardColour, texel, in.layer, in.level);
  // Coverage becomes a probability. Accumulated frames turn it back into clean edges.
  seed = scramble(u32(in.clip.x) + scramble(u32(in.clip.y) + scramble(u32(view.frame) ^ in.salt)));
  if (colour.a <= random()) { discard; }

  let surface = textureLoad(cardSurface, texel, in.layer, in.level);
  let bits = u32(surface.b * 255.0 + 0.5) * 256u + u32(surface.a * 255.0 + 0.5);
  let height = in.height + (f32(bits >> 1u) / 32767.0 * 2.0 - 1.0) * in.depthRadius;
  if (random() < openingAt(in.clip.xy, height)) { discard; }
  let leaf = f32(bits & 1u);
  let n = decodeNormal(surface.rg);
  let normal = view.right * n.x + view.up * n.y + view.toEye * n.z;
  let albedo = colour.rgb * sqrt(mix(vec3f(1.0), in.tint, leaf));
  return CardPixel(vec4f(albedo, leaf), vec4f(normal, height), toDepth(height));
}
