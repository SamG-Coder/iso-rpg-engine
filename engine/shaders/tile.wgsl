// How a card is stored. The format is made for this camera:
//
//   Without perspective, a flat leaf is an exact plane on every card: its depth changes by the same
//   amount from texel to texel. So a tile of 8 x 8 texels lists the few flat surfaces it shows,
//   and a texel only says which of them it belongs to.
//   Most of a card is empty. Empty tiles take no space at all.
//   There are no smaller copies. Every pixel averages many frames that are shifted by parts of a
//   pixel, so it looks at all the texels it covers by itself.
//
// A card is one buffer. It starts with a directory: for every heading and every tile the place of
// its first word, or zero if it is empty. A tile is 16 words with one byte per texel, followed by
// up to eight surfaces of four words each.
//
//   texel    zero if empty, or one of 224 codes: 4 steps of coverage x 7 blends x 8 surfaces
//   surface  15 bits depth in the middle of the tile, 1 bit leaf or solid, 2 x 8 bits slope
//            3 x 8 bits darkest colour, 8 bits normal to the right, in the middle of the tile
//            3 x 8 bits brightest colour, 8 bits normal upward
//            4 x 8 bits bend of both normals, to the right and down
//
// Lengths are measured in texels. Keep in step with impostor.js

const TILE = 8u; // texels
const MAX_SURFACES = 8u;
const TEXEL_WORDS = 16u;
const SURFACE_WORDS = 4u;
const BLENDS = 7u;
const STEEPEST_DEPTH = 8.0; // texels of depth per texel
const WIDEST_NORMAL = 1.5; // in the middle of the tile, which may lie beside the surface
const STRONGEST_BEND = 0.35; // of the normal per texel

struct Surface {
  depth: vec3f, // in the middle of the tile, then its slope to the right and down
  leaf: f32,
  normalX: vec3f, normalY: vec3f, // the same for both parts of the normal
  dark: vec3f, bright: vec3f, // square-root encoded
}

struct TexelCode {
  coverage: f32, // quarters, which is all that two by two samples can tell
  blend: f32, // from the dark to the bright colour of the surface
  surface: u32,
}

// The place of a texel seen from the middle of its tile, ready for the slopes above.
fn placeInTile(texel: vec2u) -> vec3f { return vec3f(1.0, vec2f(texel % TILE) - 3.5); }

fn packTexel(code: TexelCode) -> u32 {
  return u32(code.coverage * 4.0) + 4u * (u32(round(code.blend * f32(BLENDS - 1u))) + BLENDS * code.surface);
}

fn unpackTexel(bits: u32) -> TexelCode {
  let rest = (bits - 1u) / 4u;
  return TexelCode(f32((bits - 1u) % 4u + 1u) * 0.25, f32(rest % BLENDS) / f32(BLENDS - 1u), rest / BLENDS);
}

// Small bends get finer steps than strong ones.
fn packBends(bends: vec4f) -> u32 { return pack4x8snorm(sign(bends) * sqrt(abs(bends) / STRONGEST_BEND)); }

fn unpackBends(bits: u32) -> vec4f {
  let root = unpack4x8snorm(bits);
  return root * abs(root) * STRONGEST_BEND;
}

// Three bytes of colour and one of a normal.
fn packColour(colour: vec3f, normal: f32) -> u32 {
  return pack4x8unorm(vec4f(colour, normal / WIDEST_NORMAL * 0.5 + 0.5));
}

fn normalIn(bits: f32) -> f32 { return (bits * 2.0 - 1.0) * WIDEST_NORMAL; }

fn packSurface(s: Surface, depthRadius: f32) -> vec4u {
  let depth = u32(round(clamp(s.depth.x / depthRadius * 0.5 + 0.5, 0.0, 1.0) * 32767.0));
  let slope = pack4x8snorm(vec4f(0.0, 0.0, s.depth.yz / STEEPEST_DEPTH));
  return vec4u(
    (depth << 1u) | u32(s.leaf) | slope,
    packColour(s.dark, s.normalX.x), packColour(s.bright, s.normalY.x),
    packBends(vec4f(s.normalX.yz, s.normalY.yz)),
  );
}

fn unpackSurface(words: vec4u, depthRadius: f32) -> Surface {
  let depth = (f32((words.x >> 1u) & 0x7fffu) / 32767.0 * 2.0 - 1.0) * depthRadius;
  let dark = unpack4x8unorm(words.y);
  let bright = unpack4x8unorm(words.z);
  let bends = unpackBends(words.w);
  return Surface(
    vec3f(depth, unpack4x8snorm(words.x).zw * STEEPEST_DEPTH), f32(words.x & 1u),
    vec3f(normalIn(dark.a), bends.xy), vec3f(normalIn(bright.a), bends.zw),
    dark.rgb, bright.rgb,
  );
}
