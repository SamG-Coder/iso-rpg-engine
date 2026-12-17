// Upward-moving turbulence shared by the flame sheets and the smoke.
fn fireNoise(p: vec2f) -> f32 {
  let cell = vec2u(vec2i(floor(p)));
  let index = cell.x + 157u * cell.y;
  let f = smoothstep(vec2f(0.0), vec2f(1.0), fract(p));
  let a = mix(f32(scramble(index)), f32(scramble(index + 1u)), f.x);
  let b = mix(f32(scramble(index + 157u)), f32(scramble(index + 158u)), f.x);
  return mix(a, b, f.y) / 4294967296.0;
}

// Sample a vertical slice through the fuel bed. A different depth for each
// slice lets the near logs and stones hide the flame at its roots.
fn flame(p: vec2f, t: f32, strength: f32) -> vec3f {
  let h = (p.y - 0.07) / (0.25 + strength * 0.5);
  if (h < 0.0 || h >= 1.0) { return vec3f(0.0); }
  let flow = vec2f(p.x * 8.0, h * 3.8 - t * 4.1);
  let sway = (fireNoise(flow * 0.58) - 0.5) * (0.08 + 0.21 * h);
  let wisps = fireNoise(flow + vec2f(sway * 7.0, 0.0)) + 0.42 * fireNoise(flow * 2.4);
  let edge = 1.0 - h - abs(p.x + sway) * 3.95 + (wisps - 0.82) * 0.84;
  let heat = smoothstep(-0.04, 0.62, edge);
  let gold = vec3f(10.0, 2.6, 0.17);
  let tint = mix(vec3f(2.3, 0.19, 0.012), gold, heat * heat);
  return tint * smoothstep(-0.08, 0.08, edge) * smoothstep(0.0, 0.12, h) * strength;
}

fn plume(p: vec2f, t: f32) -> vec3f {
  let h = p.y;
  let drift = 0.18 * h * h + 0.07 * sin(7.0 * h - t * 2.7);
  let smoke = fireNoise(vec2f((p.x - drift) * 7.0, h * 4.0 - t * 2.1));
  let density = smoke * exp(-18.0 * pow(abs(p.x - drift), 2.0)) * smoothstep(0.35, 0.8, h);
  var glow = vec3f(0.05, 0.039, 0.033) * density * (1.0 - smoothstep(0.85, 1.65, h));
  let size = max(0.006, 0.65 / view.pixelsPerMetre);
  for (var i = 0; i < 12; i++) {
    let phase = f32(i) * 2.39996;
    let age = fract(phase + t * (0.74 + 0.21 * sin(phase)));
    let x = 0.15 * sin(phase) + age * (0.12 + 0.09 * sin(phase + 6.0 * age));
    let delta = (p - vec2f(x, 0.25 + age * (0.7 + 0.38 * cos(phase)))) * vec2f(1.0, 0.55);
    let spark = 1.0 - smoothstep(0.0, size * 1.6, length(delta));
    glow += vec3f(6.0, 1.3, 0.1) * (1.0 - age) * spark;
  }
  return glow;
}

fn withFlames(pixel: vec2i, colour: vec3f, height: f32) -> vec3f {
  var result = colour;
  if (view.torch.w > 0.0) {
    let offset = (vec2f(pixel) + 0.5 - screenPosition(view.torch.xyz)) / view.pixelsPerMetre;
    let p = vec2f(offset.x, -offset.y / view.up.y);
    let front = height - dot(view.torch.xyz - view.focus, view.toEye) - p.y * view.toEye.y;
    if (abs(p.x) < 0.25 && p.y > -0.16 && p.y < 0.48 && front < 0.055) {
      let local = p * vec2f(3.5, 2.15) + vec2f(0.0, 0.11);
      let d = p - vec2f(0.0, 0.085);
      result += flame(local, view.time * 1.35, 1.0);
      result += vec3f(1.25, 0.21, 0.016) * exp(-125.0 * dot(d, d));
    }
  }
  for (var i = 0u; i < u32(view.fireCount); i++) {
    let fire = view.fires[i];
    if (fire.w == 0.0) { continue; }
    let offset = (vec2f(pixel) + 0.5 - screenPosition(fire.xyz)) / view.pixelsPerMetre;
    let p = vec2f(offset.x, -offset.y / view.up.y);
    if (abs(p.x) > 0.8 || p.y < -0.44 || p.y > 1.65) { continue; }
    let t = view.time + fire.x;
    // Depth along the eye ray relative to the vertical plane through the pit.
    let front = height - dot(fire.xyz - view.focus, view.toEye) - p.y * view.toEye.y;
    if (front > 0.36) { continue; }
    if (front < 0.0) {
      let d = p - vec2f(0.0, 0.34);
      result += (plume(p, t) + vec3f(0.42, 0.095, 0.012) * exp(-10.0 * dot(d, d))) * fire.w;
    }
    if (abs(p.x) > 0.35 || p.y > 1.0) { continue; }
    for (var j = -1; j <= 1; j++) {
      let layer = 0.145 * f32(j);
      if (layer < front) { continue; }
      let local = p + vec2f(layer * 0.28, layer * view.toEye.y);
      result += flame(local, t + 9.0 * layer, fire.w * (1.0 - abs(layer) * 2.0));
    }
  }
  return result;
}
