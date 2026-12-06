// The sky: atmosphere lookup tables, the sky panorama, the clouds, and the ambient light they give (spherical harmonics)
import type { GPU, Tex } from './gl.js';
import type { Quality } from '../quality.js';
import type { WorldTextures } from '../world/world.js';

// Clouds: one texel of every 4x4 block is computed per renewal in a small texture, then moved to its place in the big one
const BAYER = [0, 10, 2, 8, 5, 15, 7, 13, 1, 11, 3, 9, 4, 14, 6, 12];
const SCATTER = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D U_s; uniform ivec2 U_cell; out vec4 o;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); if ((p & 3) != U_cell) discard; o = texelFetch(U_s, p >> 2, 0); }`;

export class Sky {
  /** transmittance and multiple scattering lookup tables */
  trans!: Tex; multi!: Tex;
  /** the sky panorama, and the clouds over it */
  view!: Tex; clouds!: Tex;
  /** after a camera cut: renew everything in the next frame */
  full = true;
  private tile!: Tex; private sh: Tex[] = []; private n = 0;

  constructor(private readonly gpu: GPU, private readonly q: Quality) {
    for (const n of ['atm_transmittance', 'atm_multiscatter', 'atm_skyview', 'sky_sh', 'render_clouds']) gpu.program(n, { fs: n });
    gpu.program('scatter', { raw: { fs: SCATTER, textures: [{ name: 's', kind: 'texture2d', samplers: [] }] } });
  }
  init() {
    const G = this.gpu, w = this.q.cloudWidth;
    this.trans = G.tex('RGBA16F', 256, 64); this.multi = G.tex('RGBA16F', 32, 32); this.view = G.tex('RGBA16F', 256, 192);
    this.clouds = G.tex('RGBA16F', w, w / 4); this.tile = G.tex('RGBA16F', w / 4, w / 16);
    this.sh = [0, 1].map(() => G.tex('RGBA32F', 9, 1));
    G.pass('atm_transmittance', this.trans); G.pass('atm_multiscatter', this.multi, { T: this.trans });
  }
  /** Ambient light from the latest renewal: 9 spherical harmonics coefficients */
  get ambient() { return this.sh[~this.n & 1]; }

  /** Renews the sky every q.every frames. setIndex(i) hands the clouds shader the index of the cell to compute */
  update(frame: number, T: WorldTextures, setIndex: (i: number) => void) {
    if (!this.full && frame % this.q.every !== 0) return;
    const G = this.gpu, k = this.n++;
    G.pass('atm_skyview', this.view, { T: this.trans, MS: this.multi });
    this.#clouds(frame, k, T, setIndex);
    G.pass('sky_sh', this.sh[k & 1], { sh: this.sh[~k & 1], S: this.view, C: this.clouds });
  }
  /** One cell per renewal; after a cut the whole map at once */
  #clouds(frame: number, step: number, T: WorldTextures, setIndex: (i: number) => void) {
    const G = this.gpu, all = this.full;
    for (let i = all ? 0 : step; i < (all ? 16 : step + 1); i++) {
      if (i !== frame) setIndex(i);
      const k = BAYER[i & 15];
      G.pass('render_clouds', this.tile, { N: T.noise3D, N2: T.noise2D, S: this.view, T: this.trans }, { outSize: ['3i', [this.clouds.w, this.clouds.h, 1]] });
      G.pass('scatter', this.clouds, { s: this.tile }, { cell: ['2i', [k & 3, k >> 2]] });
    }
    if (all || step !== frame) setIndex(frame);
    this.full = false;
  }
}
