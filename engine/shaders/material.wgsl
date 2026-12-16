// How surfaces reflect light toward the camera. Expects view.wgsl.

fn specular(n: vec3f, l: vec3f, roughness: f32) -> f32 {
  let h = normalize(l + view.toEye);
  let nh = max(dot(n, h), 0.0);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, view.toEye), 0.1);
  let a = roughness * roughness;
  let d = a / (nh * nh * (a * a - 1.0) + 1.0);
  let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
  let g = 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  let fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(l, h), 0.0), 5.0);
  return d * d * g * fresnel * nl / PI;
}

// Light from one direction that a rough surface sends to the eye, per unit of irradiance.
fn reflected(albedo: vec3f, roughness: f32, n: vec3f, l: vec3f) -> vec3f {
  return albedo * max(dot(n, l), 0.0) / PI + specular(n, l, roughness);
}
