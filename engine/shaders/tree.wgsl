// The working tree is drawn directly into the same depth and material
// buffers as the landscape. The second bark instance is the rooted stump.
@group(1) @binding(1) var treeColour: texture_2d<f32>;
@group(1) @binding(2) var treeDetail: texture_2d<f32>;
@group(1) @binding(3) var treeCavity: texture_2d<f32>;

struct TreeVertex {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
  @location(1) uv: vec2f,
  @location(2) tint: vec4f,
  @location(3) point: vec3f,
  @location(4) cut: f32,
  @location(5) @interpolate(flat) grain: u32,
}

fn turnTree(p: vec3f, turn: f32) -> vec3f {
  return vec3f(cos(turn) * p.x + sin(turn) * p.z, p.y, cos(turn) * p.z - sin(turn) * p.x);
}

@vertex
fn treeVertex(
  @location(0) position: vec3f, @location(1) normal: vec4f, @location(2) uv: vec2f,
  @location(3) colour: vec4f, @location(4) wind: vec4f, @builtin(instance_index) instance: u32,
) -> TreeVertex {
  // Bark and end grain each have a falling and a rooted instance.
  let stump = (instance & 1u) != 0u;
  let grain = instance >= 2u;
  let item = instances[u32(view.tree.x) - 1u];
  let turn = item.heading * PI / 4.0;
  let local = turnTree(position, turn) * item.scale;
  let leaf = colour.a;
  let tint = colour.rgb * mix(vec3f(1.0), leafTint(item.tint), leaf);
  let fall = view.tree.z;
  let cut = hinge(0.0);
  let cutSide = select(1.0, -1.0, stump);
  // Low branches beyond the trunk belong to the moving crown.
  let section = max(local.y - cut.y, length(local.xz) - 2.0 * view.trunk.y);
  let split = select(1.0, section * cutSide, fall > 0.0 && !grain && leaf < 0.5);
  let flex = smoothstep(1.9, view.root.w, local.y);
  let angle = view.tree.y * smoothstep(0.0, 1.0, local.y) + view.tree.w * flex;
  var p = leanTree(local, view.tiltDirection, angle);
  let axis = select(normal.xyz, vec3f(0.0, cutSide, 0.0), grain);
  var n = leanTree(turnTree(axis, turn), view.tiltDirection, angle);
  if (leaf > 0.5) {
    // TreeGen wind stores base-to-tip weight, phase, flexibility and span.
    let phase = wind.y * 2.0 * PI + view.time * (8.0 + wind.z * 5.0);
    let flutter = sin(phase) * wind.x * (0.4 + wind.z);
    p += breeze(item.position + p) * wind.x + vec3f(0.09, 0.14, 0.04) * flutter * wind.w;
    n.y += flutter * 0.19;
  }
  if (fall > 0.0 && !stump) {
    p = hinge(fall) + leanTree(p - cut, view.tiltDirection, fall);
    n = leanTree(n, view.tiltDirection, fall);
    // Branches give against the terrain as the crown lands.
    let floor = groundHeight(item.position.xz + p.xz) - item.position.y;
    let gap = p.y - floor;
    let cushion = flex * view.root.w * 0.08;
    p.y = floor + 0.5 * (gap + sqrt(gap * gap + cushion * cushion));
  }
  let point = item.position + p;
  return TreeVertex(clipPosition(point), n, uv, vec4f(tint, leaf), p, split, u32(grain));
}

@fragment
fn treeFragment(in: TreeVertex) -> Pixel {
  let albedo = textureSample(treeColour, linearRepeat, in.uv);
  let detail = textureSample(treeDetail, linearRepeat, in.uv).xyz * 2.0 - 1.0;
  let cavity = textureSample(treeCavity, linearRepeat, in.uv).r;
  let dx = dpdx(in.point);
  let dy = dpdy(in.point);
  let du = dpdx(in.uv);
  let dv = dpdy(in.uv);
  let height = fromDepth(in.clip.z);
  seed = scramble(u32(in.clip.x) + scramble(u32(in.clip.y) + scramble(u32(view.frame))));
  if (in.cut < 0.0 || random() < openingAt(in.clip.xy, height)) { discard; }

  // Same tangent frame and cavity strength as the standing tree capture.
  var n = normalize(in.normal);
  if (dot(n, view.toEye) < 0.0) { n = -n; }
  if (in.grain != 0u) {
    let rings = sin(length(in.uv) * 180.0 + sin(in.uv.x * 32.0));
    let wood = vec3f(0.69, 0.51, 0.33) * (1.0 + rings * 0.08);
    return Pixel(vec4f(wood, 0.0), vec4f(n, height));
  }
  if (albedo.a < 0.43) { discard; }
  let tx = cross(dy, n);
  let ty = cross(n, dx);
  let t = tx * du.x + ty * dv.x;
  let b = tx * du.y + ty * dv.y;
  let scale = inverseSqrt(max(1e-12, max(dot(t, t), dot(b, b))));
  n = normalize(n * max(detail.z, 0.01) + (t * detail.x + b * detail.y) * scale);
  let colour = albedo.rgb * in.tint.rgb * mix(1.0, cavity, 0.6);
  return Pixel(vec4f(sqrt(colour), 0.75 * in.tint.a), vec4f(n, height));
}
