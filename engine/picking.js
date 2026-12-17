import { Matrix4, Ray, Vector3 } from 'three'
import { VERTEX_BYTES } from './model.js'

export function groundRay([x, y, z], eye = [0, 1, 0]) {
  const direction = new Vector3(...eye)
  return new Ray(new Vector3(x, y, z).addScaledVector(direction, 2), direction.negate())
}

// Transform the click ray once per rigid mesh. Rigid transforms preserve
// distance, so the closest triangle wins even when two silhouettes overlap.
export function hitDistance(ray, mount, mesh) {
  if (!mesh?.indices) return Infinity
  const local = ray.clone().applyMatrix4(new Matrix4().fromArray(mount).invert())
  const vertices = new Float32Array(mesh.vertices)
  const triangle = [new Vector3(), new Vector3(), new Vector3()]
  const point = new Vector3()
  let nearest = Infinity
  for (let i = 0; i < mesh.indices.length; i += 3) {
    for (let j = 0; j < 3; j++) triangle[j].fromArray(vertices, mesh.indices[i + j] * (VERTEX_BYTES / 4))
    if (local.intersectTriangle(...triangle, false, point)) nearest = Math.min(nearest, local.origin.distanceTo(point))
  }
  return nearest
}
