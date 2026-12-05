# Autumn Wanderer in the browser

The same valley, character, weather and tour as the Mac app, in WebGL 2 and plain JavaScript modules. There are no libraries and there is no bundler.

```sh
python3 tools/serve.py      # then open http://localhost:8765
```

`.github/workflows/pages.yml` publishes this folder to GitHub Pages on every push to `main` that changes it. Any other static web host works too. The download is about 9 MB.

## How it relates to the Mac app

- **Shaders** are written once, in `../Shaders/*.metal`. `tools/msl2glsl.py` translates them to GLSL. Compute kernels become full-screen passes, and grass placement becomes transform feedback, run once per tile of ground.
- **The world** (terrain, models, placements, character mesh) is exported by the Mac app to `world.bin.gz`. Textures, clouds, sky and tree impostors are generated in the browser.
- **The game code** (animation, cloth, camera, clock, weather, tour) is ported by hand from `../Sources` to `js/`. A change on one side has to be repeated on the other.

Rebuild the generated files from the repository root after changing a shader or the world:

```sh
(cd web && python3 tools/msl2glsl.py ../Shaders shaders.js)
./build.sh
./build/AutumnWanderer.app/Contents/MacOS/AutumnWanderer --export-web web/world.bin && gzip -9 -f web/world.bin
```

## Test page

`test.html` renders a fixed number of frames and reports timings, through the console in a normal browser. Examples:

- `test.html?cam=3,2,150,0,-3` fixed camera: x, height above ground, z, yaw, pitch
- `test.html?walk=1.75&follow=10,-4,4&weather=rain&time=15` walking, with the camera at yaw, pitch, distance
- `test.html?tour=33&frames=200` a moment of the tour
- `&view=normals` a rendering pass, `&profile` time per pass, `&light` the phone quality
- `&noclip`, `&nolinear`, `&mrt4` the paths for devices without `EXT_clip_control`, without float texture filtering, or with only four draw buffers

## Phones and tablets

The left side of the screen is a thumb stick, the right side turns the camera, and two fingers there zoom. Touch devices get fewer and wider grass blades, smaller textures and shadow maps, a coarser fog volume and terrain grid, distant shadows updated in turns, fog, sky and clouds renewed every fourth frame, simpler trees, a lower output resolution and a steady 30 fps. After some seconds of drawing, iOS slows the whole chip to about half speed (a processor-only load does not set this off, and resting does not reliably undo it), so when that happens the page settles at a steady 20 fps with the resolution one step lower, instead of stuttering. The line at the top left also shows the JavaScript time per frame.

`bench.html` measures what each part of the picture costs on the device that opens it.

The published site keeps the code in `v/<commit>/`. The menu and, on phones, the top left line show that commit.

## Files

```
js/main.js         page, menu, input, automatic resolution
js/touch.js        thumb stick, look and pinch
js/game.js         controls, camera rig, tour, loading order
js/hero.js cape.js animation and cloth
js/environment.js  clock, weather, lightning
js/world.js        ground, collision, generated textures
js/grass.js        plants, placed once per tile of ground
js/simplify.js     cheaper meshes for shadows and distance
js/renderer.js     every rendering pass
js/gl.js data.js math.js
```
