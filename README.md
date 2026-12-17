# Isometric RPG engine

A small WebGPU engine for realistic isometric scenes, path traced in real time in the browser. Trees come from [TreeGen](https://github.com/SamG-Coder/ProcThreeTree) at its highest detail. The engine itself has no runtime dependencies.

![A forest lake by day, at sunset and at dusk with a lantern](docs/scene.jpg)

**[Play it in your browser](https://samg-coder.github.io/iso-rpg-engine/)**. It needs WebGPU.

There is a native version as well: [iso-native](https://github.com/SamG-Coder/iso-native) draws the same world with C++ and Vulkan, behind a C interface for any language.

## Run it

It needs Node 20.19 or newer, a browser with WebGPU, and TreeGen checked out next to this folder under the name `TreeGen`:

```sh
git clone https://github.com/SamG-Coder/ProcThreeTree.git TreeGen
git clone https://github.com/SamG-Coder/iso-rpg-engine.git
cd iso-rpg-engine
npm install
npm run dev
```

Open http://localhost:5180.

## How a frame is made

| Pass | Shader | What it does |
| --- | --- | --- |
| Rasterise | `gbuffer.wgsl` | Draws terrain and impostor cards with true depth. This replaces primary rays. |
| Bridge | `bridge.wgsl` | Finds shadow edges and surfaces turned from the sun, then lists the pixels that need a sun ray. |
| Sun | `sun.wgsl` | Traces exactly the listed pixels. |
| Cache | `cache.wgsl` | Refreshes an eighth of the radiance cache around the camera. It reads itself, so light keeps bouncing. |
| Light | `light.wgsl` | Adds one bounce ray and one lantern ray per pixel, then gathers everything. |
| Water | `water.wgsl` | Traces one mirror ray per water pixel and follows what lies on the bed. Skipped when no water is on screen. |
| Filter | `filter.wgsl` | Smooths young pixels and fades out as samples arrive. |
| Waves | `waves.wgsl`, `wake.wgsl` | Adds up the waves of the wind on two small tiles, and moves the water around the hero on. |
| Present | `present.wgsl`, `ripples.wgsl` | Draws the moving water over the finished image, then grades it for the display. |
| Final | `final.wgsl` | Moves the image by the part of a pixel that the camera is off the grid. |

## Why it suits an isometric view

- **Smart impostors.** The camera has one pitch and eight headings, so every model is baked at exactly those views. Nothing is blended. Each model also has a voxel brick that rays can hit from any side.
- **Panning is free.** The path tracer sees the camera on whole pixels, so last frame's light moves with the image and stays exact. The rest of a pixel is made up for at the very end, so the picture still glides.
- **A flat grid instead of a BVH.** The world is wide and low. Rays walk 4 m cells, and each cell knows the exact bounds of every plant inside it.
- **Empty space is free.** Every empty voxel stores how far a ray can jump in each of eight directions before it could hit something. Empty blocks of voxels are not stored at all. A directory says how far a ray may go from there.
- **Short rays.** Bounce rays stop after 8 m and read the radiance cache.
- **One mirror image.** Parallel view rays meet calm water at one angle, so all mirror rays run parallel too. What a spot on the water mirrors never changes while the camera pans, and the mirror image sharpens like all other light.
- **Idle when finished.** A still image stops rendering after 256 samples. Only water on screen keeps moving.

## A world of 4 km

![The map: thirteen regions, a river from the mountains to the sea, and the roads](docs/map.png)

Nothing of the map is stored. Heights, water, soils, woods and fields are formulas of the position, and `node tools/map.mjs` draws them and checks that every place can be walked to. Thirteen regions have their own trees, plants, turf and lie of the land, and thirty-one places are known for something natural that is found nowhere else in such a form.

A window of 8 x 8 chunks follows the hero. Terrain, plants, the ray grid and the radiance cache all wrap around it: a spot lives at its position modulo the window, so moving on replaces one strip and never allocates. The cache stays at 25 MB however large the map is, and every cell remembers which place it holds, so old light cannot show up in a new place. Chunks are planted in workers and come in only when the whole strip is ready. New species are baked in small pieces between frames. `pace.js` watches whether frames come late and gives the graphics card more or less to do.

Grass is never one grass. `turf.js` lists 29 of them with their own green, height and flower heads, and how damp each likes the ground. Fescue stands on dry banks, hair-grass and sedge in the hollows, and all grow in patches that run into each other, as plants do that spread from their roots.

Every lake and stream has a height of its own, so the river runs downhill.

Wind moves the lit leaves of standing trees using their accumulated coverage. When the hero shakes or fells a tree, the renderer switches that instance to a TreeGen mesh. The trunk and crown flex separately, the leaves bend with their own wind weights, and rays follow the moving tree above the cut.

## Compression made for this camera

Seen without perspective, a flat leaf is an exact plane: its depth changes by the same amount from pixel to pixel. `tile.wgsl` builds on that.

- A card is cut into tiles of 8 x 8 texels. A tile lists the few flat surfaces it shows, each with a depth, a slope, a bent normal and two colours in 16 bytes. A texel takes one byte: which surface, how far between its colours, and how much of the texel is covered.
- Empty tiles take no space, and more than half of a card is empty.
- There are no smaller copies for zooming out. Every pixel already averages 256 samples that are shifted by parts of a pixel, so it sees all the texels it covers.
- The encoder (`encode.wgsl`) runs on the GPU while a species is baked. The decoder is a few lines in the card shader, and drawing takes as long as it did without compression.

A set of 99 species measured 361 MB in all, instead of about 3.6 GB. So none is ever thrown away or grown twice.

## Water

![The hero stands waist-deep in a lake that glitters in the afternoon sun](docs/lake.jpg)

`setWorld` takes `water: { absorption, tint, reflectivity, ripple }`. Where the water is and how high it stands comes with the chunks. No mesh is needed: the spot where a view ray meets the water follows from the pixel and that height.

- **Reflections** are traced through the world. Where the hit is also visible on screen, its finished light is used. Otherwise the voxels and the radiance cache answer.
- **Ripples** never need new rays. A tilted ray that travels a known distance ends where a straight ray from another spot would, so each ripple only looks elsewhere in the mirror image.
- **Waves** are added up once per frame on two tiles of 256 x 256, 56 to a tile, each at the speed real water gives its length. Smaller copies of the tiles keep the mean square of the slope, so far water glitters without flickering. Gusts wander over it as rougher patches.
- **The bed** is bent by refraction, dimmed by `absorption` per metre, and lit by the light that ripples focus onto it.
- **Glints** of the sun and lantern come from the share of slopes within a pixel that face the light.
- **Whoever wades** pushes waves ahead of them. A grid of 512 x 512 cells follows the hero and solves the wave equation, with foam where water is churned up. The part of the body under water is drawn through the moving surface, bent and dimmed like the bed.
- `reflectivity: 1` is physical. The demo uses 2.6, because water seen from this high up reflects only about 3% of the light.

## Characters

![The skeleton inside the body, at rest and bending every joint](docs/rig.png)

Characters are live impostors. Every frame each one is drawn into a small tile at double resolution, lit there with a dozen sun rays per pixel, and laid over the finished world. Their shadow only takes away the share of light that came from the sun. So the world never has to relight because someone walks by, and nothing trails behind them.

When a tree hides the character, a circle of it opens up. Leaves are left out by chance, more often toward the middle, and the accumulated frames turn that into smooth transparency.

The edge of a shadow that a character throws on itself widens with the distance to what casts it, and takes more samples only where it is wide.

People wade up to the waist and slow down with the depth. Clothes soak from below, turn dark and shiny, hang heavy, and float up where the water reaches them. Back on land they drip, the drops and wet feet leave marks on the ground, and everything dries within a minute or so. `wading.js` keeps the water of each person in eight bands, from the soles up.

### Swimming

Walk into Stillmere or choose a destination across it. Beyond waist depth, keep moving for a head-up breaststroke or stop to tread water. Turn back toward shore at any point. To try the east bank, start at `?at=-552,60` and head toward `-559,60`.

`Land` measures the depth from the bed to the surface. Paths and steering follow a support height that rises off the bed in deep water, so a submerged ledge cannot block a swimmer. `Swimming` starts the transfer above 0.95 m and returns to standing at 0.87 m, both scaled by leg length. The gap keeps small depth changes from reversing the motion. The origin stays at most a waist below the surface, while the renderer uses the actual bed as the lower limit for the kick.

The four actions in [swim.py](tools/blender/swim.py) share the 25-joint rig. Blender keys the pelvis and solves the elbows and knees from wrist and ankle targets at 60 fps. The game blends the clips before the hand rig takes over occupied arms. Free hands stir the surface, and long skirts gather as the legs separate.

Near shore, `Swimming` samples the bed across a stride. During the loaded part of the launch or rise it remembers the stance in world space. The rig bends each knee and tilts the sole to that slope, releasing the stance as the heels lift, the player turns or the bed drops away. The shader uses the same plane under the toes and opens the front pleats during the tuck. Releasing the stick lets the swimmer coast into the tread. A path endpoint or an explicit stop cancels that glide.

- **Entry and exit** use one 48-frame `launch`. Slow over the feet, bend the knees, lean forward and reach. Reverse the motion to tuck the knees under the chest, press the hands down and place the feet before standing. Changing direction partway brakes and reverses the same playhead. [SwimShare, tuck and stand](https://swimshare.co.uk/activities/39)
- **Breaststroke** uses 108 frames. Sweep out, lift the chest for a breath, draw up the heels, turn the feet out, kick while reaching forward, then glide. The head stays up for navigation. [Swim England, breaststroke timing](https://www.swimming.org/learntoswim/swim-england-rainbow-distance-awards/)
- **Treading** uses two synchronized 90-frame loops. Scull with changing palm pitch while the legs circle alternately. Blend from tucked knees to a deeper kick as clearance increases. The stroke and tread clocks keep advancing during stops and starts. [GoSwim, Scull and Tread](https://www.goswim.tv/lessons/2975-scull-and-tread)

### Creating a hero

![A Greek hero in the apple garden, with race and gender on the left and looks on the right](docs/creation.jpg)

Choose the Apple Garden, Goldacre Forum or Forest Lake. The hero stands at the chosen place while you pick race, gender, skin, hair, beard, height and build. The camera draws back when the game begins. The hero is remembered in the browser. With `?at=x,z` in the address the game skips creation and starts at that place.

Greeks, Romans and the English each have clothes of their own for men and for women: chiton and peplos, tunica and stola, cote and kirtle. `races.js` lists them.

The four chunks nearest the chosen place appear first. You can customise the hero while the rest of the land loads. While the menu is open, `Engine.softness` blurs the world a little and leaves the hero sharp. Plants of the garden have a second, finer card. The renderer changes to it when the camera is near, so leaves and blades of grass stay sharp. Characters are drawn into larger tiles the nearer the camera is, and fewer of them, so the memory stays the same.

`tools/blender` builds the template with [BlenderCLI](https://github.com/SamG-Coder/BlenderCLI):

```sh
blender.exe tools/blender/build.py game/assets/hero   # body, clothes, hair, beards and motions
blender.exe tools/blender/rig.py docs/rig             # shows and tests the skeleton
blender.exe tools/blender/sheet.py docs/walk          # the walk as a sheet of 60 frames
```

The body is described by measured cross-sections in `form.py`. Clothes are that same shape, grown by the thickness of the cloth. Body, garments, hairstyles and beards are separate files on one skeleton, and skin and hair take any colour. Every dyed band of a garment is a formula of the position. The cloth is cut along it, so colours meet in clean lines.

## Controls

| | Mouse and keyboard | Controller | Touch |
| --- | --- | --- | --- |
| Walk | Click or hold, WASD | Left stick | Tap, or drag for a stick |
| Run or walk | R, or the button | Press the left stick | The button |
| Zoom | Wheel | Right stick | Pinch |
| Turn the camera | Q and E | Shoulders | |
| Choose in a menu | Click, or arrows and Enter | D-pad or left stick, A | Tap |
| Use the other hand in inventory | Right-click an item or drag it to a hand | Left trigger on the focused item | Drag to a hand |

## Layout

- `engine` draws and lights the world. Start at `engine.js`.
- `content` grows TreeGen models in workers and returns plain arrays. It is the only code that knows TreeGen.
- `game/client` starts the game, reads the input devices, and holds the screens.
- `game/scene` holds the land. `map.js`, `water.js`, `landforms.js`, `openness.js`, `regions.js`, `places.js` and `roads.js` design it, `planter.js` plants it, `realm.js` keeps it loaded around the hero, and `land.js` finds a way through it.
- `game/characters` assembles people and makes them walk.
- `tools/blender` builds the characters, and `tools/map.mjs` draws and checks the map.

## Limits

- Neighbouring waters of different heights need some land between them.
- Water mirrors the scene to the camera, but throws no light back onto trees and banks.
- Mirrored trees that are off screen or seen from below are drawn from voxels of about 9 cm.
- Plants cannot sway yet, and characters are not mirrored in water.
- Phones and weaker graphics cards are untested. The first load takes about 10 seconds on a fast PC.
- Models turn in steps of 45 degrees.

## Licence

[MIT](LICENSE)
