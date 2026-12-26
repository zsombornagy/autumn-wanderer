// Grass, pampas and lilies. The placement shader runs once per tile of ground; only the plants that exist are kept, in a buffer per tile.
// Every frame then draws the visible tiles. The vertex shader takes them away with distance, one by one
import type { GPU } from './gl.js';
import { sees, type FrameView } from './frame.js';
import type { Quality } from '../quality.js';
import type { Assets } from './assets.js';

const MARGIN = 7,
  BATCH = 90000;

/** A ring of plants around the camera: spacing, inner and outer radius, fade widths, segments, kind (0 grass, 1 pampas, 2 spider lily, 3 fern, 4 broad-leaved weeds), tile size */
export interface RingSpec {
  s: number;
  r0: number;
  r1: number;
  f0: number;
  f1: number;
  seg: number;
  kind: number;
  tile: number;
}
interface Tile {
  n: number;
  x: number;
  y: number;
  z: number;
  rad: number;
  vao: WebGLVertexArrayObject | null;
  b: WebGLBuffer | null;
}
interface Ring extends RingSpec {
  id: number;
  cells: number;
  size: number;
  /** what the ring has come to at its outer end, where the next one takes over: the share of its plants left, and their width */
  thin: [share: number, wide: number];
  tiles: Map<number, Tile>;
}
interface Wanted {
  r: Ring;
  i: number;
  j: number;
  key: number;
  d: number;
}
const RINGS: RingSpec[] = [
  { s: 0.085, r0: 0, r1: 15, f0: 0, f1: 4, seg: 6, kind: 0, tile: 5 },
  { s: 0.14, r0: 11, r1: 38, f0: 4, f1: 8, seg: 4, kind: 0, tile: 10 },
  { s: 0.3, r0: 30, r1: 95, f0: 8, f1: 18, seg: 3, kind: 0, tile: 21 },
  { s: 0.72, r0: 77, r1: 235, f0: 18, f1: 55, seg: 2, kind: 0, tile: 48 },
  { s: 0.3, r0: 0, r1: 120, f0: 0, f1: 30, seg: 10, kind: 1, tile: 24 }, // 4 x 4 cells to a tussock: tiles of a multiple of 4
  { s: 0.3, r0: 0, r1: 55, f0: 0, f1: 15, seg: 8, kind: 2, tile: 14 },
  { s: 0.38, r0: 0, r1: 50, f0: 0, f1: 14, seg: 8, kind: 3, tile: 13.68 }, // 3 x 3 cells to a fern or a weed: tiles of a multiple of 3
  { s: 0.24, r0: 0, r1: 32, f0: 0, f1: 10, seg: 5, kind: 4, tile: 8.64 },
];
/** The mean width of a blade by the spacing of its ring, as grass_place makes them */
const bladeWidth = (s: number) => 0.0085 * (s / 0.105) * 0.62 + 0.0035;
/** Light mode: grass blades half as dense or less, wider and with fewer segments; pampas and lilies with fewer segments */
const lighter = (x: RingSpec): RingSpec =>
  x.kind ? { ...x, seg: Math.min(x.seg, 6) } : { ...x, s: x.s * 1.5, seg: Math.max(2, x.seg - (x.seg > 5 ? 2 : 1)) };

/** Shuffles the plants of a tile, so that the first part of the buffer is a thinner version of the whole tile */
function mixed(f: Float32Array) {
  const n = f.length / 8,
    out = new Float32Array(f.length),
    order = new Uint32Array(n);
  let seed = 1;
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    const k = seed % (i + 1);
    order[i] = order[k];
    order[k] = i;
  }
  for (let i = 0; i < n; i++) for (let a = 0, o = order[i] * 8; a < 8; a++) out[i * 8 + a] = f[o + a];
  return out;
}

export class Grass {
  /** share of the grass blades that is drawn; the rest get wider */
  readonly density: number;
  readonly rings: Ring[];
  /** plants drawn in the last frame */
  blades = 0;
  private job: { todo: Wanted[]; n: number; fence: WebGLSync | null } | null = null;
  private readonly tf: WebGLTransformFeedback;
  private readonly out: WebGLBuffer;
  private cap = 0;
  private read: Float32Array | null = null;
  constructor(
    readonly gpu: GPU,
    q: Quality,
    readonly assets: Assets,
  ) {
    gpu.program('grass', { vs: 'grass_vs', fs: 'grass_fs' });
    gpu.program('plume', { vs: 'grass_vs', fs: 'plume_fs' });
    gpu.program('grassPlace', { vs: 'grass_place', feedback: ['tfA', 'tfB'] });
    this.density = q.grassDensity;
    this.tf = gpu.g.createTransformFeedback();
    this.out = gpu.g.createBuffer();
    this.rings = (q.light ? RINGS.map(lighter) : RINGS).map((r, id, all) => {
      const cells = Math.round(r.tile / r.s),
        next = all[id + 1],
        thin: Ring['thin'] = r.kind === 0 && next.kind === 0 ? [(r.s / next.s) ** 2, bladeWidth(next.s) / bladeWidth(r.s)] : [1, 1];
      return { ...r, id, cells, size: cells * r.s, thin, tiles: new Map() };
    });
  }
  /** Missing tiles around the camera, nearest first */
  #missing(V: FrameView, onlyVisible: boolean) {
    const [cx, , cz] = V.cam.pos,
      list: Wanted[] = [];
    for (const r of this.rings) {
      const R = r.r1 + (onlyVisible ? 0 : MARGIN),
        T = r.size,
        half = T * 0.7072;
      for (let j = Math.floor((cz - R) / T); j <= Math.floor((cz + R) / T); j++)
        for (let i = Math.floor((cx - R) / T); i <= Math.floor((cx + R) / T); i++) {
          const key = (i + 4096) * 8192 + j + 4096;
          if (r.tiles.has(key)) continue;
          const x = (i + 0.5) * T,
            z = (j + 0.5) * T,
            d = Math.sqrt((x - cx) ** 2 + (z - cz) ** 2);
          if (d - half > R || d + half < r.r0 - MARGIN) continue;
          if (onlyVisible && !sees(V, x, this.assets.world.heightAt(x, z), z, half + 8)) continue;
          list.push({ r, i, j, key, d: d / r.r1 });
        }
    }
    return list.sort((a, b) => a.d - b.d);
  }
  #start(list: Wanted[]) {
    const G = this.gpu,
      g = G.g,
      T = this.assets.tex,
      todo: Wanted[] = [];
    let n = 0;
    for (const t of list) {
      const c = t.r.cells ** 2;
      if (n && n + c > BATCH) break;
      todo.push(t);
      n += c;
    }
    G.use('grassPlace', { H: T.height, Nt: T.normal, noise: T.noise2D, ctrlT: T.ctrl, treeT: T.treeMap });
    g.enable(g.RASTERIZER_DISCARD);
    g.bindVertexArray(G.emptyVAO);
    if (n > this.cap) {
      this.cap = Math.max(n, BATCH);
      g.bindBuffer(g.ARRAY_BUFFER, this.out);
      g.bufferData(g.ARRAY_BUFFER, this.cap * 32, g.STREAM_READ);
      g.bindBuffer(g.ARRAY_BUFFER, null);
    }
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, this.tf);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, this.out);
    g.beginTransformFeedback(g.POINTS);
    for (const { r, i, j } of todo) {
      G.uniforms({ grid: ['4f', [i * r.cells, j * r.cells, r.s, r.kind]], cells: ['1i', r.cells], ring: ['1ui', r.id] });
      g.drawArrays(g.POINTS, 0, r.cells ** 2);
    }
    g.endTransformFeedback();
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null);
    g.disable(g.RASTERIZER_DISCARD);
    this.job = { todo, n, fence: g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0) };
    g.flush();
  }
  /** Reads the finished batch back and keeps the plants that exist */
  #collect() {
    const G = this.gpu,
      g = G.g;
    if (!this.job) return;
    const { todo, n, fence } = this.job;
    g.deleteSync(fence);
    this.job = null;
    const f = this.read && this.read.length >= n * 8 ? this.read : (this.read = new Float32Array(Math.max(n, BATCH) * 8));
    g.bindBuffer(g.COPY_READ_BUFFER, this.out);
    g.getBufferSubData(g.COPY_READ_BUFFER, 0, f, 0, n * 8);
    g.bindBuffer(g.COPY_READ_BUFFER, null);
    let at = 0;
    for (const { r, key, i, j } of todo) {
      const end = at + r.cells ** 2 * 8,
        start = at;
      let m = start,
        lo = 1e9,
        hi = -1e9;
      for (; at < end; at += 8)
        if (f[at + 4] > 0) {
          if (m !== at) f.copyWithin(m, at, at + 8);
          const y = f[m + 1];
          if (y < lo) lo = y;
          if (y > hi) hi = y;
          m += 8;
        }
      const t: Tile = { n: (m - start) / 8, x: (i + 0.5) * r.size, z: (j + 0.5) * r.size, y: (lo + hi) / 2, rad: 0, vao: null, b: null };
      if (t.n) {
        t.rad = Math.hypot(r.size * 0.7072, (hi - lo) / 2) + 2;
        t.vao = g.createVertexArray();
        g.bindVertexArray(t.vao);
        const b = (t.b = G.buffer('ARRAY_BUFFER', this.density < 1 ? mixed(f.subarray(start, m)) : f.subarray(start, m)));
        G.attributes(
          b,
          32,
          [
            [0, 4],
            [1, 4],
          ],
          1,
        );
        g.bindVertexArray(null);
      }
      r.tiles.set(key, t);
    }
  }
  /** now: a camera cut. Everything in view has to exist at once, the rest follows in the next frames */
  update(V: FrameView, now: boolean) {
    const g = this.gpu.g;
    if (now) {
      if (this.job) this.#collect();
      for (let l; (l = this.#missing(V, true)).length;) {
        this.#start(l);
        this.#collect();
      }
    }
    if (this.job?.fence) {
      const s = g.clientWaitSync(this.job.fence, 0, 0);
      if (s === g.TIMEOUT_EXPIRED) return;
      this.#collect();
    }
    const l = this.#missing(V, false);
    if (l.length) this.#start(l);
    const [cx, , cz] = V.cam.pos;
    for (const r of this.rings)
      for (const [k, t] of r.tiles)
        if (Math.max(Math.abs(t.x - cx), Math.abs(t.z - cz)) > r.r1 + MARGIN + r.size * 1.5) {
          if (t.vao) {
            g.deleteVertexArray(t.vao);
            g.deleteBuffer(t.b);
          }
          r.tiles.delete(k);
        }
  }
  draw(V: FrameView) {
    const G = this.gpu,
      g = G.g,
      T = this.assets.tex,
      [cx, , cz] = V.cam.pos;
    this.blades = 0;
    for (const r of this.rings) {
      const part = r.kind ? 1 : this.density;
      G.use(
        r.kind ? 'plume' : 'grass',
        { noise: T.noise2D, Nt: T.normal },
        { seg: ['4ui', [r.seg, 0, 0, 0]], range: ['4f', [r.r0, r.r1, r.f0, r.f1]], thin: ['2f', r.thin], wide: ['1f', part < 1 ? 1.3 : 1] },
      );
      for (const t of r.tiles.values()) {
        if (!t.n || !sees(V, t.x, t.y, t.z, t.rad)) continue;
        const d = Math.sqrt((t.x - cx) ** 2 + (t.z - cz) ** 2),
          half = r.size * 0.7072;
        if (d - half > r.r1 || d + half < r.r0) continue;
        g.bindVertexArray(t.vao);
        g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, r.seg * 2 + (r.kind ? 2 : 1), Math.ceil(t.n * part));
        this.blades += Math.ceil(t.n * part);
      }
    }
  }
}
