// The soils that cover the land. The order is the order of the layers on the graphics card.
export const GROUND = {
  meadow: { preset: 'meadow' },
  litter: { preset: 'woodland' },
  dirt: { preset: 'dirt' },
  gravel: { preset: 'dirt', soil: 'gravel', seed: 12 },
  sand: { preset: 'dirt', soil: 'sand', seed: 31 },
  mud: { preset: 'dirt', soil: 'mud', seed: 8 },
  dry: { preset: 'pasture', seed: 17 },
  alpine: { preset: 'alpine', seed: 23 },
}

export const LAYERS = Object.keys(GROUND)
