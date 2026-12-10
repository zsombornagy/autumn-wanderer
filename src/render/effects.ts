// Weather drawn over the scene: lightning bolts, and rain in a layer of its own that the final pass blends in
import type { GPU, Tex } from './gl.js';
import type { Strike, Weather } from '../game/environment.js';
import type { Assets } from './assets.js';

export class Effects {
  /** rain, at output size; empty when nothing falls */
  precip: Tex | null = null;
  none!: Tex;
  private boltVAO!: WebGLVertexArrayObject;
  private boltB!: WebGLBuffer;

  constructor(
    private readonly gpu: GPU,
    private readonly assets: Assets,
  ) {
    const r = (n: string, vs: string, fs: string) => gpu.program(n, { vs, fs });
    r('precip', 'precip_vs', 'precip_fs');
    r('splash', 'splash_vs', 'splash_fs');
    r('bolt', 'bolt_vs', 'bolt_fs');
  }
  init() {
    const G = this.gpu,
      g = G.g;
    this.none = G.tex('RGBA16F', 1, 1);
    G.target([this.none]);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    this.boltVAO = g.createVertexArray();
    this.boltB = g.createBuffer();
  }
  resize(w: number, h: number) {
    this.gpu.free(this.precip);
    this.precip = this.gpu.tex('RGBA16F', w, h);
  }

  /** Into the HDR scene, tested against its depth */
  bolt(s: Strike, hdr: Tex, depth: Tex) {
    const G = this.gpu,
      g = G.g,
      n = Math.min(s.segments.length / 8, 4096);
    G.target([hdr], depth);
    g.viewport(0, 0, hdr.w, hdr.h);
    G.depth(false, g.GEQUAL);
    G.blendOver();
    G.use('bolt', {}, { p: ['4f', [s.intensity, s.reveal, s.pos[1], 0]] });
    g.bindVertexArray(this.boltVAO);
    g.bindBuffer(g.ARRAY_BUFFER, this.boltB);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array(s.segments), g.STREAM_DRAW);
    G.attributes(
      this.boltB,
      32,
      [
        [0, 4],
        [1, 4],
      ],
      1,
    );
    g.drawArraysInstanced(g.TRIANGLES, 0, 6, n);
    g.disable(g.BLEND);
    g.depthMask(true);
  }
  /** Rain streaks and splashes. Returns the layer for the final pass */
  precipitation(wx: Weather, depth: Tex, sh: Tex): Tex {
    const G = this.gpu,
      g = G.g,
      out = this.precip;
    if (!out || wx.rain <= 0.01) return this.none;
    G.target([out]);
    g.viewport(0, 0, out.w, out.h);
    g.disable(g.DEPTH_TEST);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    G.blendOver();
    G.use('splash', { D: depth, sh, H: this.assets.tex.height });
    G.quads(2600);
    G.use('precip', { D: depth, sh }, { p: ['4f', [9000, 0, 0, 0]] });
    G.quads(26000);
    g.disable(g.BLEND);
    return out;
  }
}
