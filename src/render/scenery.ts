// Trees, rocks and props: culling, levels of detail, the instance buffer, and impostors (pictures of trees) for the distance
import { matMul, mul, ortho, viewMatrix, type Vec3 } from '../math.js';
import { INSTANCE, MESH, type Attribs, type GPU, type Tex, type Uniforms } from './gl.js';
import { sees, type FrameView } from './frame.js';
import type { Shadows } from './shadows.js';
import type { Quality } from '../quality.js';
import type { Assets, Mesh } from './assets.js';

const MAX_INSTANCES = 60000,
  MOST_PER_KIND = 40000;
/** impostors read only the instance buffer, so their attributes start at location 0 */
const IMPOSTOR: Attribs = [
  [0, 4],
  [1, 4],
  [2, 4],
];
const IMPOSTOR_KEY = {};

/** A run of instances to draw with one mesh: where it starts in the instance buffer and how many */
export interface Run {
  mesh: Mesh;
  off: number;
  n: number;
}
/** What to draw this frame. sh*: one list per shadow cascade. imp: impostors, by tree species */
export interface DrawLists {
  wood: Run[];
  leaf: Run[];
  mesh: Run[];
  imp: { k: number; off: number; n: number }[];
  shWood: Run[][];
  shLeaf: Run[][];
  shMesh: Run[][];
}
interface Place {
  off: number;
  cap: number;
}

export class Scenery {
  impA!: Tex;
  impB!: Tex;
  /** instances written this frame */
  count = 0;
  private readonly data = new Float32Array(MAX_INSTANCES * 12);
  private readonly buffer: WebGLBuffer;
  private readonly pick = new Uint32Array(MOST_PER_KIND);
  private readonly fades = new Float32Array(MOST_PER_KIND);
  private readonly dist = new Float32Array(MOST_PER_KIND);
  private places: Place[] = [];
  private top = 0;
  private full = false;
  private readonly vaos = new Map<object, Map<number, WebGLVertexArrayObject>>();

  constructor(
    private readonly gpu: GPU,
    private readonly q: Quality,
    private readonly assets: Assets,
  ) {
    const r = (n: string, vs: string, fs?: string) => gpu.program(n, { vs, fs });
    r('mesh', 'mesh_vs', 'mesh_fs');
    r('tree', 'tree_vs', 'wood_fs');
    r('leaf', 'tree_vs', 'leaf_fs');
    r('impostor', 'imp_vs', 'imp_fs');
    r('bake', 'bake_vs', 'bake_fs');
    r('shMesh', 'sh_mesh_vs');
    r('shTree', 'sh_tree_vs');
    r('shLeaf', 'sh_tree_vs', 'sh_leaf_fs');
    this.buffer = gpu.g.createBuffer();
  }
  init() {
    this.#bakeImpostors();
  }

  // ---------------------------------------------------------------- the instance buffer
  /* Each run of instances keeps a fixed place in the instance buffer from frame to frame (runs come in the same order every frame),
   * so a (mesh, place) pair gets its vertex layout once. Re-pointing the attributes for every draw cost about 1000 WebGL calls a frame,
   * and each call is expensive in browsers that hand them to another process. When the buffer fills up, all places are given out again. */
  #place(key: number, n: number, tight: boolean) {
    let p = this.places[key];
    if (!p || p.cap < n) {
      const cap = tight ? n : Math.max(16, Math.ceil(n * 1.5));
      if (this.top + cap > MAX_INSTANCES) {
        this.full = true;
        return null;
      }
      p = this.places[key] = { off: this.top, cap };
      this.top += cap;
    }
    return p;
  }
  #forget() {
    const g = this.gpu.g;
    for (const m of this.vaos.values()) for (const v of m.values()) g.deleteVertexArray(v);
    this.vaos.clear();
    this.places = [];
    this.top = 0;
    this.full = false;
  }
  /** The vertex layout of a mesh with its instances at a place; mesh null: an impostor */
  #vao(mesh: Mesh | null, off: number) {
    const key = mesh ?? IMPOSTOR_KEY;
    let m = this.vaos.get(key),
      v = m?.get(off);
    if (v) return v;
    if (!m) this.vaos.set(key, (m = new Map()));
    const G = this.gpu,
      g = G.g;
    v = g.createVertexArray();
    g.bindVertexArray(v);
    if (mesh) {
      G.attributes(mesh.vb, 40, MESH);
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, mesh.ib);
      G.attributes(this.buffer, 48, INSTANCE, 1, off * 48);
    } else G.attributes(this.buffer, 48, IMPOSTOR, 1, off * 48);
    m.set(off, v);
    return v;
  }

  // ---------------------------------------------------------------- culling
  /** Picks what is seen and what casts shadows, at the right level of detail, and uploads the instances */
  cull(V: FrameView, shadows: Shadows, tight = false): DrawLists {
    const { assets, q } = this,
      cp = V.cam.pos,
      zoom = (V.ty / Math.tan((25 * Math.PI) / 180)) * q.treeZoom;
    const out: DrawLists = {
      wood: [],
      leaf: [],
      imp: [],
      mesh: [],
      shWood: [[], [], [], []],
      shLeaf: [[], [], [], []],
      shMesh: [[], [], [], []],
    };
    const reaches = (c: number, x: number, y: number, z: number, r: number) => shadows.reaches(c, x, y, z, r, V.lx, V.ly, V.lz);
    let slot = 0;
    this.count = 0;
    /** Writes one run of instances: fade gives each one's fade value, or null to leave it out */
    const run = (a: Float32Array, list: number[], fade: (i: number) => number | null) => {
      const { pick, fades, data } = this;
      let n = 0;
      for (const i of list) {
        const f = fade(i);
        if (f !== null) {
          pick[n] = i;
          fades[n++] = f;
        }
      }
      const p = this.#place(slot++, n, tight);
      if (!n || !p) return { off: 0, n: 0 };
      for (let j = 0; j < n; j++) {
        const o = (p.off + j) * 12,
          s = pick[j] * 12;
        for (let k = 0; k < 11; k++) data[o + k] = a[s + k];
        data[o + 11] = fades[j];
      }
      this.count += n;
      return { off: p.off, n };
    };
    const emit = (to: Run[], mesh: Mesh, r: { off: number; n: number }) => {
      if (r.n) to.push({ mesh, ...r });
    };
    const always = () => 0;

    assets.models.forEach((m, k) => {
      // trees: two meshes up close, then impostors, with a cross-fade between each
      // young trees and bushes: as trees, but nearer by
      const big = m.kind < 3 && m.h > 7,
        r0 = (big ? (m.kind === 2 ? 48 : 64) : 22) / zoom,
        r1 = (big ? (m.kind === 2 ? 135 : 170) : 60) / zoom,
        b0 = big ? 6 : 3,
        b1 = big ? 16 : 8,
        rMax = big ? 1700 : m.h > 2 ? 260 : 300;
      const { n, inst: a, extra } = m.trees,
        D = this.dist,
        seen: number[] = [],
        sh: number[][] = [[], [], [], []];
      for (let i = 0; i < n; i++) {
        const x = a[i * 12],
          y = a[i * 12 + 1],
          z = a[i * 12 + 2],
          d = (D[i] = Math.sqrt((x - cp[0]) ** 2 + (y - cp[1]) ** 2 + (z - cp[2]) ** 2));
        if (d > rMax) continue;
        const h = extra[i * 2 + 1],
          R = Math.max(h * 0.55, extra[i * 2] * 1.2);
        if (sees(V, x, y + h / 2, z, R)) seen.push(i);
        if (d < 420) for (let c = 0; c < (big ? 4 : 3); c++) if (reaches(c, x, y + h / 2, z, R)) sh[c].push(i);
      }
      const l0 = run(a, seen, i => (D[i] < r0 ? (D[i] > r0 - b0 ? (r0 - D[i]) / b0 : 0) : null));
      const l1 = run(a, seen, i =>
        D[i] > r0 - b0 && D[i] < r1 ? (D[i] < r0 ? -(r0 - D[i]) / b0 : D[i] > r1 - b1 ? (r1 - D[i]) / b1 : 0) : null,
      );
      const l2 = run(a, seen, i => (D[i] > r1 - b1 ? (D[i] < r1 ? -(r1 - D[i]) / b1 : 0) : null));
      [l0, l1].forEach((r, lod) => {
        emit(out.wood, m.wood[lod], r);
        emit(out.leaf, m.leaf[lod], r);
      });
      if (l2.n) out.imp.push({ k, ...l2 });
      sh.forEach((s, c) => {
        const r = run(a, s, always),
          lod = c < q.treeShadowLod1 ? 1 : 2;
        emit(out.shWood[c], m.wood[lod], r);
        emit(out.shLeaf[c], m.leafShadow ?? m.leaf[lod], r);
      });
    });
    for (const { hi, lo, at } of assets.rocks) {
      const near: number[] = [],
        far: number[] = [],
        sh: number[][] = [[], [], [], []],
        a = at.inst;
      for (let i = 0; i < at.n; i++) {
        const x = a[i * 12],
          y = a[i * 12 + 1],
          z = a[i * 12 + 2],
          R = at.extra[i],
          d = Math.sqrt((x - cp[0]) ** 2 + (y - cp[1]) ** 2 + (z - cp[2]) ** 2);
        if (d > R * 230 + 12) continue;
        if (sees(V, x, y, z, R)) (d < R * 16 ? near : far).push(i);
        for (let c = 0; c < 4; c++) if (R > V.cas[c].tex * 5 && reaches(c, x, y, z, R)) sh[c].push(i);
      }
      emit(out.mesh, hi, run(a, near, always));
      emit(out.mesh, lo, run(a, far, always));
      sh.forEach((s, c) => emit(out.shMesh[c], lo, run(a, s, always)));
    }
    for (const { mesh, at } of assets.props) {
      const see: number[] = [],
        far: number[] = [],
        sh: number[][] = [[], [], [], []],
        low = mesh.low ?? mesh,
        a = at.inst;
      for (let i = 0; i < at.n; i++) {
        const x = a[i * 12],
          y = a[i * 12 + 1],
          z = a[i * 12 + 2],
          R = mesh.radius * a[i * 12 + 3],
          d = Math.sqrt((x - cp[0]) ** 2 + (y - cp[1]) ** 2 + (z - cp[2]) ** 2);
        if (d > R * 260) continue;
        if (sees(V, x, y, z, R)) (d < R * q.propNear ? see : far).push(i);
        for (let c = 0; c < 4; c++) if (R > V.cas[c].tex * 4 && reaches(c, x, y, z, R)) sh[c].push(i);
      }
      emit(out.mesh, mesh, run(a, see, always));
      emit(out.mesh, low, run(a, far, always));
      sh.forEach((s, c) => emit(out.shMesh[c], c === 0 && !q.plainShadows ? mesh : (mesh.shadow ?? mesh), run(a, s, always)));
    }
    if (this.full) {
      this.#forget();
      if (!tight) return this.cull(V, shadows, true);
    }
    const g = this.gpu.g;
    g.bindBuffer(g.ARRAY_BUFFER, this.buffer);
    g.bufferData(g.ARRAY_BUFFER, this.data.subarray(0, Math.max(12, this.top * 12)), g.STREAM_DRAW);
    return out;
  }

  // ---------------------------------------------------------------- drawing
  #draw(list: Run[]) {
    const g = this.gpu.g;
    for (const d of list) {
      g.bindVertexArray(this.#vao(d.mesh, d.off));
      g.drawElementsInstanced(g.TRIANGLES, d.mesh.count, g.UNSIGNED_INT, 0, d.n);
    }
  }
  /** Rocks, props and near trees into the g-buffer */
  draw(D: DrawLists) {
    const G = this.gpu,
      T = this.assets.tex,
      mat = { C: T.matColor, Nn: T.matNormal, noise: T.noise2D, H: T.height };
    G.use('mesh', mat);
    this.#draw(D.mesh);
    G.use('tree', mat);
    this.#draw(D.wood);
    G.use('leaf', { noise: T.noise2D, F0: T.fol0, F1: T.fol1, H: T.height });
    this.#draw(D.leaf);
  }
  drawImpostors(D: DrawLists) {
    const G = this.gpu,
      g = G.g,
      T = this.assets.tex,
      M = this.assets.models;
    G.use('impostor', { A: this.impA, B: this.impB, noise: T.noise2D }, { rows: ['1f', M.length] });
    for (const d of D.imp) {
      const m = M[d.k];
      G.uniforms({ dim: ['4f', [m.w, m.h, d.k, m.kind]] });
      g.bindVertexArray(this.#vao(null, d.off));
      g.drawArraysInstanced(g.TRIANGLES, 0, 6, d.n);
    }
  }
  drawShadow(D: DrawLists, c: number, vp: Uniforms) {
    const G = this.gpu,
      T = this.assets.tex;
    G.use('shMesh', {}, vp);
    this.#draw(D.shMesh[c]);
    G.use('shTree', { noise: T.noise2D, H: T.height }, vp);
    this.#draw(D.shWood[c]);
    G.use('shLeaf', { noise: T.noise2D, F0: T.fol0, H: T.height }, vp);
    this.#draw(D.shLeaf[c]);
  }

  /** Every species from eight sides, q.impostor pixels square each: colour and normals, one row per species */
  #bakeImpostors() {
    const G = this.gpu,
      g = G.g,
      T = this.assets.tex,
      M = this.assets.models,
      px = this.q.impostor,
      mips = Math.log2(px) - 2,
      w = 8 * px,
      h = px * M.length,
      depth = G.tex('DEPTH_COMPONENT32F', w, h);
    this.impA = G.tex('RGBA8', w, h, { mips });
    this.impB = G.tex('RGBA8', w, h, { mips });
    G.target([this.impA, this.impB], depth);
    G.depth(true, g.GEQUAL);
    g.clearColor(0, 0, 0, 0);
    g.clearDepth(0);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    G.use('bake', { C: T.matColor, F0: T.fol0, F1: T.fol1 });
    M.forEach((m, row) => {
      const s = Math.max(m.w * 2, m.h);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * 2 * Math.PI,
          dir: Vec3 = [Math.cos(a), 0, Math.sin(a)];
        g.viewport(k * px, row * px, px, px);
        G.uniforms({ vp: ['m4', matMul(ortho(s / 2, s / 2, 0.1, 200), viewMatrix([dir[0] * 100, s / 2, dir[2] * 100], mul(dir, -1)))] });
        for (const x of [m.wood[0], m.leaf[0]]) {
          g.bindVertexArray(x.vao);
          g.drawElements(g.TRIANGLES, x.count, g.UNSIGNED_INT, 0);
        }
      }
    });
    g.bindVertexArray(null);
    G.mipmaps(this.impA);
    G.mipmaps(this.impB);
    G.free(depth);
  }
}
