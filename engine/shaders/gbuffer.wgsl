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

@group(1) @binding(0) var<storage, read> tiles: array<u32>; // of one species, see tile.wgsl

struct Pixel {
  @location(0) albedo: vec4f, // square-root encoded, leaf mask in alpha
  @location(1) normal: vec4f, // height toward the eye in alpha, so the filter reads one texture less
}

// --- Terrain: one instance per chunk in view ------------------------------
//
// Corners lie on the texels of the heights, so what is drawn is what rays meet.

struct Ground {
  @builtin(position) clip: vec4f,
  @location(0) point: vec2f,
}

@vertex
fn terrainVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) chunk: u32) -> Ground {
  let quad = index / 6u;
  var corners = array(vec2u(0, 0), vec2u(0, 1), vec2u(1, 0), vec2u(1, 0), vec2u(0, 1), vec2u(1, 1));
  let texel = vec2u(quad % CHUNK_TEXELS, quad / CHUNK_TEXELS) + corners[index % 6u];
  let corner = world.corner + vec2f(vec2u(chunk % WINDOW_CHUNKS, chunk / WINDOW_CHUNKS)) * CHUNK;
  let p = corner + (vec2f(texel) + 0.5) / f32(CHUNK_TEXELS) * CHUNK;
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
  @location(2) @interpolate(flat) heading: u32,
  @location(3) @interpolate(flat) size: vec2f, // in texels
  @location(4) @interpolate(flat) depth: vec2f, // the deepest, in texels, and the length of a texel
  @location(5) @interpolate(flat) tint: vec3f,
  @location(6) @interpolate(flat) salt: u32,
  @location(7) @interpolate(flat) grass: f32,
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
  if (item.tilt != 0.0) {
    let h = corner.y / view.up.y;
    // Rotate the card width as well as its centre line. Otherwise the
    // whole crown collapses into one scanline in a side-on fall.
    let axis = vec3f(view.tiltDirection.x, 0.0, view.tiltDirection.y);
    let across = corner.x * dot(axis, view.right);
    let shift = h * sin(item.tilt) + across * (cos(item.tilt) - 1.0);
    let drop = h * (cos(item.tilt) - 1.0) - across * sin(item.tilt);
    let delta = axis * shift + vec3f(0.0, drop, 0.0);
    point += delta;
    height += dot(delta, view.toEye);
  }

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

  let heading = (u32(view.heading) + 8u - u32(item.heading)) % 8u;
  let density = species.texelsPerMetre;
  return Card(
    clipPosition(point), uv, height, heading, round((species.rect.zw - species.rect.xy) * density),
    vec2f(species.depthRadius * density, item.scale / density), leafTint(item.tint), scramble(id), species.followsGround,
  );
}

struct CardPixel {
  @location(0) albedo: vec4f,
  @location(1) normal: vec4f,
  @builtin(frag_depth) depth: f32,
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
  let texel = vec2u(clamp(in.uv * in.size, vec2f(0.0), in.size - 1.0));
  let across = vec2u(in.size) / TILE;
  let tile = tiles[(in.heading * across.y + texel.y / TILE) * across.x + texel.x / TILE];
  if (tile == 0u) { discard; }
  let i = (texel.y % TILE) * TILE + texel.x % TILE;
  let code = (tiles[tile + i / 4u] >> (i % 4u * 8u)) & 255u;
  if (code == 0u) { discard; }
  let seen = unpackTexel(code);
  // Coverage becomes a probability. Accumulated frames turn it back into clean edges.
  seed = scramble(u32(in.clip.x) + scramble(u32(in.clip.y) + scramble(u32(view.frame) ^ in.salt)));
  if (seen.coverage <= random()) { discard; }

  let first = tile + TEXEL_WORDS + seen.surface * SURFACE_WORDS;
  let surface = unpackSurface(vec4u(tiles[first], tiles[first + 1u], tiles[first + 2u], tiles[first + 3u]), in.depth.x);
  let place = placeInTile(texel);
  let height = in.height + dot(place, surface.depth) * in.depth.y;
  if (view.fireCount > 0.0) {
    let point = worldPosition(in.clip.xy, toDepth(height));
    for (var j = 0u; j < u32(view.fireCount); j++) {
      let relative = point - view.fires[j].xyz;
      let radius = length(relative.xz);
      if (relative.y < 0.6 && radius < 0.44) { discard; }
      // Tread down grass around the bed. Feather its edge back into the meadow.
      if (in.grass > 0.5 && radius < 2.15 &&
          random() > smoothstep(1.45, 2.15, radius)) { discard; }
    }
  }
  if (random() < openingAt(in.clip.xy, height)) { discard; }
  let n = vec2f(dot(place, surface.normalX), dot(place, surface.normalY));
  let normal = normalize(view.right * n.x + view.up * n.y + view.toEye * sqrt(max(1.0 - dot(n, n), 4e-4)));
  let colour = mix(surface.dark, surface.bright, seen.blend) * sqrt(mix(vec3f(1.0), in.tint, surface.leaf));
  return CardPixel(vec4f(colour, surface.leaf), vec4f(normal, height), toDepth(height));
}

struct Rigid {
  @builtin(position) clip: vec4f,
  @location(0) colour: vec3f,
  @location(1) normal: vec3f,
  @location(2) height: f32,
}

@vertex
fn rigidVertex(
  @location(0) position: vec3f, @location(1) normal: vec4f, @location(2) colour: vec4f,
  @location(6) x: vec4f, @location(7) y: vec4f, @location(8) z: vec4f, @location(9) origin: vec4f,
) -> Rigid {
  let basis = mat3x3f(x.xyz, y.xyz, z.xyz);
  let point = basis * position + origin.xyz;
  return Rigid(clipPosition(point), sqrt(colour.rgb), basis * normal.xyz, dot(point - view.focus, view.toEye));
}

@fragment
fn rigidFragment(in: Rigid) -> Pixel {
  return Pixel(vec4f(in.colour, 0.0), vec4f(normalize(in.normal), in.height));
}
