// Turns one heading of a card into tiles. Expects tile.wgsl.
//
// Every tile starts with one surface that fits all its texels as well as possible. The texel that is
// described worst then founds a surface of its own, everybody moves to the surface that suits them
// best, and so on, until all are described well or eight surfaces are taken.

struct Card {
  tiles: vec2u, heading: u32,
  directoryWords: u32, // tiles come after the directory
  depthRadius: f32, // in texels
  firstRow: u32, // of tiles that this dispatch works on
}

struct Tiles { used: atomic<u32>, words: array<u32> }

@group(0) @binding(0) var<uniform> card: Card;
@group(0) @binding(1) var fineColour: texture_2d<f32>; // both have two by two samples per texel
@group(0) @binding(2) var fineSurface: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> directory: array<u32>;
@group(0) @binding(4) var<storage, read_write> tiles: Tiles;

const TEXELS = 64u;
const ROUNDS = 2; // of moving and fitting after every new surface

// The size of an error that counts as one: texels of depth, part of a normal, share of full colour.
const DEPTH_ERROR = 3.3;
const NORMAL_ERROR = 0.15;
const COLOUR_ERROR = 0.1;
const WRONG_KIND = 16.0; // leaf instead of wood
const GOOD_ENOUGH = 4.0; // sum of squared errors

struct Texel { coverage: f32, depth: f32, normal: vec2f, colour: vec3f, leaf: f32 }

var<private> texels: array<Texel, 64>;
var<private> owner: array<u32, 64>;
var<private> surfaces: array<Surface, 8>;

// Colour is averaged by coverage. Depth and normal cannot be averaged across the edge of a leaf,
// so the front-most sample speaks for them.
fn loadTexel(corner: vec2u) -> Texel {
  var colour = vec3f(0.0);
  var covered = 0.0;
  var front = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let sample = corner + vec2u(i & 1u, i >> 1u);
    let c = textureLoad(fineColour, sample, 0);
    if (c.a == 0.0) { continue; }
    let s = textureLoad(fineSurface, sample, 0);
    if (covered == 0.0 || heightOf(s) > heightOf(front)) { front = s; }
    colour += c.rgb * c.rgb;
    covered += 1.0;
  }
  let e = front.rg * 2.0 - 1.0;
  let q = vec2f(e.x + e.y, e.x - e.y) * 0.5;
  let normal = q * inverseSqrt(dot(q, q) + pow(1.0 - abs(q.x) - abs(q.y), 2.0));
  let leaf = f32(u32(front.a * 255.0 + 0.5) & 1u);
  return Texel(covered * 0.25, (heightOf(front) * 2.0 - 1.0) * card.depthRadius, normal, sqrt(colour / max(covered, 1.0)), leaf);
}

// 15 bits of depth and one leaf bit share two channels, see capture.wgsl.
fn heightOf(surface: vec4f) -> f32 {
  let bits = u32(surface.b * 255.0 + 0.5) * 256u + u32(surface.a * 255.0 + 0.5);
  return f32(bits >> 1u) / 32767.0;
}

fn placeOf(texel: u32) -> vec3f { return placeInTile(vec2u(texel % TILE, texel / TILE)); }

// The point between the two colours of a surface that comes closest to a texel.
fn blendOf(t: Texel, s: Surface) -> f32 {
  let range = s.bright - s.dark;
  return clamp(dot(t.colour - s.dark, range) / max(dot(range, range), 1e-6), 0.0, 1.0);
}

fn errorOf(t: Texel, place: vec3f, s: Surface) -> f32 {
  let depth = (t.depth - dot(place, s.depth)) / DEPTH_ERROR;
  let normal = (t.normal - vec2f(dot(place, s.normalX), dot(place, s.normalY))) / NORMAL_ERROR;
  let colour = (t.colour - mix(s.dark, s.bright, blendOf(t, s))) / COLOUR_ERROR;
  return min(depth * depth, 100.0) + dot(normal, normal) + dot(colour, colour) + WRONG_KIND * abs(t.leaf - s.leaf);
}

// Every texel moves to the surface that describes it best. Returns the one that is still worst off.
fn assign(count: u32) -> vec2f {
  var worst = vec2f(0.0); // error, texel
  for (var i = 0u; i < TEXELS; i++) {
    if (texels[i].coverage == 0.0) { continue; }
    let place = placeOf(i);
    var least = 1e9;
    for (var k = 0u; k < count; k++) {
      let error = errorOf(texels[i], place, surfaces[k]);
      if (error < least) { least = error; owner[i] = k; }
    }
    if (least > worst.x) { worst = vec2f(least, f32(i)); }
  }
  return worst;
}

// Slopes of the straight line through the values of a surface's texels, by least squares.
// `spread` holds the sums of squares xx, yy and xy. The last term keeps narrow surfaces steady.
fn slopes(sums: vec2f, spread: vec3f, steadiness: f32) -> vec2f {
  let a = spread.x + steadiness;
  let b = spread.y + steadiness;
  return vec2f(b * sums.x - spread.z * sums.y, a * sums.y - spread.z * sums.x) / (a * b - spread.z * spread.z);
}

fn fit(k: u32) {
  var count = 0.0;
  var mean = Texel();
  var middle = vec2f(0.0);
  for (var i = 0u; i < TEXELS; i++) {
    if (texels[i].coverage == 0.0 || owner[i] != k) { continue; }
    count += 1.0;
    middle += placeOf(i).yz;
    mean.depth += texels[i].depth;
    mean.normal += texels[i].normal;
    mean.colour += texels[i].colour;
    mean.leaf += texels[i].leaf;
  }
  if (count == 0.0) { return; }
  middle /= count;
  mean.depth /= count;
  mean.normal /= count;
  mean.colour /= count;

  var spread = vec3f(0.0);
  var depth = vec2f(0.0);
  var normalX = vec2f(0.0);
  var normalY = vec2f(0.0);
  var hues = mat3x3f(); // how the colours vary together
  for (var i = 0u; i < TEXELS; i++) {
    if (texels[i].coverage == 0.0 || owner[i] != k) { continue; }
    let away = placeOf(i).yz - middle;
    spread += vec3f(away * away, away.x * away.y);
    depth += away * (texels[i].depth - mean.depth);
    normalX += away * (texels[i].normal.x - mean.normal.x);
    normalY += away * (texels[i].normal.y - mean.normal.y);
    let tone = texels[i].colour - mean.colour;
    hues += mat3x3f(tone * tone.x, tone * tone.y, tone * tone.z);
  }
  depth = clamp(slopes(depth, spread, 0.5), vec2f(-STEEPEST_DEPTH), vec2f(STEEPEST_DEPTH));
  normalX = clamp(slopes(normalX, spread, 4.5), vec2f(-STRONGEST_BEND), vec2f(STRONGEST_BEND));
  normalY = clamp(slopes(normalY, spread, 4.5), vec2f(-STRONGEST_BEND), vec2f(STRONGEST_BEND));

  // The line through the cloud of colours, and how far they reach along it.
  var line = vec3f(0.5, 0.7, 0.5);
  for (var i = 0; i < 6; i++) { line = normalize(hues * line + line * 1e-5); }
  var reach = vec2f(0.0);
  for (var i = 0u; i < TEXELS; i++) {
    if (texels[i].coverage == 0.0 || owner[i] != k) { continue; }
    let along = dot(texels[i].colour - mean.colour, line);
    reach = vec2f(min(reach.x, along), max(reach.y, along));
  }
  surfaces[k] = Surface(
    vec3f(mean.depth - dot(depth, middle), depth), round(mean.leaf / count),
    vec3f(mean.normal.x - dot(normalX, middle), normalX),
    vec3f(mean.normal.y - dot(normalY, middle), normalY),
    clamp(mean.colour + line * reach.x, vec3f(0.0), vec3f(1.0)), clamp(mean.colour + line * reach.y, vec3f(0.0), vec3f(1.0)),
  );
}

@compute @workgroup_size(1)
fn main(@builtin(workgroup_id) group: vec3u) {
  let id = vec2u(group.x, group.y + card.firstRow);
  let corner = id * TILE;
  var filled = false;
  for (var i = 0u; i < TEXELS; i++) {
    texels[i] = loadTexel((corner + vec2u(i % TILE, i / TILE)) * 2u);
    owner[i] = 0u;
    filled |= texels[i].coverage > 0.0;
  }
  if (!filled) { return; } // the directory starts out as zeros

  var count = 1u;
  fit(0u);
  loop {
    let worst = assign(count);
    if (worst.x < GOOD_ENOUGH || count == MAX_SURFACES) { break; }
    let founder = texels[u32(worst.y)];
    surfaces[count] = Surface(
      vec3f(founder.depth, 0.0, 0.0), founder.leaf,
      vec3f(founder.normal.x, 0.0, 0.0), vec3f(founder.normal.y, 0.0, 0.0), founder.colour, founder.colour,
    );
    count++;
    for (var round = 0; round < ROUNDS; round++) {
      _ = assign(count);
      for (var k = 0u; k < count; k++) { fit(k); }
    }
  }

  let first = atomicAdd(&tiles.used, TEXEL_WORDS + count * SURFACE_WORDS);
  directory[(card.heading * card.tiles.y + id.y) * card.tiles.x + id.x] = card.directoryWords + first;
  for (var word = 0u; word < TEXEL_WORDS; word++) {
    var bits = 0u;
    for (var b = 0u; b < 4u; b++) {
      let i = word * 4u + b;
      if (texels[i].coverage == 0.0) { continue; }
      bits |= packTexel(TexelCode(texels[i].coverage, blendOf(texels[i], surfaces[owner[i]]), owner[i])) << (b * 8u);
    }
    tiles.words[first + word] = bits;
  }
  for (var k = 0u; k < count; k++) {
    let words = packSurface(surfaces[k], card.depthRadius);
    for (var w = 0u; w < SURFACE_WORDS; w++) { tiles.words[first + TEXEL_WORDS + k * SURFACE_WORDS + w] = words[w]; }
  }
}
