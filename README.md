# Isometric RPG engine

A small WebGPU engine for realistic isometric scenes, path traced in real time in the browser. Trees come from [TreeGen](https://github.com/SamG-Coder/ProcThreeTree) at its highest detail. The engine itself has no runtime dependencies.

![A forest lake by day, at sunset and at dusk with a lantern](docs/scene.jpg)

**[Play it in your browser](https://samg-coder.github.io/iso-rpg-engine/)**. It needs WebGPU.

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
| Cache | `cache.wgsl` | Refreshes an eighth of the world's radiance cache. It reads itself, so light keeps bouncing. |
| Light | `light.wgsl` | Adds one bounce ray and one lantern ray per pixel, then gathers everything. |
| Water | `water.wgsl` | Traces one mirror ray per water pixel and follows what lies on the bed. Skipped when no water is on screen. |
| Filter | `filter.wgsl` | Smooths young pixels and fades out as samples arrive. |
| Present | `present.wgsl`, `ripples.wgsl` | Draws the moving water over the finished image, then grades it for the display. |

## Why it suits an isometric view

- **Smart impostors.** The camera has one pitch and eight headings, so every model is baked at exactly those views. Nothing is blended. Each model also has a voxel brick that rays can hit from any side.
- **Panning is free.** The camera sits on whole pixels, so last frame's light moves with the image and stays exact.
- **A flat grid instead of a BVH.** The world is wide and low. Rays walk 4 m cells, and each cell knows the exact bounds of every plant inside it.
- **Empty space is free.** Only about 3% of a tree's voxels hold anything. Every empty voxel stores how far a ray can jump in each of eight directions before it could hit something. Rays need about a third of the steps and hit exactly the same things.
- **Short rays.** Bounce rays stop after 8 m and read the radiance cache.
- **One mirror image.** Parallel view rays meet calm water at one angle, so all mirror rays run parallel too. What a spot on the water mirrors never changes while the camera pans, and the mirror image sharpens like all other light.
- **Idle when finished.** A still image stops rendering after 256 samples. Only water on screen keeps moving.

## Water

`setWorld` takes `water: { level, absorption, tint, reflectivity, ripple }` and fills everything below `level`. No mesh is needed: the spot where a view ray meets the water follows from the pixel alone.

- **Reflections** are traced through the world. Where the hit is also visible on screen, its finished light is used. Otherwise the voxels and the radiance cache answer.
- **Ripples** never need new rays. A tilted ray that travels a known distance ends where a straight ray from another spot would, so each ripple only looks elsewhere in the mirror image. Sixteen waves travel at the speed real water gives their length.
- **The bed** is bent by refraction, dimmed by `absorption` per metre, and lit by the light that ripples focus onto it.
- **Glints** of the sun and lantern come from the share of slopes within a pixel that face the light.
- `reflectivity: 1` is physical. The demo uses 4, because water seen from this high up reflects only about 3% of the light.

## Characters

![The skeleton inside the body, at rest and bending every joint](docs/rig.png)

Characters are live impostors. Every frame each one is drawn into a small tile at double resolution, lit there with a dozen sun rays per pixel, and laid over the finished world. Their shadow only takes away the share of light that came from the sun. So the world never has to relight because someone walks by, and nothing trails behind them.

When a tree hides the character, a circle of it opens up. Leaves are left out by chance, more often toward the middle, and the accumulated frames turn that into smooth transparency.

`tools/blender` builds the template with [BlenderCLI](https://github.com/SamG-Coder/BlenderCLI):

```sh
blender.exe tools/blender/build.py game/assets/hero   # body, clothes, hair, beards and motions
blender.exe tools/blender/rig.py docs/rig             # shows and tests the skeleton
blender.exe tools/blender/sheet.py docs/walk          # the walk as a sheet of 60 frames
```

The body is described by measured cross-sections in `form.py`. Clothes are that same shape, grown by the thickness of the cloth. Body, garments, hairstyles and beards are separate files on one skeleton, and skin and hair take any colour.

## Controls

| | Mouse and keyboard | Controller | Touch |
| --- | --- | --- | --- |
| Walk | Click or hold, WASD | Left stick | Tap, or drag for a stick |
| Zoom | Wheel | Right stick | Pinch |
| Turn the camera | Q and E | Shoulders | |

## Layout

- `engine` draws and lights the world. Start at `engine.js`.
- `content` grows TreeGen models in workers and returns plain arrays. It is the only code that knows TreeGen.
- `game/client` starts the game and reads the input devices.
- `game/scene` holds the land: planting, terrain, and finding a way through it.
- `game/characters` assembles people and makes them walk.
- `tools/blender` builds the characters.

## Limits

- All water in a world lies at one level.
- Water mirrors the scene to the camera, but throws no light back onto trees and banks.
- Mirrored trees that are off screen or seen from below are drawn from voxels of about 9 cm.
- Plants cannot sway yet, and characters are not mirrored in water.
- The world is 192 m wide. It does not stream yet.
- Models turn in steps of 45 degrees.
- Impostor cards use about 1 GB of GPU memory at 96 texels per metre. Pass `{ texelsPerMetre: 64 }` to `Engine.create` to use less than half.

## Licence

[MIT](LICENSE)
