// Renders a source mesh into one impostor card: colour + coverage, then view-space surface data.

struct Frame {
  right: vec3f, depthRadius: f32,
  up: vec3f, pad0: f32,
  toEye: vec3f, pad1: f32,
  rect: vec4f,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> isLeaf: vec4f;
@group(0) @binding(2) var mapSampler: sampler;
@group(0) @binding(3) var albedoMap: texture_2d<f32>;
@group(0) @binding(4) var normalMap: texture_2d<f32>;
@group(0) @binding(5) var ormMap: texture_2d<f32>;

const ALPHA_CUTOFF = 0.43;
const CAVITY = 0.6; // crevices narrower than a ray can resolve

struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
  @location(1) uv: vec2f,
  @location(2) tint: vec3f,
  @location(3) point: vec3f,
}

@vertex
fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) tint: vec3f) -> Vertex {
  // `point` uses card axes: right, up and toward the eye.
  let point = vec3f(dot(position, frame.right), dot(position, frame.up), dot(position, frame.toEye));
  let card = (point.xy - frame.rect.xy) / (frame.rect.zw - frame.rect.xy);
  let depth = 0.5 - 0.5 * point.z / frame.depthRadius;
  let viewNormal = vec3f(dot(normal, frame.right), dot(normal, frame.up), dot(normal, frame.toEye));
  return Vertex(vec4f(card * 2.0 - 1.0, depth, 1.0), viewNormal, uv, tint, point);
}

struct Surface {
  @location(0) colour: vec4f,
  @location(1) data: vec4f,
}

// The visible hemisphere unfolded onto a square.
fn encodeNormal(n: vec3f) -> vec2f {
  let p = n.xy / (abs(n.x) + abs(n.y) + n.z);
  return vec2f(p.x + p.y, p.x - p.y) * 0.5 + 0.5;
}

@fragment
fn fs(in: Vertex) -> Surface {
  let albedo = textureSample(albedoMap, mapSampler, in.uv);
  let detail = textureSample(normalMap, mapSampler, in.uv).xyz * 2.0 - 1.0;
  let occlusion = textureSample(ormMap, mapSampler, in.uv).r;

  let dx = dpdx(in.point);
  let dy = dpdy(in.point);
  let du = dpdx(in.uv);
  let dv = dpdy(in.uv);
  if (albedo.a < ALPHA_CUTOFF) { discard; }

  var n = normalize(in.normal);
  if (n.z < 0.0) { n = -n; }
  // Tangent frame from screen derivatives, so meshes need no tangents.
  let tx = cross(dy, n);
  let ty = cross(n, dx);
  let t = tx * du.x + ty * dv.x;
  let b = tx * du.y + ty * dv.y;
  let scale = inverseSqrt(max(1e-12, max(dot(t, t), dot(b, b))));
  n = normalize(n * max(detail.z, 0.01) + (t * detail.x + b * detail.y) * scale);
  n = normalize(vec3f(n.xy, max(n.z, 0.02)));

  // 15 bits of depth and one leaf bit share two channels.
  let height = 0.5 + 0.5 * in.point.z / frame.depthRadius;
  let bits = (u32(clamp(height, 0.0, 1.0) * 32767.0) << 1u) | u32(isLeaf.x);
  let colour = clamp(albedo.rgb * in.tint * mix(1.0, occlusion, CAVITY), vec3f(0.0), vec3f(1.0));
  return Surface(
    vec4f(sqrt(colour), 1.0),
    vec4f(encodeNormal(n), f32(bits >> 8u) / 255.0, f32(bits & 255u) / 255.0),
  );
}
