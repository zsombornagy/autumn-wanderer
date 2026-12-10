// Volumetric fog in a camera-aligned volume ("froxels"): light scattered in each cell, then summed front to back.
// The volume is written several slices per draw: every draw sums up all slices in front of it, which is cheaper than a pass per slice
import type { Defines } from './shaders.js';
import type { GPU, Tex, Slice, Textures } from './gl.js';
import type { Quality } from '../quality.js';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export class Fog {
  /** the summed volume that the composite pass reads */
  volume!: Tex;
  private cells: Tex[] = [];

  constructor(
    private readonly gpu: GPU,
    private readonly q: Quality,
  ) {
    gpu.program('froxel_inject', { fs: 'froxel_inject', defines: this.defines });
    gpu.program('integrate', { fs: 'froxel_integrate', defines: this.defines });
  }
  /** The size of the volume and the slices per draw, for every shader that reads the volume */
  get defines(): Defines {
    const [w, h, d] = this.q.fogCells;
    return { FROXEL_W: w, FROXEL_H: h, FROXEL_D: d, FOG_GROUP: this.q.fogGroup };
  }
  init() {
    const [w, h, d] = this.q.fogCells;
    this.cells = [0, 1].map(() => this.gpu.tex('RGBA16F', w, h, { depth: d }));
    this.volume = this.gpu.tex('RGBA16F', w, h, { depth: d });
  }
  /** Renews the volume every q.every frames. The light in each cell blends with the previous renewal */
  update(frame: number, textures: Textures) {
    const G = this.gpu,
      { every, fogCells, fogGroup } = this.q,
      n = Math.floor(frame / every);
    if (frame >= every && frame % every !== 0) return;
    const slices = (x: Tex, z: number) => range(fogGroup).map((i): Slice => [x, z + i]),
      cur = this.cells[n & 1];
    for (let z = 0; z < fogCells[2]; z += fogGroup) G.pass('froxel_inject', slices(cur, z), { ...textures, hist: this.cells[~n & 1] });
    for (let z = 0; z < fogCells[2]; z += fogGroup) G.pass('integrate', slices(this.volume, z), { s: cur });
  }
}
