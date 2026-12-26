// Everything that differs between computers and phones, in one place. Phones ("light" mode) do about half the work per frame
import type { GPU } from './render/gl.js';

export interface Quality {
  light: boolean;
  /** shadow map size of each of the four cascades */
  shadowSize: number;
  /** cascades 1-3 are redrawn in turn instead of every frame (cascade 0 always is) */
  cascadesInTurn: boolean;
  /** fog volume cells: across, up, depth */
  fogCells: [number, number, number];
  /** fog slices written per draw: as many as the device can write at once, at most 8 */
  fogGroup: number;
  /** fog, sky and clouds are renewed every this many frames */
  every: number;
  /** width of the cloud panorama */
  cloudWidth: number;
  /** vertices per side of a terrain patch */
  terrainGrid: number;
  /** size and mip levels of the material textures */
  materialSize: number;
  materialMips: number;
  /** the distances at which trees turn simpler are divided by this */
  treeZoom: number;
  /** props switch to their simpler mesh beyond this many radii */
  propNear: number;
  /** shadow cascades below this one draw trees at level of detail 1, the others at 2 */
  treeShadowLod1: number;
  /** share of the grass blades that is drawn; the rest get wider */
  grassDensity: number;
  /** cape simulation steps per second */
  capeRate: number;
  /** simplified meshes merge vertices within radius / this: for distance, and for shadows */
  lowCells: number;
  shadowCells: number;
  /** and the largest such cell, m */
  coarsest: number;
  /** the character's body is simplified to cells of this many metres (0: full mesh), its shadow to these */
  heroCell: number;
  heroShadowCell: number;
}

export function quality(gpu: GPU): Quality {
  const light = gpu.light;
  return {
    light,
    shadowSize: light ? 1024 : 2048,
    cascadesInTurn: light,
    fogCells: light ? [80, 64, 64] : [160, 96, 64],
    fogGroup: gpu.targets >= 8 ? 8 : 4,
    every: light ? 4 : 1,
    cloudWidth: light ? 2048 : 3072,
    terrainGrid: light ? 16 : 32,
    materialSize: light ? 512 : 1024,
    materialMips: light ? 10 : 11,
    treeZoom: light ? 1.6 : 1,
    propNear: light ? 6 : 40,
    treeShadowLod1: light ? 1 : 3,
    grassDensity: light ? 0.68 : 1,
    capeRate: light ? 90 : 240,
    lowCells: light ? 60 : 90,
    shadowCells: light ? 50 : 100,
    coarsest: light ? 0.05 : 0.03,
    heroCell: light ? 0.013 : 0,
    heroShadowCell: light ? 0.02 : 0.01,
  };
}
