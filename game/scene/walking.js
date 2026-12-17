// The shared figure's waist above the soles, scaled by leg length in the rig.
export const WADE = 0.95
export const STEEPEST = 0.95 // rise or fall per metre that can still be walked

// Feet follow the ground until buoyancy takes over. The bottom of a lake
// can be much steeper than the surface the swimmer is travelling along.
export const travelHeight = (ground, depth, scale = 1) => ground + Math.max(0, depth - WADE * scale)

// Wading is slowest at the waist. A horizontal swimmer makes better
// progress, independent of the distance to the bottom.
export function drag(depth) {
  const glide = Math.min(1, Math.max(0, (depth - WADE) / 0.3))
  return 1 + 5 * Math.min(WADE, Math.max(0, depth)) - 1.5 * glide
}
