// What a person can walk on, and how fast. Shared by the game and by the check of the map.
export const WADE = 0.95 // metres of water a person walks into: up to the waist
export const STEEPEST = 0.95 // rise or fall per metre that can still be walked

// How much longer a metre takes in water of a depth. Wading to the waist is slow work.
export const drag = (depth) => 1 + 5 * Math.max(0, depth)
