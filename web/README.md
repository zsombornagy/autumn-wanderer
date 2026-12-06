# Autumn Wanderer in the browser

The same valley, character, weather and tour as the Mac app, in WebGL 2 and TypeScript. There are no libraries at run time: TypeScript and esbuild are the only tools.

```sh
npm install
npm run watch               # or npm run build: bundles src/ into js/main.js (the demo) and js/kit.js (the test pages)
npm run check               # type check
python3 tools/serve.py      # then open http://localhost:8765
```

`.github/workflows/pages.yml` type-checks, builds and publishes this folder to GitHub Pages on every push to `main` that changes it. Any other static web host works too. The download is under 1 MB (the code is about 110 KB compressed): the world is generated, not downloaded.

## How it relates to the Mac app

- **Shaders** are GLSL, in `src/shaders/`, converted once from the Mac's Metal shaders. Each file holds shared code and entry points marked `#pragma kernel|vertex|fragment <name>` … `#pragma end`; `src/render/shaders.ts` gives each program the shared code it uses. Kernels (the Metal compute shaders) are full-screen passes, and grass placement is transform feedback, run once per tile of ground.
- **The world** is generated in the browser at load time, by the same steps as the Mac app: the terrain on the GPU (the `gen_height_*` kernels), the path, trees, rocks, buildings and placements on the processor (ported from `../Sources/World.swift`, with the same random sequence), the character's body in a worker. Then textures, clouds, sky and tree impostors. It takes about two seconds on a laptop and matches the Mac's world within a few millimetres, apart from one ginkgo whose spot is decided by a rounding difference.
- **The game code** (animation, cloth, camera, clock, weather, tour) is ported by hand from `../Sources` to `src/`. A change on one side has to be repeated on the other.

## Test page

`test.html` renders a fixed number of frames and reports timings, through the console in a normal browser. Examples:

- `test.html?cam=3,2,150,0,-3` fixed camera: x, height above ground, z, yaw, pitch
- `test.html?walk=1.75&follow=10,-4,4&weather=rain&time=15` walking, with the camera at yaw, pitch, distance
- `test.html?tour=33&frames=200` a moment of the tour
- `&view=normals` a rendering pass, `&profile` time per pass, `&light` the phone quality
- `&noclip`, `&nolinear`, `&mrt4` the paths for devices without `EXT_clip_control`, without float texture filtering, or with only four draw buffers

`tools/scenes.sh <folder>` renders seven fixed scenes through the test page in WebKit, for comparing pictures before and after a change with `tools/bin/image-diff` (the Swift tools in `tools/` build into `tools/bin/` on first use).

## Phones and tablets

The left side of the screen is a thumb stick, the right side turns the camera, and two fingers there zoom. Touch devices (all the settings are in `src/quality.ts`) get fewer and wider grass blades, smaller textures and shadow maps, a coarser fog volume and terrain grid, distant shadows updated in turns, fog, sky and clouds renewed every fourth frame, simpler trees, a lower output resolution and a steady 30 fps. After some seconds of drawing, iOS slows the whole chip to about half speed (a processor-only load does not set this off, and resting does not reliably undo it), so when that happens the page settles at a steady 20 fps with the resolution one step lower, instead of stuttering. The line at the top left also shows the JavaScript time per frame.

`bench.html` measures what each part of the picture costs on the device that opens it.

The published site keeps the code in `v/<commit>/`. The menu and, on phones, the top left line show that commit.

## Files

```
src/main.ts           page, menu, input, automatic resolution
src/touch.ts          thumb stick, look and pinch
src/quality.ts        everything that differs on phones
src/kit.ts            what the test pages use
src/math.ts           vectors, matrices, quaternions, noise
src/game/             game.ts (controls, camera rig, tour, loading), hero.ts cape.ts (animation, cloth), environment.ts (clock, weather, lightning),
                      body.ts body-worker.ts (the character's mesh, from distance fields)
src/world/            world.ts (generation in order, ground, collision, textures), terrain.ts (heights, path), placement.ts (where everything goes),
                      nature.ts (trees, shrubs, rocks), buildings.ts (pagoda, gates, lanterns, steps, pier), mesh.ts (boxes, lathes, tubes),
                      simplify.ts (cheaper meshes)
src/shaders/          the GLSL: common, worldgen, atmosphere, weather, terrain, grass, meshes, trees, lighting, water, post
src/render/           renderer.ts (the frame, in order) and its parts: frame, sky, fog, shadows, terrain, scenery (trees, rocks, props, impostors),
                      grass, character, effects (lightning, rain, snow), post (anti-aliasing, depth of field, bloom, exposure); gl.ts wraps WebGL,
                      shaders.ts assembles the programs
```
