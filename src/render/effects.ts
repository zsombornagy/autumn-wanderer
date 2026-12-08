// Weather drawn over the scene: lightning bolts, and rain and snow in a layer of their own that the final pass blends in
import type { GPU, Tex } from './gl.js';
import type { Strike, Weather } from '../game/environment.js';
import type { World } from '../world/world.js';

export class Effects {
  /** rain and snow, at output size; empty when nothing falls */
  precip: Tex | null = null; none!: Tex;
  private boltVAO!: WebGLVertexArrayObject; private boltB!: WebGLBuffer; private trailVAO!: WebGLVertexArrayObject; private trailB!: WebGLBuffer;

  constructor(private readonly gpu: GPU, private readonly world: World) {
    const r = (n: string, vs: string, fs: string) => gpu.program(n, { vs, fs });
    r('precip', 'precip_vs', 'precip_fs'); r('splash', 'splash_vs', 'splash_fs'); r('bolt', 'bolt_vs', 'bolt_fs'); r('trail', 'trail_vs', 'trail_fs');
  }
  init() {
    const G = this.gpu, g = G.g;
    this.none = G.tex('RGBA16F', 1, 1); G.target([this.none]); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    this.boltVAO = g.createVertexArray(); this.boltB = g.createBuffer(); this.trailVAO = g.createVertexArray(); this.trailB = g.createBuffer();
  }
  resize(w: number, h: number) { this.gpu.free(this.precip); this.precip = this.gpu.tex('RGBA16F', w, h); }

  /** Into the HDR scene, tested against its depth */
  bolt(s: Strike, hdr: Tex, depth: Tex) {
    const G = this.gpu, g = G.g, n = Math.min(s.segments.length / 8, 4096);
    G.target([hdr], depth); g.viewport(0, 0, hdr.w, hdr.h); G.depth(false, g.GEQUAL); G.blendOver();
    G.use('bolt', {}, { p: ['4f', [s.intensity, s.reveal, s.pos[1], 0]] });
    g.bindVertexArray(this.boltVAO); g.bindBuffer(g.ARRAY_BUFFER, this.boltB); g.bufferData(g.ARRAY_BUFFER, new Float32Array(s.segments), g.STREAM_DRAW); G.attributes(this.boltB, 32, [[0, 4], [1, 4]], 1);
    g.drawArraysInstanced(g.TRIANGLES, 0, 6, n); g.disable(g.BLEND); g.depthMask(true);
  }
  /** The sword's trail into the HDR scene: a ribbon through the blade's last positions, smoothed (Catmull-Rom, four steps between samples),
   *  fading with age and towards the hilt. samples: [base xyz, tip xyz, time]; ex: last frame's exposure, so it is as bright by night as by day */
  trail(samples: number[][], now: number, life: number, hdr: Tex, depth: Tex, ex: Tex) {
    if (samples.length < 2) return;
    const G = this.gpu, g = G.g, n = samples.length, at = (i: number) => samples[Math.max(0, Math.min(n - 1, i))], v: number[] = [], S = 4;
    const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    const point = (i: number, t: number) => { const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2); return Array.from({ length: 7 }, (_, k) => cr(a[k], b[k], c[k], d[k], t)); };
    let last = point(0, 0);
    for (let i = 0; i < n - 1; i++) for (let s = 1; s <= S; s++) {
      const p = point(i, s / S), f0 = Math.max(0, 1 - (now - last[6]) / life), f1 = Math.max(0, 1 - (now - p[6]) / life);
      const A = [...last.slice(0, 3), 0], B = [...last.slice(3, 6), f0], C = [...p.slice(3, 6), f1], D = [...p.slice(0, 3), 0];
      // the base of the ribbon is transparent, the tip edge carries the fade; alpha in w
      v.push(...A, ...B, ...C, ...A, ...C, ...D); last = p;
    }
    // no depth test: the shader compares with the scene's depth itself, so the trail still shows through the wanderer's own body
    G.target([hdr]); g.viewport(0, 0, hdr.w, hdr.h); g.disable(g.DEPTH_TEST); G.blendOver(); g.disable(g.CULL_FACE);
    G.use('trail', { ex, D: depth });
    g.bindVertexArray(this.trailVAO); g.bindBuffer(g.ARRAY_BUFFER, this.trailB); g.bufferData(g.ARRAY_BUFFER, new Float32Array(v), g.STREAM_DRAW); G.attributes(this.trailB, 16, [[0, 4]]);
    g.drawArrays(g.TRIANGLES, 0, v.length / 4); g.disable(g.BLEND); g.depthMask(true);
  }
  /** Rain streaks, splashes and snow flakes. Returns the layer for the final pass */
  precipitation(wx: Weather, depth: Tex, sh: Tex): Tex {
    const G = this.gpu, g = G.g, out = this.precip;
    if (!out || Math.max(wx.rain, wx.snow) <= 0.01) return this.none;
    G.target([out]); g.viewport(0, 0, out.w, out.h); g.disable(g.DEPTH_TEST); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); G.blendOver();
    if (wx.rain > 0.01) { G.use('splash', { D: depth, sh, H: this.world.tex.height }); G.quads(2600); }
    for (const [kind, amount, n] of [[0, wx.rain, 26000], [1, wx.snow, 30000]]) if (amount > 0.01) { G.use('precip', { D: depth, sh }, { p: ['4f', [9000, kind, 0, 0]] }); G.quads(n); }
    g.disable(g.BLEND); return out;
  }
}
