# How Autumn Wanderer works

This document follows one frame from an empty GPU to the finished picture. It also explains how the world, the character and the weather are made.
There is no engine, no third-party library and no asset file: TypeScript on the processor and GLSL shaders on the GPU, through WebGL 2, produce everything.

![Final frame](img/pass-final.jpg)

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Building the world](#2-building-the-world)
3. [One frame, step by step](#3-one-frame-step-by-step)
4. [Time of day and night](#4-time-of-day-and-night)
5. [Weather and lightning](#5-weather-and-lightning)
6. [The character](#6-the-character)
7. [The camera](#7-the-camera)
8. [Performance](#8-performance)
9. [Reproducing the images](#9-reproducing-the-images)
10. [Where to find things](#10-where-to-find-things)

Every intermediate image below comes from the renderer itself. In the demo, press **V** to step through them live.

---

## 1. The big picture

```mermaid
flowchart LR
  subgraph Launch["Once, when the page opens"]
    N[Noise textures] --> T[Terrain + erosion] --> P[Path, normals] --> W[Placement of trees, rocks, buildings]
    M[Procedural materials] --> I[Impostor baking]
    R[Trees, rocks, pagoda, hero meshes] --> I
  end
  subgraph Frame["Every frame"]
    G[Game: input, clock, weather, animation, cloth, camera] --> C[Culling + LOD on the CPU]
    C --> S[Sky, clouds, ambient light]
    S --> GR[Grass for new ground, on the GPU]
    GR --> SH[4 shadow cascades]
    SH --> GB[G-buffer]
    GB --> L[Occlusion, lighting, fog]
    L --> WA[Water] --> CO[Composite + lightning]
    CO --> TA[Temporal upscaling] --> PO[Depth of field, bloom, exposure] --> F[Rain/snow, tone mapping, grading]
  end
  Launch --> Frame
```

Some decisions shape everything else:

| Decision | Reason |
|---|---|
| **Deferred shading** | Grass, leaves and cloth produce huge overdraw. Lighting runs once per visible pixel |
| **Reverse-Z with an infinite far plane** | One depth range covers a hat 1 m away and mountains kilometres away without flicker |
| **Render small, reconstruct large** | The scene is rendered at roughly 60 % of the output size per axis, and temporal accumulation restores the detail |
| **Stateless effects** | Grass, rain, snow, splashes and drifting leaves are functions of position and time. There is nothing to simulate or store |
| **One place for layouts** | Uniform blocks and vertex formats are declared once, in `src/shaders/common.glsl`. TypeScript reads the block offsets from there, so both sides always agree |

The shaders are GLSL files in `src/shaders/`. Each holds shared code and entry points marked `#pragma kernel|vertex|fragment <name>`; `src/render/shaders.ts` gives each program only the shared code it uses, and they compile while the page loads. A *kernel* is a full-screen pass that writes one or more render targets: WebGL has no compute shaders.

---

## 2. Building the world

Nothing is downloaded but the code (under 1 MB). Building the world takes about two seconds on a laptop, including compiling the shaders. The character's body is built in a worker meanwhile.

**Terrain** (`worldgen.glsl`). A GPU pass writes a 2048² heightfield covering 4 × 4 km: ridged noise for the mountains, a carved basin for the lake, and gullies that follow the slope to imitate erosion. The heights are read back once. TypeScript then lays a spline path from the meadow to the pagoda and a second pass flattens the ground around it. Physics, camera and shaders all evaluate the same cubic B-spline over this grid, so feet and ground agree.

**Materials.** Twelve PBR materials (soil, path, rock, bark, roof tile, cloth, straw and others) are drawn by GPU passes into texture arrays: colour and height in one, normal, roughness and occlusion in the other. Height lets materials interlock, so pebbles stick out of the soil instead of fading into it.

**Vegetation.** Trees are grown by a recursive branching function and covered with leaf cards from a generated atlas. Each of the ten plant models has three levels of detail. The renderer also photographs each one from eight directions into an *impostor* atlas of colour, normal and occlusion. A distant tree is then two triangles that still react to light, wetness and snow.

**Buildings and placement.** Pagoda, torii gates, lanterns, steps and pier are assembled from bevelled boxes, lathes and tubes. About 22,000 trees and 4,300 rocks are placed by rules: conifers high up, ginkgo and maple groves low down, nothing on the path, and a clear opening view.

---

## 3. One frame, step by step

### 3.1 Sky, clouds and ambient light

| Sky-view table | Cloud panorama |
|---|---|
| ![Sky LUT](img/pass-sky.jpg) | ![Clouds](img/pass-clouds.jpg) |

The sky is physically based, in the style of Hillaire (2020). Transmittance and multiple scattering are precomputed, then each frame integrates Rayleigh, Mie and ozone along view rays into a small table. Sunsets turn red because blue light is scattered away, not because someone picked a gradient.

Clouds are ray-marched through 3D noise with a light march towards the sun at every sample. That is expensive, so the result lives in a 3072 × 768 panorama and only **one sixteenth of its texels** are updated per frame.

The finished sky is projected onto nine spherical-harmonic coefficients. They light everything that is not in direct sun, so shadows are blue at noon and orange at dusk.

### 3.2 Grass

![Grass](img/grass.jpg)

The ground around the camera is divided into tiles. When a tile comes into range, a vertex shader visits each of its cells once and decides from noise, slope, path and tree maps whether a blade grows there; transform feedback writes the result to a buffer, and the tile keeps only the blades that exist. Every frame then draws the tiles in view. Four rings of decreasing density reach 235 m, two more hold pampas grass and spider lilies. Distance fading and snow (which buries most blades) are applied when drawing, so a change of weather needs no new placement.

In the vertex shader every blade is a Bézier curve bent by the wind field. Trees read the same field, so a gust visibly travels across the meadow and into the canopy. Blades also bend away from the wanderer's feet.

### 3.3 Shadows

| The four cascades in the shadow map | Where each cascade is used |
|---|---|
| ![Shadow maps](img/pass-shadowmap.jpg) | ![Cascades](img/pass-cascades.jpg) |

The light is rendered four times at 2048², for ranges up to 9 m (red), 34 m (green), 110 m (blue) and 330 m (yellow). Texel snapping keeps edges still while the camera moves. Lighting first searches for blockers, then widens the filter with their distance: shadows are sharp at the contact point and soften further away.

Two more techniques cover the extremes. Screen-space **contact shadows** handle grass blades, and a **terrain shadow map** stores how high the mountains' shadow reaches over each point of the valley.

### 3.4 G-buffer

All opaque geometry writes surface properties instead of colours.

| | |
|---|---|
| **Albedo**: colour without light ![Albedo](img/pass-albedo.jpg) | **Normals**: surface direction ![Normals](img/pass-normals.jpg) |
| **Material**: red roughness, green translucency, blue metal or glow ![Material](img/pass-material.jpg) | **Depth**: distance, logarithmic for display ![Depth](img/pass-depth.jpg) |
| **Motion**: where each pixel was last frame ![Motion](img/pass-motion.jpg) | **Ambient occlusion**, computed from depth and normals ![Occlusion](img/pass-occlusion.jpg) |

| Target | Format | Content |
|---|---|---|
| 0 | RGBA8 | square root of albedo, baked occlusion |
| 1 | RG16 snorm | octahedral normal |
| 2 | RGBA8 | roughness, translucency, metal or emission, specular scale |
| 3 | RG16 float | motion vector |
| depth | 32-bit float | reverse-Z |

Terrain is a quadtree of 32 × 32 grids (CDLOD) whose vertices morph into the next coarser grid, so detail changes never pop. Tree LODs cross-fade with a dither pattern that the temporal filter later smooths out. Leaves and branches near the lens, or inside a tube from the camera to the wanderer, dither away the same way, so trees never hide the wanderer, even gliding low over a forest.

The motion target matters more than it looks. Wind, skinning and cloth all write their true movement, and that keeps thin moving things sharp in step 3.8.

### 3.5 Lighting

![Lighting](img/pass-lighting.jpg)

One full-screen pass turns the G-buffer into light. For each pixel it adds:

- the key light (sun, moon or lightning) with a GGX specular model and the shadows from 3.3
- **transmission**: leaves, grass and cloth glow when the light is behind them
- ambient light from the sky harmonics, darkened by occlusion with a multi-bounce tint
- sky reflections for smooth surfaces
- up to sixteen nearby lanterns

(The image also contains the water from 3.7, which is drawn into the same target.)

### 3.6 Volumetric fog

![Fog](img/pass-fog.jpg)

The view frustum is divided into 160 × 96 × 64 cells, spaced exponentially up to 420 m. Each cell stores fog density and the light scattered towards the camera, including shadows, which is where the light shafts come from. Cells are jittered and blended with the previous frame, then accumulated front to back. Beyond the volume an analytic haze takes over with the colour of the sky.

### 3.7 Water

![Water](img/water.jpg)

The lake is a flat plane with a detailed shader. Three scrolling layers of a generated wave spectrum give the normal. Reflections are marched through the depth buffer and fall back to the sky where the screen has no answer. Refraction looks up the scene below, absorbs red light first with depth, and adds caustics and shore foam.

### 3.8 Temporal anti-aliasing and upscaling

Each frame is shifted by a different fraction of a pixel. The upscaler moves the previous full-resolution result along the motion vectors, rejects history that no longer fits the local colour range, and blends in the new samples where they land. Over several frames the image collects more detail than any single frame contains. This step also cleans up the deliberate noise of shadows, fog, occlusion and LOD fades.

### 3.9 Post-processing

1. **Depth of field**: a light gather blur, focused on the wanderer
2. **Bloom**: seven downsampled levels, added back with a small weight
3. **Automatic exposure**: adapts over time like an eye, with separate targets for day, twilight, night and snow
4. **Rain and snow** are composited here, after the temporal filter, so fast drops do not smear
5. **AgX tone mapping**, grading, sharpening, slight vignette and dither

![Final frame](img/pass-final.jpg)

---

## 4. Time of day and night

| Dawn 06:45 | Midday 12:00 | Golden hour 16:23 |
|---|---|---|
| ![Dawn](img/time-dawn.jpg) | ![Midday](img/time-midday.jpg) | ![Golden hour](img/time-golden.jpg) |
| **Dusk 17:43** | **Night 04:36** | |
| ![Dusk](img/time-dusk.jpg) | ![Night](img/time-night.jpg) | |

`Environment.swift` turns a clock time into a sun direction, using the real formula for 38° north in early October. The horizon is rotated so that the evening sun stands over the lake.

Night needs very little extra machinery because of one fact: **a full moon stands exactly opposite the sun**. When the sun sets, the moon rises, and the moon direction is simply the negated sun direction. The sky table can therefore integrate both lights at once, and the same shadows, fog shafts, water glitter and cloud lighting work by moonlight.

The moon is much brighter than the real one, or the screen would be black. Stars come from a hash on the faces of a cube, with a noise-based Milky Way, and clouds hide them correctly. Colours lose saturation in the dark, as they do for human eyes.

---

## 5. Weather and lightning

| Windy | Rain | Thunderstorm |
|---|---|---|
| ![Windy](img/weather-windy.jpg) | ![Rain](img/weather-rain.jpg) | ![Thunderstorm](img/weather-thunder.jpg) |
| **Snow** | **Blizzard** | **Lightning** |
| ![Snow](img/weather-snow.jpg) | ![Blizzard](img/weather-blizzard.jpg) | ![Lightning](img/lightning.jpg) |

A weather preset is six numbers: overcast, rain, snow, wind, fog and storm. Changing the weather blends those numbers, so any state can fade into any other. Wetness and snow cover are separate and slower: the ground stays wet after the rain, and snow builds up and melts.

**Falling drops and flakes.** Up to 30,000 instances live in two boxes that wrap around the camera. Their movement is *integrated* over time rather than computed as speed × time. Otherwise a change in wind would make every particle jump.

**Surfaces.** One shared function, `weatherSurface`, modifies the G-buffer of terrain, buildings, trees, impostors and the wanderer. Water darkens porous materials and makes them glossier. Snow settles on whatever faces up, broken up by noise.

| Puddles with ripples | Footprints in the snow |
|---|---|
| ![Puddles](img/puddles.jpg) | ![Footprints](img/footprints.jpg) |

Puddles form where the ground is flat and worn, and expanding rings disturb their reflection. Footprints are the last 48 places where the animation planted a foot.

**Wind** drives grass, trees, leaves, precipitation, the cape and the wanderer's posture from the same values.

**Lightning.** A strike is a line from the clouds to the ground, repeatedly split at displaced midpoints and given branches. It is revealed downwards in 50 ms, then flashes. During the flash the bolt *becomes the key light*, so the whole valley gets real shadows from it. The clouds light up around it as well. Each strike has only two pulses, because rapid strobing is unpleasant and can be dangerous for photosensitive people.

---

## 6. The character

| Front | Back | In a storm | Normals |
|---|---|---|---|
| ![Front](img/hero-front.jpg) | ![Back](img/hero-back.jpg) | ![Storm](img/hero-storm.jpg) | ![Normals](img/hero-normals.jpg) |

### Body
The wanderer is modelled with **signed distance fields**: ellipsoids and cones that melt into each other. *Surface nets* convert each garment into triangles, about 129,000 vertices in total. Skinning weights follow from the distance to each bone. Hat and swords are conventional meshes attached to one bone.

### Garments
The mesh carries shapes only. Lapels, woven crosses, sash pattern, stitching, stubble and eyes are drawn by `hero_fs` per pixel, in the coordinates of the resting pose. Edges stay sharp at any distance and patterns stick to the cloth. The same shader adds wrinkles as a height field that tilts the normal.

### Animation
There are no keyframes. `src/game/hero.ts` computes the pose from speed, turning, acceleration and weather:

- **Feet first.** A gait function gives each foot a path. While it is on the ground it moves back at exactly walking speed, so it does not slide. It follows the slope, rolls over the toe and swings through. When running, the foot carries on back after push-off while the heel folds up towards the hip, the knee drives forward, and the foot reaches past its landing spot and sweeps back to touch down nearly at rest. Contact is short and starts under the body, within the leg's reach: a planted foot out of reach would pull the hips down, and they would spring back up when it lifts. Faster running lengthens the stride more than it quickens the steps
- **Legs** are solved with two-bone inverse kinematics. The hip is lowered if a planted leg could not reach
- **Pelvis and spine** vault over the standing leg when walking, sink when running, and twist against each other
- **Arms** swing against the legs with a lagging forearm. The left hand rests on the sword
- **Head** stays level and looks where the camera looks
- **Reactions**: leaning into acceleration, turns and wind, bowing in rain, and holding the hat in a storm
- **Jumping**: a short crouch, then a ballistic arc. Standing, the knees tuck at the top and the arms rise; running, the legs split into a leap and the arms swing against them. The feet reach for the ground before landing, and the legs absorb the impact in proportion to the fall speed. In the air the cape falls with the body
- **Gliding**: holding jump with room below (1.2 m, here or where the wanderer will be in a moment) opens the cape. The fall settles at 1.7 m/s and the speed at 7.5 m/s; steering grips much better than in a jump. The whole skeleton tips forward about the chest and banks into turns, the arms spread and the cape's front edges are held in the hands, so the cloth simulation stretches it into a wing. In the last 0.9 m it flares upright and the feet come under it. Over deep water the cape always opens and levels out a metre above the surface, so the wanderer skims to the shore instead of landing in the lake. The camera rises and looks down while gliding
- **Rolling**: a forward roll of 0.72 s at 5.2 m/s, turned at once to where the player steers and then hardly steerable. The legs tuck, the spine curls and the arms hug the shins, the hips drop, and the whole curled body turns over once about the middle of the ball, eased in and out. Its lowest joint, and the crown of the hat, are kept just above the ground, so it rolls along its back rather than through the earth. A cape could never follow a full turn in half a second, so during the roll the cloth is carried along with the chest's motion each frame and the simulation only adds the flutter on top
- **The sword**: the katana's hilt and blade have their own bone, which copies the pelvis while sheathed (the blade, following the scabbard's curve, sits inside it). The first press draws it with a cut: the right hand goes to the hilt, pulls the blade out along the scabbard and sweeps on into a rising horizontal cut. Further presses chain a diagonal, a horizontal and a rising cut, each starting as soon as the one before has struck. Every cut is an arc of the hand around the chest through three directions, the blade pointing outwards along the radius with its edge leading; the chest turns after the hand and leans into the cut, the fist is aligned so the fingers point to the edge and the thumb along the blade, and the arm reaches there with the same two-bone IK as the legs. After a few quiet seconds the sword goes back the way it came out. A trail follows the blade during the cut: a Catmull-Rom ribbon through its last positions, fading with age, drawn into the HDR scene scaled by last frame's exposure so it reads the same by day and night, and still faintly visible through the wanderer's own body

### Cape
The cape is a 27 × 26 grid of points simulated with Verlet integration at 240 steps per second. It collides with capsules around body, legs, arms and swords, and wind pushes it according to its angle. A bicubic refinement to 79 × 76 vertices smooths the silhouette, and the shader adds the finest folds.

---

## 7. The camera

The camera sits on a boom behind the right shoulder (`src/game/game.ts`). It must never enter anything solid:

1. The boom is walked outwards in 10 cm steps and tested against terrain, pier, terrace, water, rocks and buildings
2. A small obstruction **lifts** the camera. Looking up from below therefore slides it along the ground
3. A large one **shortens** the boom immediately. It grows back slowly
4. The final position is checked again, including tree trunks and lanterns

The shapes are simplified (spheres for rocks, cylinders for trunks), and grass, leaves and thin gate posts are ignored.

---

## 8. Performance

The page measures its own frame time and lowers the internal resolution when frames take too long. Phones and tablets get a lighter version of everything (all the settings are in `src/quality.ts`): fewer and wider grass blades, smaller textures and shadow maps, a coarser fog volume and terrain grid, distant shadows updated in turns, fog, sky and clouds renewed every fourth frame, and a steady 30 fps. After some seconds of drawing, iOS slows the whole chip to about half speed, so when that happens the page settles at a steady 20 fps with the resolution one step lower, instead of stuttering.

WebGL costs time on the processor for every call, because browsers hand each one to another process. The renderer therefore keeps track of what is bound and skips calls that would change nothing.

`bench.html` measures what each part of the picture costs on the device that opens it, and `test.html?profile` prints the time per pass.

---

## 9. Reproducing the images

`test.html` renders a fixed number of frames and reports timings. Some examples:

```
test.html?view=normals                                   any intermediate result: albedo normals material depth motion occlusion
                                                         lighting fog cascades clouds shadowmap sky
test.html?time=15&weather=thunder&follow=40,-3,2.6       time of day and weather; camera at yaw, pitch, distance behind the wanderer
test.html?time=21&weather=snow&walk=1.75                 walking
test.html?cam=3,2,150,0,-3                               fixed camera: x, height above ground, z, yaw, pitch
test.html?tour=33&frames=200                             a moment of the cinematic tour
&bolt=8                                                  a lightning strike 8 frames before the end
&light  &noclip  &nolinear  &mrt4                        the phone settings, and the paths for weaker devices
```

`tools/scenes.sh <folder>` renders seven fixed scenes through the test page, for comparing pictures before and after a change.

The pagoda is built side by side: each of the four sides draws its own beams, balcony, rails and corner brackets, so where two sides meet at a corner their parts overlap. Overlapping faces in one plane z-fight, flickering between the two as the camera moves. So on odd sides those parts stop short or are 5 mm thinner, keeping their faces inside the even side's. `tools/zfight.ts` checks every building mesh for faces that share a plane.

---

## 10. Where to find things

| File | Content |
|---|---|
| `src/world/world.ts`, `terrain.ts`, `placement.ts` | generation in order, ground, collision; heights and path; where everything goes |
| `src/world/nature.ts`, `buildings.ts`, `mesh.ts` | trees, shrubs, rocks; pagoda, gates, lanterns, pier; procedural models |
| `src/game/environment.ts` | clock, weather, lightning, key light |
| `src/game/body.ts`, `hero.ts`, `cape.ts` | the body from distance fields; movement and posing; cloth |
| `src/game/game.ts`, `src/main.ts`, `src/touch.ts` | camera, controls and cinematic tour; page, menu, input |
| `src/render/renderer.ts` and its parts | the frame in order: sky, fog, shadows, terrain, scenery, grass, character, effects, post |
| `src/render/gl.ts`, `shaders.ts` | WebGL wrapper; assembling the shader programs |
| `src/shaders/worldgen.glsl` | terrain, materials, foliage |
| `src/shaders/atmosphere.glsl` | sky, clouds, stars, moon, ambient light |
| `src/shaders/weather.glsl` | wet and snowy surfaces, rain, snow, lightning |
| `src/shaders/terrain.glsl`, `grass.glsl`, `meshes.glsl`, `trees.glsl` | terrain, grass, meshes, hero, trees, impostors |
| `src/shaders/lighting.glsl` | shadows, occlusion, lighting, fog, composite |
| `src/shaders/water.glsl`, `post.glsl` | lake; upscaling, post-processing, debug views |

### Further reading

- S. Hillaire, *A Scalable and Production Ready Sky and Atmosphere Rendering Technique* (2020)
- F. Strugar, *Continuous Distance-Dependent Level of Detail for Rendering Heightmaps* (2009)
- B. Wronski, *Volumetric Fog* (SIGGRAPH 2014)
- B. Karis, *High Quality Temporal Supersampling* (SIGGRAPH 2014)
- S. Gibson, *Constrained Elastic Surface Nets* (1998)
