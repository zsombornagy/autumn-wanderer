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
10. [Sound](#10-sound)
11. [How the code fits together](#11-how-the-code-fits-together)
12. [Where to find things](#12-where-to-find-things)

Every intermediate image below comes from the renderer itself. In the demo, press **V** to step through them live.

---

## 1. The big picture

```mermaid
flowchart LR
  subgraph Launch["Once, when the page opens"]
    N[Noise textures] --> T[Terrain + erosion] --> P[Path, normals] --> W[Placement of trees, rocks, buildings]
    M[Procedural materials] --> I[Impostor baking]
    R[Trees, rocks, buildings, character meshes] --> I
  end
  subgraph Frame["Every frame"]
    G[Game: input, clock, weather, animation, cloth, camera] --> C[Culling + LOD on the CPU]
    C --> S[Sky, clouds, ambient light]
    S --> GR[Grass for new ground, on the GPU]
    GR --> SH[4 shadow cascades]
    SH --> GB[G-buffer]
    GB --> L[Occlusion, lighting, fog]
    L --> WA[Water] --> CO[Composite + lightning]
    CO --> TA[Temporal upscaling] --> PO[Depth of field, bloom, exposure] --> F[Rain, tone mapping, grading]
  end
  Launch --> Frame
```

Some decisions shape everything else:

| Decision | Reason |
|---|---|
| **Deferred shading** | Grass, leaves and cloth produce huge overdraw. Lighting runs once per visible pixel |
| **Reverse-Z with an infinite far plane** | One depth range covers a hat 1 m away and mountains kilometres away without flicker |
| **Render small, reconstruct large** | The scene is rendered at roughly 60 % of the output size per axis, and temporal accumulation restores the detail |
| **Stateless effects** | Grass, rain, splashes and drifting leaves are functions of position and time. There is nothing to simulate or store |
| **One place for layouts** | Uniform blocks and vertex formats are declared once, in `src/shaders/common.glsl`. TypeScript reads the block offsets from there, so both sides always agree |

The shaders are GLSL files in `src/shaders/`. Each holds shared code and entry points marked `#pragma kernel|vertex|fragment <name>`; `src/render/shaders.ts` gives each program only the shared code it uses, and they compile while the page loads. A *kernel* is a full-screen pass that writes one or more render targets: WebGL has no compute shaders.

---

## 2. Building the world

Nothing is downloaded but the code (under 1 MB). Building the world takes a few seconds, including compiling the shaders. The character's body is built in a worker meanwhile, and so are the buildings (`builders.ts`): each is made from its seed alone and needs to know nothing of the land, so up to four workers start on them when the page opens, the pagoda first, and also make their simpler versions for the distance and for shadows.

**Terrain** (`worldgen.glsl`). A GPU pass writes a 2048² heightfield covering 4 × 4 km: ridged noise for the mountains, with broken rocky relief that grows with altitude (without it their faces would be flat planes between straight creases), a carved basin for the lake, and gullies that follow the slope to imitate erosion. The heights are read back once. TypeScript then lays a spline path from the meadow to the pagoda and a second pass flattens the ground around it. Physics, camera and shaders all evaluate the same cubic B-spline over this grid, so feet and ground agree.

**Materials.** Fifteen PBR materials (soil, path, rock, bark, roof tile, cloth, straw, plaster and others) are drawn by GPU passes into texture arrays: colour and height in one, normal, roughness and occlusion in the other. Height lets materials interlock, so pebbles stick out of the soil instead of fading into it. Nothing built is laid perfectly: the dressed stone breaks its courses unevenly, some stones stand proud or are sunk, chipped or cracked across; the lime plaster shows trowel sweeps, damp and hairline cracks; the stone steps on the path are each a few stones of their own lengths, placed turned and settled differently.

**Vegetation.** Trees are grown by a recursive branching function and covered with leaf cards from a generated atlas. The cedars have bare trunks and carry their needles in clumps of drooping sprays, painted twig by twig; young cedars and maples, tall bushes and shrubs grow in their shade. Each of the fourteen plant models has three levels of detail. The renderer also photographs each one from eight directions into an *impostor* atlas of colour, normal and occlusion. A distant tree is then two triangles that still react to light and wetness.

**Buildings and placement.** Pagoda, torii gates, lanterns, steps and pier are assembled from bevelled boxes, lathes and tubes. The pagoda's ground storey is a hall with its doors open, a dais round the heart pillar and a Buddha facing the door. Stairs climb from it through every storey above (`pagodaStoreys` in `buildings.ts`): one straight, steep flight along a side wall, left and right in turn, open at the sides (rails only got in the way). Going up it, steps get shorter and land further forward (`climb`, the slope ahead), and the hips follow the middle of the two feet rather than the lower one, eased, so they do not drop a tread or two with every step. Each tread is its own board: its own tone, a little skew, a few worn pale. Each storey's floor is open over most of the stair below, the hall's over all but the foot, so a camera following up it never meets the edge of the floor above. The body walks up a ramp (a sloped floor `Box`) while the feet find the treads (floors marked `tread`, which only the feet see; the ramp is marked `ramp`, which they do not), so the feet stand on the steps and the body still rises smoothly. Its windows are two things on the two faces of a solid wall: outside a glowing panel behind bars (`LATTICE`), inside paper behind a lattice, marked `DAYLIT`, which glows with the day and is plain paper at night. The hall has no ceiling, only tie beams, so its stair rises in the open to the first storey's floor. Every storey's floor is open over the top of the stair coming up from below, with no balustrade round it (it stood in the air, in the way of the walk up), and each storey has its furnishings (`furnish`); and its balcony is a floor too, behind a railing low enough to jump. The roofs are floors as well, so a glide can end on one; like every building it is described as `Parts` (`parts.ts`): its walls, floors (wood, or stone underfoot), room and lamps. About 22,000 trees and 4,300 rocks are placed by rules: conifers high up, ginkgo and maple groves low down, nothing on the path, and a clear opening view. There are only fourteen plant shapes, so the tree shaders make each tree its own from where it stands (`treeShape`, `leafTint` in `trees.glsl`): taller and slimmer or squatter and wider (its mesh, shadow and impostor alike), and its leaves not all turned at once: green in patches and low down on some trees, warmer in others, each cluster lighter or darker. Impostors take the average colour. Maples are crimson, scarlet, orange, bronze or still yellow. Paper streamers (`shide`) and door curtains (`curtain`) are marked `FLUTTER`: the vertex shader pushes them downwind and flaps them across it, more the lower they hang (their uv.y is how far below their fixing). Walking off an edge starts a fall, as a jump does, so a glide can open on the way down.

**The village** (`village.ts`). Farmhouses, a shrine hall, wayside shrines, jizō, temple ruins, gateways and dry gardens are each a *plan*: one mesh, drawn instanced like the other props, plus what the game needs to know in the building's own frame. That is walls to bump into (boxes with a height range, so the wanderer walks under eaves and steps over a fallen beam), floors to stand on (the tops of boxes, so steps and raised floors just work), rooms, lamps and rocks. Sites are chosen right after the path is laid and before the terrain's final pass: a list says roughly where along the path each building is wanted, and a search nearby finds ground flat enough at the height the path will leave it. A few more ruins and shrines are scattered off the path in the hills. Each site becomes a pad that the final pass levels and clears of grass, and trees, shrubs, rocks and lanterns keep out of its yard.

**The farmhouses** (`homestead.ts`). The thatch is one uneven surface per side: its thickness comes from noise and from a sawtooth down the slope, so it lies in overlapping courses, and its normals come from that shape. Thousands of single wisps of straw stick out along the eaves and gables, and here and there from the courses. Below are the battens and round rafters. The older ones have a sunken ridge, more moss and a mend in newer straw. Each house is a line in `HOMES` (`village.ts`): the roof, the side the lantern hangs on, the rack in front (washing, rice, radishes, nets), what leans on either side wall (firewood, bales, jars), the front corner, the eave, the curtain's dye. Each piece is a small function with a seed, the large ones with boxes to bump into; a house takes about 20 ms to build, so every one is its own mesh. The way trodden to the path is a row of small pads that wear off the grass but level nothing.

**Weather and wear** (`shadeMesh` in `meshes.glsl`). Wood flagged `PAINTED` is worn per pixel: the paint pales in patches, rain leaves dark runs down it, dirt gathers at its foot, and it flakes off along the grain to grey wood, most near the ground and on top. Under a roof there is far less of it (`shelter()`). Plaster gets rain streaks and a splashed foot, roof tiles differ one by one, posts in the lake have a wet green band. On cut stone, moss starts in the joints and cracks and creeps out where a noise says it is damp; `TRODDEN` stone, such as the steps, keeps it to the ends, away from the feet. The steps themselves are rounded at the edges and hollowed in the middle.

**Statues, cloth and household things.** The Buddha and the jizō are sculptures: distance fields for the body, the folds of the robe, the face, even the rows of curls, turned into a mesh by surface nets (`sculpt` in `statue.ts`), with gold rubbed bright on the ridges and dark lacquer in the hollows. Washing and curtains are cloth that was really hung: a small simulation lets each piece settle over its pole while the house is built (`drape.ts`). Buckets are made of staves and hoops, baskets are woven, a chest has its drawers and handles (`props.ts`, `furniture.ts`). Dirt gathers on plaster where it meets a timber (`grime()` in `mesh.ts`).

**Indoors.** The nearest eight rooms go to the shaders as boxes. Inside one, rain is not drawn, surfaces stay dry, and sky light fades from the open front towards the back wall, so a house is dim by day, darker towards its corners, and lit by its hearth and paper lamp at night. A surface asks a little in front of itself which side it is on, so a wall is indoors on its inner face only. The sun's shadows already come from the roof.

**People** (`people.ts`). Fifteen people walk stretches of the path, most of them in the village. They are the same `Character` as the wanderer (`character.ts`, animated by `pose.ts`) without the cloak, and are drawn from the same skinned mesh, simplified, with or without the hat. Their clothes and faces are uniforms of the garment shader, so each wears its own colours and has a face of their own (see *Faces* below). They keep to their side of the path, step round whoever is in their way (the camera too, when it is down among them) at a walking pace or wait (never creeping: at a crawl their feet would slide), turn back at the ends of their stretch, and sometimes stop at a shrine and bow. Far from the camera only their positions are kept up. Should the camera still come within a hand's breadth of one, they dither away (`seenFrom`) rather than fill the screen with the inside of a head.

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

The ground around the camera is divided into tiles. When a tile comes into range, a vertex shader visits each of its cells once and decides from noise, slope, path and tree maps whether a blade grows there; transform feedback writes the result to a buffer, and the tile keeps only the blades that exist. Every frame then draws the tiles in view. Four rings of decreasing density reach 235 m, four more hold pampas grass, spider lilies, ferns and broad-leaved weeds. Lilies grow in clumps a couple of metres across along the path and in the groves, with strays between, and no two are alike: each has its own head size, petal count, nod and colour, crimson to scarlet, some fading, now and then a white one. Distance fading and wetness are applied when drawing, so a change of weather needs no new placement. No ring may show its edge, which would be a circle travelling with the wanderer: each ring thins out on the way to its outer end until it is as sparse, and its blades as wide, as the next one, and there the two are exchanged blade by blade, each at a distance of its own.

Pampas, ferns and weeds are plants of several stems: a block of cells shares one root, and each cell is a stem of it (`plantRoot` in `grass.glsl`). A pampas tussock has arching leaves all round and a few heads out of the middle; a head is up to sixteen separate silky strands that nod to one side, drawn in the fragment shader with dithered edges so light comes through, narrow and reddish when young, silver when open, a few grey threads when spent. Each plant grows where it would: ferns in colonies in the shade of the trees, weeds along the path and on worn ground. The meadow itself has patches (`meadowPatches` in `terrain.glsl`) where it lies flat, all one way, or is dead and straw-coloured, or is worn to the soil, and it thins under the trees, where the fallen leaves show. The terrain shader uses the same functions, so near and far agree.

![The forest floor](img/undergrowth.jpg)

Round the foot of every trunk roots run out into the ground (`roots` in `nature.ts`), and branches brought down by the wind lie under the trees near the path (`makeBranch`, placed in `placement.ts`).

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
- ambient light from the sky harmonics, darkened by occlusion with a multi-bounce tint (the horizon a few samples find in each direction sinks again when those beyond find less, so small things hanging before a wall do not make it boil), and by the canopy: under dense trees (the shade map that placement paints) little sky gets through, so the forest floor and trunks are dark and the sun through gaps stands out
- **skin** is told apart by its specular scale: light wraps a little past the terminator with a red edge, and backlight glows red
- sky reflections for smooth surfaces
- up to 32 lamps, each lighting a wide pool (its falloff is soft close to the flame, so it can reach far without burning out near it), chosen for what they add to the view (in view, bright, close) and faded in and out as the choice changes, so far lanterns light the path too. They burn brighter at night than at dusk, those in rooms dimmer by day, and the lamp that lights a point the most casts a short shadow there, traced on the screen, so grass, posts and feet stand in its light

(The image also contains the water from 3.7, which is drawn into the same target.)

### 3.6 Volumetric fog

![Fog](img/pass-fog.jpg)

The view frustum is divided into 160 × 96 × 64 cells, spaced exponentially up to 420 m. The air within some 50 m of the camera is kept thinner, so near things stay crisp while the distance keeps its haze. Each cell stores fog density and the light scattered towards the camera, including shadows, which is where the light shafts come from. Cells are jittered and blended with the previous frame, then accumulated front to back. Beyond the volume an analytic haze takes over (under a closed cloud deck with the light of the clouds over the horizon, `deckLight`, so that far mountains in the rain are never brighter than the sky behind them) with the colour of the sky, thick enough that ridges fade in layers with distance and the far mountains turn blue and pale, which is most of what makes the valley read as large. When the sun is low a thin haze near the ground catches it and glows towards it. At night fog gathers on the ground, and lamps light more of it, so they stand in halos. A faint haze hangs under dense canopy, so sun through the gaps shows as shafts. Around sunrise a thicker mist lies in the valley, a layer some 16 m deep that drifts with the wind; it is gone by the time a walk starts, and a little comes back at dusk.

Mist lies in banks on the lake and the low ground, thickest around sunrise. Beyond the volume the same banks go on as a sum along the view ray over the low ground (`farMist` in `lighting.glsl`), so hills and treetops stand out of them. At night the air near the ground is damp in drifting wisps that only the lamps show.

### 3.7 Water

![Water](img/water.jpg)

The lake is a flat plane with a detailed shader. Three scrolling layers of a generated wave spectrum give the normal. Reflections are marched through the depth buffer and fall back to the sky where the screen has no answer. Refraction looks up the scene below, absorbs red light first with depth, and adds caustics and shore foam.

### 3.8 Temporal anti-aliasing and upscaling

Each frame is shifted by a different fraction of a pixel. The upscaler moves the previous full-resolution result along the motion vectors, rejects history that no longer fits the local colour range, and blends in the new samples where they land. Over several frames the image collects more detail than any single frame contains. This step also cleans up the deliberate noise of shadows, fog, occlusion and LOD fades.

### 3.9 Post-processing

1. **Depth of field**: a light gather blur, focused on the wanderer
2. **Bloom**: seven downsampled levels, added back with a small weight. Looking into the sun adds **veiling glare**, a broad warm glow around it that washes over whatever stands against it; a few samples of the picture where the sun is say how much of it shows, so trees and hills in front of it dim the glow
3. **Automatic exposure**: adapts over time like an eye, with separate targets for day, twilight and night. The night is kept dark, and its shadows go deeper still in the grade, so a lantern's pool of light stands out, and warm, lit colours are spared the night's loss of colour
4. **Rain** is composited here, after the temporal filter, so fast drops do not smear
5. **AgX tone mapping** and a filmic grade: deeper darks and brighter lights around the middle, colour fullest in the middle and the shadows and least where it is full already, greens turned away from olive, cool shadows always and warm golden lights when the sun is low. How strong each of these is can be turned with K (`src/render/look.ts`). Then sharpening, a slight vignette and dither

![Final frame](img/pass-final.jpg)

---

## 4. Time of day and night

| Dawn 06:45 | Midday 12:00 | Golden hour 16:23 |
|---|---|---|
| ![Dawn](img/time-dawn.jpg) | ![Midday](img/time-midday.jpg) | ![Golden hour](img/time-golden.jpg) |
| **Dusk 17:43** | **Night 04:36** | |
| ![Dusk](img/time-dusk.jpg) | ![Night](img/time-night.jpg) | |

`environment.ts` turns a clock time into a sun direction, using the real formula for 38° north in early October. The horizon is rotated so that the evening sun stands over the lake.

Night needs very little extra machinery because of one fact: **a full moon stands exactly opposite the sun**. When the sun sets, the moon rises, and the moon direction is simply the negated sun direction. The sky table can therefore integrate both lights at once, and the same shadows, fog shafts, water glitter and cloud lighting work by moonlight.

The moon is much brighter than the real one, or the screen would be black. Stars come from a hash on the faces of a cube, with a noise-based Milky Way, and clouds hide them correctly. Exposure lets night stay night, and colours lose most of their saturation in the dark, as they do for human eyes: moonlight reads blue-grey, and lanterns keep their warmth. At night a faint cool light falls everywhere, even under storm clouds and in the forest, so the land is never black. The eye adapts strongly at night, so two things keep the land from looking darker than the sky: moonlight filters partly through the canopy, with softer occlusion (not indoors), and the visible night sky is drawn darker than the light it sheds. The eye adapts over seconds; only a cut (a teleport, a tour shot) resets it at once, not a change of window size.

---

## 5. Weather and lightning

| Windy | Rain | Thunderstorm |
|---|---|---|
| ![Windy](img/weather-windy.jpg) | ![Rain](img/weather-rain.jpg) | ![Thunderstorm](img/weather-thunder.jpg) |
| **Lightning** | | |
| ![Lightning](img/lightning.jpg) | | |

A weather preset is five numbers: overcast, rain, wind, fog and storm. Changing the weather blends those numbers, so any state can fade into any other. Wetness is separate and slower: the ground stays wet after the rain. The valley is an autumn one: the four weathers are clear, windy, rain and thunderstorm, and only the highest peaks carry snow.

**The weather changes by itself.** Every one to two minutes the environment picks the next weather from a small table of likely successors: clear turns windy or rainy, rain clears or builds into a storm, a storm passes sooner than the others and usually leaves rain behind. These changes blend over half a minute, the ones asked for with R in a couple of seconds.

**The clock runs.** A walk starts at half past eight in the morning. A day lasts ten minutes, and the night goes by twice as fast as the day, so it is about seven minutes of daylight and three of night. Nothing is baked: the sky tables, the terrain's shadow heights and the shadow maps already follow the sun every frame, so a moving sun costs nothing extra. P stops the clock; the tour sets its own times.

**Falling drops and flakes.** Up to 30,000 instances live in two boxes that wrap around the camera. Their movement is *integrated* over time rather than computed as speed × time. Otherwise a change in wind would make every particle jump.

**Surfaces.** One shared function, `weatherSurface`, modifies the G-buffer of terrain, buildings, trees, impostors and the wanderer. Water darkens porous materials and makes them glossier. 

![Puddles with ripples](img/puddles.jpg)

Puddles form where the ground is flat and worn, and expanding rings disturb their reflection. Wet ground looks for what it mirrors with a short march over the depth of the screen, so people, trees and lamps stand upside down in it; where it finds nothing, it mirrors the sky. Wet grass stays dull.

**Wind** drives grass, trees, leaves, precipitation, the open cloak and the wanderer's posture from the same values.

**Lightning.** A strike is a line from the clouds to the ground, repeatedly split at displaced midpoints and given branches. It is revealed downwards in 50 ms, then flashes. During the flash the bolt *becomes the key light*, so the whole valley gets real shadows from it. The clouds light up around it as well. Each strike has only two pulses, because rapid strobing is unpleasant and can be dangerous for photosensitive people.

---

## 6. The character

| Front | Back | In a storm | Normals |
|---|---|---|---|
| ![Front](img/hero-front.jpg) | ![Back](img/hero-back.jpg) | ![Storm](img/hero-storm.jpg) | ![Normals](img/hero-normals.jpg) |

### Body
The wanderer is modelled with **signed distance fields**: ellipsoids and cones that melt into each other. *Surface nets* convert each garment into triangles, about 129,000 vertices in total. Skinning weights follow from the distance to each bone. The hat is a conventional mesh attached to one bone.

### Garments
The mesh carries shapes only. Lapels, woven crosses, sash pattern, stitching, stubble and eyes are drawn by `hero_fs` per pixel, in the coordinates of the resting pose. Edges stay sharp at any distance and patterns stick to the cloth. The same shader adds wrinkles as a height field that tilts the normal.

### Faces
The head is one surface-net mesh for everyone; a `Face` (`people.ts`) makes it someone. The faces are simple on purpose. Built as close to real as code-placed shapes allow (lids, lips, nostrils, wrinkles, hollows) they came near enough to a real face to look wrong in every detail, so now the head is a few broad, soft forms: a round skull, cheeks, the mouth's curve over the teeth, a chin, a small soft nose, a gentle brow, ears and a neck. `paintHead` in `hero_fs` paints it like a picture rather than a photograph: an even warm skin with colour in the cheeks, eyes as almond shapes with a large brown iris and a clear light in it, brows as soft strokes, a short mouth, and stubble, a moustache and chin tuft or a beard, and a hairline that comes down to sideburns, or a centre parting, or a shaved head. Skin is still lit as skin: light wraps a little past where the surface turns from the sun, and seen against the light it glows red. `skin_vs` reshapes the head a little in the rest pose (jaw, nose, cheeks, chin), and the painting moves with it. Each villager draws age, complexion, hair, beard, brows and eye size at random; monks are shaved, women beardless, and the old go grey. Most wear the straw hat on the road, monks too, so faces are mostly seen in its shade. `test.html?who=3&face=1.6,0,11&still&bare` looks one in the face (the angle turns the camera around the head), and `node tools/faces.ts` puts all fifteen side by side, each from the front and from three-quarters:

![Every villager's face, from the front and from three-quarters](img/faces.jpg)

### Animation
There are no keyframes. `src/game/character.ts` moves the character (walking, jumping, gliding, rolling); `src/game/pose.ts` computes its pose from speed, turning, acceleration and weather, and `motion.ts` holds the numbers both share:

- **Feet first.** A gait function gives each foot a path. While it is on the ground it moves back at exactly walking speed, so it does not slide. It follows the slope, rolls over the toe and swings through. When running, the foot carries on back after push-off while the heel folds up towards the hip, the knee drives forward, and the foot reaches past its landing spot and sweeps back to touch down nearly at rest. Contact is short and starts under the body, within the leg's reach: a planted foot out of reach would pull the hips down, and they would spring back up when it lifts. Faster running lengthens the stride more than it quickens the steps
- **Legs** are solved with two-bone inverse kinematics. The hip is lowered if a planted leg could not reach
- **Pelvis and spine** vault over the standing leg when walking, sink when running, and twist against each other. Walking, the leg is nearly straight over the planted foot, so the body rides about 4 cm higher between steps than at the heel strike, as a real walker does; a body held low on bent knees all the time read as a crouch. The body is also not carried at an even speed: it is quickest between steps and slowest over the planted foot, about 10 % either way
- **Arms** swing against the legs with a lagging forearm; walking, the hands hang close by the thighs, elbows nearly straight. In a gale the right hand holds the hat: `onBrim()` in `pose.ts` works out the grip from the brim itself, fingers over the straw and thumb under it (this hand has joints for both), and the arm turns at the elbow so that the wrist is bent but never wrung. Villagers without a hat keep their hands down
- **Head** stays nearly level, steadied against the shoulders' twist but leaning a little with the body, and looks where the camera looks
- **Unhurried steps**: a walk at 2.1 m/s takes about 150 steps a minute, and the swinging foot slows evenly to the ground instead of stopping just above it. The stride drifts a few per cent longer and shorter, the steps slower or quicker with it, so the speed stays the same
- **No two steps alike**: the swing of hips, shoulders and arms wanders a little from step to step, and now and then a walker glances aside. The villagers each start at their own point in these slow rhythms, so they are never in step
- **Reactions**: leaning into acceleration, turns and wind, bowing in rain, and holding the hat in a storm
- **Jumping**: a short crouch, then a ballistic arc. Standing, the knees tuck at the top and the arms rise; running, the legs split into a leap and the arms swing against them. The feet reach for the ground before landing, and the legs absorb the impact in proportion to the fall speed
- **Gliding**: holding jump with room below (1.2 m, here or where the wanderer will be in a moment) opens the cloak. The fall settles at 1.7 m/s and the speed at 7.5 m/s; steering grips much better than in a jump. The whole skeleton tips forward about the chest and banks into turns, the arms spread and the cloak's front edges are held in the hands, so the cloth simulation stretches it into a wing. In the last 0.9 m it flares upright and the feet come under it. Over deep water the cloak always opens and levels out a metre above the surface, so the wanderer skims to the shore instead of landing in the lake. The camera rises and looks down while gliding
- **Rolling**: a forward roll of 0.72 s at 5.2 m/s, turned at once to where the player steers and then hardly steerable. The legs tuck, the spine curls and the arms hug the shins, the hips drop, and the whole curled body turns over once about the middle of the ball, eased in and out. Its lowest joint, and the crown of the hat, are kept just above the ground, so it rolls along its back rather than through the earth. The cloak is rolled up on the back and simply turns with it

### Cloak
On the ground the cloak is rolled up and tied aslant across the back, over the right shoulder and under the left arm (`src/game/bundle.ts`): nothing on it hangs or swings, and nothing is simulated. The roll is built once, as tubes along a loop drawn taut round the outline of the jacket (measured by `tools/girth.ts`), with the winding of the cloth, three cords and a knot on the chest, and follows the chest and the waist. Under the arm it is only a thin twisted end, so that the arm can swing.

For a glide it opens. While the wanderer is in the air the cloth already falls into shape, unseen and gathered behind the arms, and as the arms spread (`open`) it leaves the roll, the collar first and the hem last, while the roll shrinks away (`#unroll`). Landing, it goes back the same way.

The open cloak is a 27 × 26 grid of points simulated with Verlet integration at 240 steps per second. It collides with capsules around body, legs and arms, and wind pushes it according to its angle. A bicubic refinement to 79 × 76 vertices smooths the silhouette, and the shader adds the finest folds.

- **The folds are sewn in.** The rest shape has pleats of uneven width and depth that start under the rope at the shoulders and lean as they run down (`pleat`), so the springs keep the cloth folding there rather than hanging as a smooth bell
- **It folds round, never flat.** Points a few columns or rows apart keep at least 80 % of the distance they were sewn at (`SPANS`), 90 % over the shoulders. Two layers pressed together only touch at the points of the grid, so in a fast turn one could slip between the points of the other and lie through it from then on; cloth that cannot fold flat does not get there. `tools/capesim.ts` counts the threads that pierce the cloth in different glides, and how often the cloth lies over an arm
- **Steps of one length.** The cloth's stiffness depends on the length of a step, so it trembles when frames come unevenly and the steps change with them. Every step is therefore 1/240 s; what a frame is longer or shorter than its steps, the whole cloak is carried along with the wanderer, which the cloth does not feel. The body and the hands move through the frame with the steps (`tools/capeshake.ts` measures the trembling)
- **The hem is weighted.** The last three rows count as heavier: the wind and their neighbours move them less, so the cloak streams instead of flying out flat. The hem itself is worn and torn, cut out per pixel
- **Cord and rope** (`#trim`) are tubes laid along points of the refined cloth every frame: a cord down the front edges gives the cloth a thickness, two twisted strands run over the shoulders and hang across the chest with a knot. They follow the cloth exactly and cost no simulation
- **Seams and stitches** are drawn per pixel by `cloth_fs`

What the wanderer carries on the sash (a bag and a coil of rope, `carried()` in `body.ts`) is the last part of the body's index buffer, which the villagers leave out.

---

## 7. The camera

The camera sits on a boom behind the right shoulder (`src/game/camera.ts`). It must never enter anything solid, and it must not jump about while keeping out of it (`src/world/collision.ts` answers):

1. **A sphere cast.** `Collision.gap()` is the distance from a point to the nearest wall, rock or floor overhead; `cast()` sphere-traces along the boom with it. The distance it finds changes smoothly as the view turns or the wanderer walks along a wall, instead of in 10 cm notches. Thin columns, trunks, small lanterns, railings and furniture are left out: they may pass in front, which is better than the camera dodging round each one. A sphere that starts closer than its radius to a wall shrinks to fit, so a head held close to a wall keeps the camera beside it rather than in front of it
2. **Warning.** Two more casts, turned 17° either side of the boom, see a corner before the boom swings onto it. The boom eases in towards them at up to 6 m/s, never further than the hard cast allows, and grows back out at 1.5 m/s at most (the player's own zoom is eased separately, as fast out as in)
3. **Ground** (terrain, decks, any floor no higher than a step below the head) **lifts** the camera, so looking up from below slides it along the ground; land that rises too steeply behind shortens the boom
4. **Indoors or on a balcony** (`hero.cramped`), the boom is 2.1 m and the camera chooses: right shoulder, left, behind the head, raised as far as the floor overhead allows, or a little lowered; raising or lowering is a last resort, as it swings the view. It takes whichever reaches furthest back and still sees the wanderer, keeps its choice unless another is clearly better, and eases between them. Raised or lowered, it tilts to keep looking at the head
5. Pressed close, the wanderer dithers away rather than fill the view (`seenFrom`)

`tools/camsim.ts` walks the wanderer up every stair of the pagoda and in circles on every storey (or, with `valley`, about a whole valley) without drawing anything, and reports the largest jump the camera makes in a frame beyond the wanderer's own move.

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
test.html?time=21&weather=windy&walk=1.75                walking
test.html?cam=3,2,150,0,-3                               fixed camera: x, height above ground, z, yaw, pitch
test.html?tour=33&frames=200                             a moment of the cinematic tour
&bolt=8                                                  a lightning strike 8 frames before the end
&light  &noclip  &nolinear  &mrt4                        the phone settings, and the paths for weaker devices
```

`tools/scenes.sh <folder>` renders seven fixed scenes through the test page, for comparing pictures before and after a change. `tools/shots.ts` renders every picture in these documents, the ones on this page included, from one table, so they can be made again after a change.

The pagoda is built side by side: each of the four sides draws its own beams, balcony, rails and corner brackets, so where two sides meet at a corner their parts overlap. Overlapping faces in one plane z-fight, flickering between the two as the camera moves. So on odd sides those parts stop short or are 5 mm thinner, keeping their faces inside the even side's. `tools/zfight.ts` checks every building mesh for faces that share a plane.

---

## 10. Sound

There are no recordings: `src/audio/synth.ts` makes every sound from three noise buffers (white, pink, brown, generated at start-up) and oscillators, through Web Audio filters and envelopes. `src/audio/soundscape.ts` decides what plays, every frame, from the game's state.

- **Beds** are looping noise through a filter, steered continuously: wind (level and brightness with the wind's strength and gusts, a whistle in storms), leaves (a breath of wind now and then, silent between), rain, rain on a roof, the lake. While the wanderer is indoors (`hero.indoors`; not the camera, which swings out through the walls as the view turns) the outdoor beds are muffled and the rain moves onto the roof
- **Events** are one-shots placed in space by `spot()`: quieter with distance and panned by direction. A footstep plays when a foot comes down (`Character.planted`), its recipe chosen by what is underfoot (`World.footing`: grass, path, wood, stone or water; wading, and wet ground more faintly, is a plunge whose pitch falls and a few bubbles, all kept below about 1200 Hz because bright noise at every step is tiring); a landing plays a thud. Thunder starts when the strike's sound would arrive, at 343 m/s but kept to under a second, so that sound and flash plainly belong together. Close, it tears (a rattle of clicks, fast then slower, as sound arrives from the nearest stretch of the channel) and booms; then, near or far, it rolls for five to ten seconds: an envelope of several overlapping swells, one for each stretch of the channel at its own distance, times an irregular flutter, over lowpassed noise that darkens with distance and time. Strikes come seven to sixteen seconds apart, so one rumble ends before the next flash
- **Birds** are whistled notes, quick glides in pitch, in four kinds of call, by day and most at dawn, fainter the further off; **crickets** are tones pulsed at 27–38 Hz, gated into chirps, at night

Every part goes to the master volume through a gain of its own with a meter on it. The **sound check** (B, `panel.ts`) lists them, lights those being heard, and turns each down or off or plays it alone; it changes nothing for good, a reload brings the mix back.

Browsers allow sound only after a click, so it starts with Walk or the tour; M mutes it (remembered), the menu lowers it, a hidden page stops it. `test.html?audio=10` renders the soundscape offline and draws its spectrogram, which is how the mix was balanced.

---

## 11. How the code fits together

The code is split four ways, and the dependencies point one way: **game** uses **world** and **render**; **render** and **audio** read **world** and the game's state; **world** depends on none of them and never touches the GPU. The land's heights are made on the GPU by `render/assets.ts`, read back, and handed to `World.build()`, so a whole valley can also be built in a test from any height field.

```mermaid
flowchart LR
    M[main.ts: page, keys, touch] --> G[game/game.ts]
    G --> E[environment.ts: clock, weather]
    G --> C[character.ts + pose.ts: the wanderer]
    G --> P[people.ts: the walkers]
    G --> CR[camera.ts] & T[tour.ts] & I[input.ts]
    C & P & CR --> CO[world/collision.ts]
    P --> PA[world/path.ts]
    G --> R[render/renderer.ts]
    R --> A[render/assets.ts: the world on the GPU]
    A --> W[world/world.ts: buildings, trees, placement, lamps, rooms]
    W --> CO & PA
    M --> S[audio/soundscape.ts] --> SY[audio/synth.ts]
```

**One frame** (`main.ts` calls `game.update(dt)`, `sound.update(dt, game)`, then `renderer.render(camera, dt)`):

1. The environment advances the clock and the weather, and works out the key light
2. The player's held actions become a wanted velocity (`input.ts: steer`), the wanderer moves and is posed, and the camera follows. During the tour, `tour.ts` drives both instead
3. The people walk; nobody walks through anybody
4. The soundscape steers its beds (wind, rain, water, crickets) towards the weather and the place, and plays what happened: footsteps for feet that came down, thunder for a new strike
5. The renderer reads the positions, bones, cape and environment, culls, and draws the frame

**Building on it:**

- *A new kind of building*: write a `make…()` in `village.ts` that returns its `Parts` (`parts.ts`: mesh, walls, floors, rooms, lamps and rocks in its own frame, +z towards the path), add it to `PLANS` with its radius, and ask for it in `WANTED`. Walking, the camera, rain shelter, lighting and the sound of footsteps follow from the data
- *Something to stand on*: a floor `Box` in a building's `Parts` (with `slope` for a ramp that falls towards +z, `q` to turn it a quarter turn at a time, or `turnedSides()` for the same ramp on all four sides, as a roof; `stone()` for stone underfoot). The ground is the highest floor no more than a step (`STEP_UP`) above the feet, so floors stacked above each other, as the pagoda's storeys are, all work; a floor higher than that is in the way like a wall (the side of a terrace), and the underside of the one overhead stops a jump (`Collision.ceiling`); the pagoda and the pier are built this way too, and `World.build()` registers them all
- *A new action*: add it to `Action` in `input.ts`, map a key to it in `main.ts`, and handle it in `Game.press`
- *A new weather*: a line in `WEATHER` and a row and column in `NEXT` (how likely each weather follows another)
- *Another character*: `new Character(world.collision)` gets the full walk, jump, glide and roll; give it a wanted velocity every frame, as `people.ts` does
- *A sound*: a recipe in `synth.ts` that plays into a node at a time, and a line in `Soundscape.update()` that decides when; `spot(position)` gives it distance and direction. `test.html?audio=10&only=…` draws its spectrogram

**Tests.** `npm test` runs the tests in `tests/` on Node, with no browser: maths, the path, collision (floors, ramps, walls, posts), the character (walking speed, jumping, rolling, walls), the clock and weather, the building plans and site selection, a whole World built on a plain (footing, indoors), and every shader entry point being assembled. `npm run format` lays the code out with Prettier; CI checks it. Rendering is checked by pictures: `tools/scenes.sh` renders fixed scenes to compare before and after a change.

---

## 12. Where to find things

| File | Content |
|---|---|
| `src/world/world.ts`, `terrain.ts`, `placement.ts` | the valley as data, built in order; heights and the path's course; where everything goes |
| `src/world/path.ts`, `collision.ts`, `grid.ts` | the path (length, closest point, walking along it); ground, walls, floors, posts (rocks are domes: a jump clears them), camera obstacles and the camera's sphere cast; spatial grid |
| `src/world/nature.ts`, `buildings.ts`, `parts.ts`, `mesh.ts` | trees, shrubs, rocks; pagoda and its hall, gates, lanterns, pier; what a building is made of; procedural models |
| `src/world/homestead.ts`, `props.ts`, `furniture.ts`, `drape.ts` | thatched roofs, and what stands about a farmhouse; household things; hung cloth |
| `src/world/timber.ts`, `masonry.ts`, `court.ts`, `ruin.ts`, `shrine.ts`, `statue.ts`, `jizo.ts` | beams, laid stone, flagstones, the burnt temple, shrines, sculptures |
| `src/world/builders.ts`, `builders-worker.ts` | the buildings made in workers, several at once |
| `src/world/village.ts` | houses, the hall, shrines, ruins, gardens: meshes, walls, floors, rooms; choosing their sites |
| `src/game/people.ts` | the people walking the path |
| `src/game/environment.ts` | clock, weather, lightning, key light |
| `src/game/body.ts`, `character.ts`, `pose.ts`, `motion.ts`, `cape.ts`, `bundle.ts` | the body from distance fields; movement; posing; shared tuning; the cloak open and rolled up |
| `src/game/game.ts`, `camera.ts`, `tour.ts`, `input.ts` | the game loop; the follow camera; the cinematic tour; player actions and steering |
| `src/main.ts`, `src/touch.ts` | page, menu, keys, automatic resolution; touch controls |
| `src/game/landmarks.ts`, `src/places.ts` | the landmarks one can go straight to; their keys and list |
| `src/audio/synth.ts`, `soundscape.ts`, `panel.ts` | the sounds; what plays when; the sound check |
| `src/render/assets.ts` | the world on the GPU: shaping the land, uploading meshes, painting textures |
| `src/render/renderer.ts` and its parts | the frame in order: sky, fog, shadows, terrain, scenery, grass, characters, effects, post |
| `src/render/gl.ts`, `shaders.ts` | WebGL wrapper; assembling the shader programs |
| `src/shaders/worldgen.glsl` | terrain, materials, foliage |
| `src/shaders/atmosphere.glsl` | sky, clouds, stars, moon, ambient light |
| `src/shaders/weather.glsl` | wet surfaces, rain, splashes, lightning |
| `src/shaders/terrain.glsl`, `grass.glsl`, `meshes.glsl`, `trees.glsl` | terrain, grass, meshes, characters, trees, impostors |
| `src/shaders/lighting.glsl` | shadows, occlusion, lighting, fog, composite |
| `src/shaders/water.glsl`, `post.glsl` | lake; upscaling, post-processing, debug views |

### Further reading

- S. Hillaire, *A Scalable and Production Ready Sky and Atmosphere Rendering Technique* (2020)
- F. Strugar, *Continuous Distance-Dependent Level of Detail for Rendering Heightmaps* (2009)
- B. Wronski, *Volumetric Fog* (SIGGRAPH 2014)
- B. Karis, *High Quality Temporal Supersampling* (SIGGRAPH 2014)
- S. Gibson, *Constrained Elastic Surface Nets* (1998)
