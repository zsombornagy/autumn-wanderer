// After the scene: temporal anti-aliasing (which also upscales to the output size), depth of field, bloom, exposure, and the final picture
import type { GPU, Tex, Textures } from './gl.js';
import type { Camera } from './frame.js';

const BLOOM_LEVELS = 7;

export class Post {
  private hist: Tex[] = []; private dof: Tex | null = null; private down: Tex[] = []; private up: Tex[] = []; private exposure: Tex[] = [];

  constructor(private readonly gpu: GPU) {
    for (const n of ['taa', 'dof', 'bloom_down', 'bloom_up', 'auto_exposure']) gpu.program(n, { fs: n });
    // the canvas is the only target whose first row is at the bottom
    gpu.program('final', { vs: 'fs_vs', fs: 'final_fs' }); gpu.program('debug', { vs: 'fs_vs', fs: 'debug_fs' });
  }
  init() { this.exposure = [0, 1].map(() => this.gpu.tex('RGBA32F', 1, 1)); }
  /** The exposure worked out last frame, for effects drawn into the scene before this frame's is known */
  lastExposure(frame: number) { return this.exposure[~frame & 1]; }
  /** Output size targets */
  resize(w: number, h: number) {
    const G = this.gpu, T = (a: number, b: number) => G.tex('RGBA16F', a, b);
    [...this.hist, this.dof, ...this.down, ...this.up].forEach(x => G.free(x));
    this.hist = [T(w, h), T(w, h)]; this.dof = T(w, h); this.down = []; this.up = [];
    for (let i = 1; i <= BLOOM_LEVELS; i++) { const a = Math.max(2, w >> i), b = Math.max(2, h >> i); this.down.push(T(a, b)); this.up.push(T(a, b)); }
  }
  /** Anti-aliasing, depth of field, bloom and exposure. Returns the picture and the exposure for present() */
  process(frame: number, cam: Camera, scene: { hdr: Tex, motion: Tex, depth: Tex }) {
    const G = this.gpu, { down, up } = this, last = down.length - 1, H = this.hist[frame & 1];
    G.pass('taa', H, { Cur: scene.hdr, Hist: this.hist[~frame & 1], Mot: scene.motion, D: scene.depth });
    let picture = H; if (cam.dof > 0.001 && this.dof) { G.pass('dof', this.dof, { s: H, D: scene.depth }); picture = this.dof; }
    down.forEach((x, i) => G.pass('bloom_down', x, { s: i ? down[i - 1] : picture }, { first: ['1f', i ? 0 : 1] }));
    for (let i = last - 1; i >= 0; i--) G.pass('bloom_up', up[i], { lo: i === last - 1 ? down[last] : up[i + 1], hi: down[i] });
    const ex = this.exposure[frame & 1]; G.pass('auto_exposure', ex, { s: down[4], e: this.exposure[~frame & 1] });
    return { picture, ex };
  }
  /** Draws to the canvas: the finished picture with bloom and falling weather, or one of the debug views */
  present(w: number, h: number, picture: Tex, ex: Tex, weather: Tex, debug?: { mode: number, textures: Textures }) {
    const G = this.gpu, g = G.g;
    g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, w, h); g.disable(g.DEPTH_TEST); g.bindVertexArray(G.emptyVAO);
    if (debug) G.use('debug', { ...debug.textures, ex }, { mode: ['1ui', debug.mode] });
    else G.use('final', { s: picture, bl: this.up[0], wx: weather, ex });
    g.drawArrays(g.TRIANGLES, 0, 3);
  }
}
