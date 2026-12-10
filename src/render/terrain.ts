// The ground: one grid patch, drawn once per node of a quadtree that is finer near the camera. The vertex shader reads the heights
import { sees, type FrameView } from './frame.js';
import type { GPU } from './gl.js';
import type { Quality } from '../quality.js';
import type { Assets } from './assets.js';

export class Terrain {
  /** patches drawn this frame */
  nodes = 0;
  private vao!: WebGLVertexArrayObject;
  private count = 0;
  private nodeBuffer!: WebGLBuffer;

  constructor(
    private readonly gpu: GPU,
    private readonly q: Quality,
    private readonly assets: Assets,
  ) {
    gpu.program('terrain', { vs: 'terrain_vs', fs: 'terrain_fs', defines: { TERRAIN_GRID: q.terrainGrid } });
  }
  init() {
    const G = this.gpu,
      g = G.g,
      n = this.q.terrainGrid,
      N = n + 1,
      ix: number[] = [];
    // the diagonals alternate, so that the patch has no preferred direction
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const a = y * N + x;
        ix.push(...((x + y) % 2 === 0 ? [a, a + N, a + N + 1, a, a + N + 1, a + 1] : [a, a + N, a + 1, a + 1, a + N, a + N + 1]));
      }
    this.vao = g.createVertexArray();
    this.count = ix.length;
    this.nodeBuffer = g.createBuffer();
    g.bindVertexArray(this.vao);
    G.attributes(this.nodeBuffer, 16, [[0, 4]], 1);
    G.buffer('ELEMENT_ARRAY_BUFFER', new Uint16Array(ix));
    g.bindVertexArray(null);
  }
  /** Picks the patches in view, front to back: corner x, z, size, morph range */
  cull(V: FrameView) {
    const cp = V.cam.pos,
      nodes: number[][] = [],
      visit = (x: number, z: number, s: number, l: number) => {
        const R = 44 * 2 ** l,
          cx = x + s / 2,
          cz = z + s / 2,
          hc = this.assets.world.heightAt(cx, cz);
        if (!sees(V, cx, hc, cz, s * 0.72 + (l > 2 ? s * 0.45 : 8))) return;
        const dx = Math.max(Math.abs(cp[0] - cx) - s / 2, 0),
          dz = Math.max(Math.abs(cp[2] - cz) - s / 2, 0),
          dy = l < 4 ? Math.max(Math.abs(cp[1] - hc) - s * 0.8 - 4, 0) : 0;
        if (l > 0 && Math.hypot(dx, dy, dz) < R / 2)
          for (let a = 0; a < 4; a++) visit(x + ((a & 1) * s) / 2, z + ((a >> 1) * s) / 2, s / 2, l - 1);
        else nodes.push([x, z, s, R]);
      };
    visit(-2048, -2048, 4096, 8);
    nodes.sort((a, b) => Math.hypot(a[0] - cp[0], a[1] - cp[2]) - Math.hypot(b[0] - cp[0], b[1] - cp[2]));
    const g = this.gpu.g;
    g.bindBuffer(g.ARRAY_BUFFER, this.nodeBuffer);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array(nodes.flat()), g.STREAM_DRAW);
    this.nodes = nodes.length;
  }
  draw() {
    const G = this.gpu,
      g = G.g,
      T = this.assets.tex;
    if (!this.nodes) return;
    G.use('terrain', { C: T.matColor, Nn: T.matNormal, noise: T.noise2D, H: T.height, Nt: T.normal, ctrlT: T.ctrl, treeT: T.treeMap });
    g.bindVertexArray(this.vao);
    g.drawElementsInstanced(g.TRIANGLES, this.count, g.UNSIGNED_SHORT, 0, this.nodes);
  }
}
