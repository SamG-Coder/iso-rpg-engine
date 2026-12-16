// Every tree, plant, rock and turf of the map, as TreeGen recipes.
//
// `spacing` is the clear width each one needs at full size, `scale` its random size range.
// `trunk` is the radius in metres that nobody can walk through, at full size.
// `sink` sets it into the ground, `floats` lays it on the water.
// `light` plants are too thin or too many for rays to bother with. They still get light themselves.

const tree = (species, recipe, spacing, scale, trunk) => ({
  kind: 'tree',
  recipe: { species, ...recipe },
  spacing,
  scale,
  trunk,
})
const plant = (species, seed, spacing, scale, more) => ({
  kind: 'plant',
  recipe: { species, seed },
  spacing,
  scale,
  ...more,
})
// Rocks come in any size. Width and depth are shares of the height.
const rock = (species, seed, shape, spacing, scale, more) => ({
  kind: 'plant',
  recipe: { species, seed, ...shape },
  spacing,
  scale,
  ...more,
})
const light = { light: true }

// TreeGen shows these two in their autumn gold, but the flowers around them bloom in summer.
const SUMMER_LARCH = { leaf: '#5f7d35', tips: '#a3b95c' }
const SUMMER_ASPEN = { leaf: '#5b7a32', tips: '#9db45a' }

export const SPECIES = {
  // Stillmere
  oak: tree('English Oak', { seed: 334, height: 13 }, 10, [0.85, 1.15], 0.55),
  birch: tree('Silver Birch', { seed: 8, height: 13 }, 4.5, [0.75, 1.1], 0.2),
  hazel: plant('Common Hazel', 3, 2.2, [0.5, 0.9], { trunk: 0.3 }),
  bracken: plant('Bracken', 4, 0.8, [0.6, 1.1]),
  daisy: plant('Oxeye Daisy', 2, 0.5, [0.7, 1.1], light),
  boulder: rock('Granite Boulder', 7, {}, 1.6, [0.4, 1.3], { trunk: 0.75, sink: 0.2 }),
  reed: plant('Common Reed', 3, 0.5, [0.55, 0.85]),
  iris: plant('Yellow Flag Iris', 6, 0.5, [0.8, 1.1]),
  lily: plant('White Water Lily', 5, 0.75, [0.5, 0.85], { floats: true }),

  // Goldacre
  walnut: tree('Black Walnut', { seed: 9, height: 15 }, 12, [0.9, 1.1], 0.6),
  poplar: tree('Lombardy', { seed: 4, height: 16 }, 4.6, [0.85, 1.1], 0.35),
  hawthorn: tree('Common Hawthorn', { seed: 6, height: 4.4 }, 3, [0.55, 0.95], 0.3),
  appletree: tree('Apple Tree', { seed: 3, height: 4.6 }, 5, [0.85, 1.1], 0.25),
  sunflower: plant('Common Sunflower', 2, 0.6, [0.85, 1.1]),
  rapeseed: plant('Rapeseed', 5, 0.5, [0.75, 1], light),
  cabbage: plant('Cabbage', 4, 0.5, [0.8, 1.15], light),
  poppy: plant('Common Poppy', 7, 0.5, [0.7, 1.1], light),
  riverstone: rock('River Basalt', 3, { height: 0.34 }, 0.7, [0.5, 1.4], { sink: 0.06 }),
  cornflower: plant('Cornflower', 3, 0.5, [0.8, 1.2], light),

  // The Elderwood
  chestnut: tree('Sweet Chestnut', { seed: 41, height: 12, habit: 'moss' }, 11, [0.85, 1.15], 0.7),
  yew: tree('English Yew', { seed: 12, height: 9 }, 8, [0.7, 1.1], 0.5),
  royalfern: plant('Royal Fern', 2, 1.4, [0.6, 1]),
  ostrichfern: plant('Ostrich Fern', 5, 1.1, [0.7, 1.1]),
  mossylog: plant('Mossy Fallen Timber', 5, 2, [1, 1.7], { sink: 0.05 }),
  flyagaric: plant('Fly Agaric', 3, 0.4, [0.9, 1.5], light),
  mossrock: rock('Conglomerate Boulder', 4, { lichen: 0.9 }, 1.5, [0.6, 1.4], { trunk: 0.6, sink: 0.15 }),
  rootfan: plant('Exposed Root Fan', 4, 2, [0.8, 1.3]),

  // Bluebell Hills
  beech: tree('European Beech', { seed: 21, height: 15 }, 9.5, [0.8, 1.1], 0.5),
  holly: tree('English Holly', { seed: 9, height: 6 }, 4, [0.5, 1], 0.25),
  bluebell: plant('English Bluebell', 4, 0.36, [0.8, 1.3], light),
  ramsons: plant('Ramsons', 6, 0.4, [0.8, 1.2], light),
  hollowlog: plant('Hollow Log', 2, 2.4, [0.9, 1.3], { trunk: 0.5 }),

  // Darkfir Forest
  spruce: tree('Norway Spruce', { seed: 12, height: 17 }, 6.5, [0.6, 1.05], 0.35),
  silverfir: tree('European Silver Fir', { seed: 7, height: 18 }, 7, [0.65, 1], 0.4),
  bilberry: plant('Bilberry', 3, 0.7, [0.7, 1.2], light),
  ladyfern: plant('Lady Fern', 9, 0.7, [0.7, 1.2]),
  fireweed: plant('Fireweed', 5, 0.5, [0.7, 1.1], light),
  deadfall: plant('Fallen Oak Log', 4, 2.4, [0.9, 1.5], { trunk: 0.4, sink: 0.04 }),
  burntspruce: tree('Norway Spruce', { seed: 31, height: 11, habit: 'charred' }, 5, [0.6, 1.1], 0.3),
  porcini: plant('Porcini', 2, 0.4, [0.9, 1.6], light),

  // The Greyback Highlands
  pine: tree('Scots Pine', { seed: 5, height: 14 }, 7, [0.75, 1.1], 0.35),
  larch: tree('European Larch', { seed: 8, height: 15, ...SUMMER_LARCH }, 6, [0.7, 1.05], 0.3),
  dwarfpine: tree('Mountain Pine', { seed: 4, height: 3.4 }, 3.4, [0.6, 1.1], 0.3),
  granite: rock('Banded Gneiss', 3, {}, 2.2, [0.6, 2], { trunk: 0.8, sink: 0.25 }),
  scree: rock('Alpine Scree', 6, {}, 2.2, [0.7, 1.3], { sink: 0.05 }),
  quartzvein: rock('Quartz Vein Schist', 5, { height: 1.2, width: 1.3, depth: 0.9 }, 1.7, [0.6, 1.6], {
    trunk: 0.6,
    sink: 0.2,
  }),
  cottongrass: plant('Cotton Grass', 3, 0.4, [0.9, 1.5], light),

  // Hollow Heath
  rowan: tree('European Rowan', { seed: 6, height: 7.5 }, 5, [0.7, 1.1], 0.2),
  heather: plant('Common Heather', 4, 0.6, [0.8, 1.4], light),
  bellheather: plant('Bell Heather', 2, 0.6, [0.8, 1.3], light),
  gorse: plant('Western Gorse', 5, 1.2, [0.9, 1.7]),
  moorgrass: plant('Purple Moor Grass', 3, 0.9, [0.6, 1], light),
  erratic: rock('Glacial Erratic', 6, {}, 1.8, [0.7, 1.9], { trunk: 0.85, sink: 0.25 }),
  standingstone: rock('Glacial Erratic', 14, { height: 2.4, width: 0.52, depth: 0.34 }, 1.4, [0.8, 1.4], {
    trunk: 0.5,
    sink: 0.35,
  }),

  // Candlefen
  alder: tree('Black Alder', { seed: 11, height: 12 }, 6, [0.75, 1.1], 0.3),
  willow: tree('Weeping Willow', { seed: 3, height: 10 }, 9, [0.8, 1.1], 0.5),
  cattail: plant('Broadleaf Cattail', 2, 0.4, [0.6, 0.95]),
  bulrush: plant('Common Bulrush', 4, 0.5, [0.7, 1.1]),
  tussocksedge: plant('Tussock Sedge', 4, 1.1, [0.6, 1.1]),
  rush: plant('Soft Rush', 3, 0.6, [0.7, 1.1]),
  marigold: plant('Marsh Marigold', 5, 0.4, [0.9, 1.3], light),

  // Saltwind Coast
  seapine: tree('Maritime Pine', { seed: 9, height: 13, habit: 'windswept' }, 9, [0.7, 1.1], 0.4),
  marram: plant('Marram Grass', 4, 0.8, [0.7, 1.1], light),
  seaholly: plant('Sea Holly', 3, 0.6, [0.8, 1.3], light),
  driftwood: plant('Bleached Driftwood', 6, 1.8, [0.8, 1.6], { sink: 0.04 }),
  basalt: rock('Columnar Basalt', 5, {}, 1.2, [0.6, 1.5], { trunk: 0.6, sink: 0.3 }),
  shells: plant('Cockle Shells', 3, 0.8, [0.8, 1.4], light),

  // Sunward Terraces
  cypress: tree('Italian Cypress', { seed: 2, height: 12 }, 3, [0.7, 1.1], 0.35),
  olive: tree('Mediterranean Olive', { seed: 14, height: 5 }, 5, [0.8, 1.1], 0.35),
  lavender: plant('English Lavender', 3, 0.4, [0.95, 1.25], light),
  vine: plant('Grapevine', 5, 0.8, [0.8, 0.95]),
  rockrose: plant('Gum Rockrose', 4, 1.6, [0.5, 0.9]),
  limestone: rock('Limestone Outcrop', 6, {}, 1.8, [0.5, 1.2], { trunk: 0.75, sink: 0.25 }),

  // The Withered March
  deadoak: tree('Turkey Oak', { seed: 17, height: 13, habit: 'dead' }, 8, [0.7, 1.1], 0.45),
  charred: tree('Black Locust', { seed: 6, height: 10, habit: 'charred' }, 5, [0.7, 1.1], 0.3),
  thorns: plant('Blackthorn', 8, 3, [0.4, 0.8], { trunk: 0.3 }),
  splintered: plant('Splintered Stump', 3, 1.5, [0.8, 1.5], { trunk: 0.4 }),
  scoria: rock('Volcanic Scoria', 4, {}, 1.2, [0.6, 2.4], { trunk: 0.4, sink: 0.12 }),
  obsidian: rock('Obsidian Shard', 2, { height: 0.9, width: 0.7, depth: 0.45 }, 0.9, [0.4, 1.2], {
    trunk: 0.2,
    sink: 0.1,
  }),

  // Emberwood
  maple: tree('Sugar Maple', { seed: 5, height: 14, autumn: 0.9 }, 9, [0.75, 1.1], 0.4),
  redmaple: tree('Japanese Maple', { seed: 3, height: 5, autumn: 1 }, 5, [0.8, 1.2], 0.25),
  leaflitter: plant('Maple Leaf Litter', 4, 0.7, [1, 1.7], light),
  swordfern: plant('Western Sword Fern', 6, 1, [0.6, 1]),
  quartz: rock('Rose Quartzite', 3, { height: 0.9 }, 1.6, [0.5, 1.3], { trunk: 0.6, sink: 0.2 }),

  // Larkspur Downs
  aspen: tree('Quaking Aspen', { seed: 7, height: 12, ...SUMMER_ASPEN }, 4.4, [0.7, 1.1], 0.2),
  feathergrass: plant('Giant Feather Grass', 5, 1.4, [0.6, 1]),
  lupin: plant('Large-leaved Lupine', 3, 0.6, [0.7, 1.1], light),
  yarrow: plant('Common Yarrow', 4, 0.5, [0.8, 1.1], light),
  chalk: rock('White Marble', 5, { height: 1.1 }, 1.6, [0.4, 1.2], { trunk: 0.6, sink: 0.25 }),
}

const turf = (preset, seed, more) => ({ kind: 'grass', recipe: { preset, seed, ...more } })

export const TURF = {
  meadow: turf('meadow', 734),
  woodland: turf('woodland', 91),
  lawn: turf('lawn', 12),
  alpine: turf('alpine', 33),
  sedge: turf('sedge', 47),
  tussock: turf('tussock', 58),
  pasture: turf('pasture', 64),
  prairie: turf('prairie', 71),
  wheat: turf('prairie', 82, {
    height: 0.82,
    density: 190,
    bend: 0.2,
    patchiness: 0.08,
    dryness: 0.9,
    green: '#a98a3c',
    tips: '#e3c06a',
  }),
  barley: turf('prairie', 83, {
    height: 0.66,
    density: 200,
    bend: 0.5,
    patchiness: 0.08,
    dryness: 0.7,
    green: '#9a9650',
    tips: '#ded08c',
  }),
}

// What covers the ground of a field, between the rows or all over. Bare earth where nothing is named.
export const FIELD_TURF = {
  wheat: 'wheat',
  barley: 'barley',
  hay: 'meadow',
  orchard: 'meadow',
  olives: 'pasture',
  fallow: 'pasture',
}
