# Isometric RPG engine

A small WebGPU engine for realistic isometric scenes, path traced in real time in the browser. Trees come from [TreeGen](https://github.com/SamG-Coder/ProcThreeTree) at its highest detail. The engine itself has no runtime dependencies.

![A forest lake by day, at sunset and at dusk with a lantern](docs/scene.jpg)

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

## Layout

- `src/engine` is the engine. Start at `engine.js`.
- `src/content` grows TreeGen models in workers and returns plain arrays. It is the only code that knows TreeGen.
- `src/demo` is the test scene. Edit `forest.js` to change species, planting or terrain.

## Limits

- All water in a world lies at one level.
- Water mirrors the scene to the camera, but throws no light back onto trees and banks.
- Mirrored trees that are off screen or seen from below are drawn from voxels of about 9 cm.
- Models cannot move or sway yet. The sun, lantern and camera can.
- Models turn in steps of 45 degrees.
- Impostor cards use about 1 GB of GPU memory at 96 texels per metre. Pass `{ texelsPerMetre: 64 }` to `Engine.create` to use less than half.

## Licence

[MIT](LICENSE)
