# Art review, 2026-12-26

An outside review by another AI agent, asked for by the owner and kept here as it was given. It looked at 16 screenshots, the rendering
documentation and parts of the shader code, not at the game in motion. These are its opinions, not decisions: not all of it is agreed work.

**Done so far:** section 1, all but the distant forests (pampas in tussocks, ferns, weeds, fallen branches, roots, patches in the meadow); the farmhouses (thatch, rafters, yards, trodden ways); weathering (paint, wood grain, steps, moss, tiles, plaster); light (clear air close by, deeper shade under plants, pools of lantern light, rooms). Cloud shadows were there already. The cape (folds from the shoulders, corded hem, seams, rope, a bag and a coil); every farmhouse its own yard.

---

The biggest gap between Autumn Wanderer and a modern AAA game is environmental art direction and asset detail. Your renderer already supports most of the effects I'd normally recommend.

Visually, I'd target Ghost of Tsushima and Ghost of Yōtei, preserving your slightly stylized aesthetic.

## 1. Break up the vegetation

This is one of the most obvious procedural giveaways.

- Pampas grass looks like repeated white feathers. Make the heads more translucent, irregular and individually curved.
- Introduce patches of flattened, dead and partially missing grass.
- Add ferns, broadleaf weeds, bushes, fallen branches and exposed roots.
- Group vegetation into distinct communities with empty spaces between them.
- Give distant forests more variation in canopy height and silhouette.

Your grass shader already varies placement and size. I'd concentrate on variation in shape and growth patterns.

## 2. Make everything look weathered

The stairs reveal several weaknesses up close.

- Wood grain is exaggerated and looks stretched.
- Painted pillars need chipped paint, faded pigments and exposed wood.
- Stone steps need rounded, worn front edges.
- Accumulate dirt and fallen leaves in corners.
- Make moss follow moisture, shade and cracks.
- Add small bevels to manufactured geometry so edges catch light.

Generate wear from local geometry and environmental conditions. This would fit your fully procedural approach particularly well.

## 3. Improve the character

The character occupies the most valuable screen space and currently looks considerably simpler than the landscape.

- Introduce large, asymmetric cape folds originating at the shoulders.
- Add visible fabric thickness, stitching, seams and a frayed hem.
- Give the hat individually visible woven strands around its edge.
- Add a travelling bag, rope, belt, scabbard or small hanging accessories.
- Introduce subtle warm rim lighting and reflected light from the ground.
- Break up the perfectly clean silhouette.

You already simulate cloth. I'd spend the next iteration on the garment's construction and material response.

## 4. Make buildings feel inhabited

This is probably where the AAA illusion breaks most dramatically.

- The thatched roof needs irregular bundles and protruding straw along its silhouette.
- Add visible rafters, joints, pegs and foundation stones.
- Introduce firewood stacks, baskets, pottery, sandals, tools and drying clothes.
- Create trampled ground around entrances.
- Make some buildings slightly crooked, repaired or neglected.

Interiors particularly need stronger contact shadows, darker corners, directional window lighting and more objects suggesting everyday life.

## 5. Improve lighting composition

Your atmospheric lighting is already one of the stronger aspects. However, several screenshots have a uniform, milky appearance.

I'd experiment with:

- Less foreground atmospheric scattering.
- Deeper shadows beneath vegetation and architecture.
- More pronounced cool skylight versus warm sunlight.
- Localized patches of ground fog.
- Cloud shadows creating large areas of alternating light and darkness.
- More selective highlights on wet surfaces.

Night needs more intentionally placed pools of warm light, illuminating nearby surfaces and casting shadows. Currently, much of the scene disappears into nearly uniform blue darkness.

## 6. Hide the procedural generation

This is arguably the most interesting programming challenge for your portfolio.

| Current impression             | Suggested improvement                            |
| ------------------------------ | ------------------------------------------------ |
| Grass covers available terrain | Simulate competition between plant species       |
| Clean path borders             | Erosion, footprints, encroaching weeds           |
| Buildings placed on terrain    | Generate surrounding human activity              |
| Uniformly aged objects         | Generate individual maintenance histories        |
| Similar trees                  | Broken branches, leaning trunks, dead trees      |
| Scattered autumn leaves        | Accumulation driven by wind and obstacles        |
| Decorative rocks               | Embed them in terrain with surrounding debris    |

## Priority order

| Improvement                    | Visual impact | Effort |
| ------------------------------ | ------------- | ------ |
| Vegetation shape and diversity | Very high     | Medium |
| Character detailing            | Very high     | Medium |
| Material weathering            | Very high     | Medium |
| Environmental clutter          | Very high     | Medium |
| Lighting and contrast tuning   | High          | Low    |
| Architectural detailing        | High          | Medium |
| Indirect lighting improvements | High          | High   |
| Further post-processing        | Low           | Low    |

I wouldn't prioritize ray tracing, additional post-processing or more rendering passes yet.

Your strongest portfolio direction would be demonstrating that a completely procedural world can exhibit the deliberate imperfections, environmental storytelling and material richness of a hand-authored one.

I'd first polish a single 30-metre stretch of the opening path to that standard, then generalize the techniques across the valley.

These are my visual judgments from your repository screenshots and implementation, without evaluating the game in motion.
