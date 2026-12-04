// Grass, pampas and lilies. The placement shader runs once per tile of ground; only the plants that exist are kept, in a buffer per tile.
// Every frame then draws the visible tiles. Distance fade and snow are applied in the vertex shader
const MARGIN = 7, BATCH = 90000;

/** Placement without camera, distance or snow. The snow limit of a blade travels in the fraction of b.w */
export const placeOnce = src => {
  const out = src.replaceAll('u.weather.z', '0.0').replace('distance(xz, u.camPos.xz)', '1.0').replace('h2.w, 0.0);', 'h2.w, 0.499 * min(1.0, h2.x / max(m, 1e-4)));');
  if (!out.includes('0.499') || out.includes('distance(xz') || !out.includes('float d = 1.0')) throw new Error('grass_cull changed: update the patch');
  return out;
};
/** Fades with distance and buries blades in snow. Plants without height leave at once */
export const drawTile = src => {
  const out = src.replace(/(layout\(location = 1\) )?in vec4 a1;/, (_, l) => `${l ?? ''}in vec4 a1_; vec4 a1; uniform vec4 U_range; uniform float U_wide;`).replace('void main() {', `void main() {
a1 = a1_; { float kind_ = floor(a1.w), snow_ = u.weather.z, d_ = distance(a0.xz, u.camPos.xz), f_ = 1.0 - smoothstep(U_range.y - U_range.w, U_range.y, d_);
if (U_range.x > 0.0) f_ *= smoothstep(U_range.x, U_range.x + U_range.z, d_);
if (kind_ < 0.5) f_ *= (a1.w / 0.499 > 1.0 - 0.82 * snow_) ? 0.0 : 1.0 - 0.42 * snow_; else if (kind_ > 1.5) f_ *= 1.0 - 0.8 * snow_;
a1.x *= f_; a1.y *= U_wide; a1.w = kind_; if (a1.x < 0.02) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; } }`);
  if (!out.includes('a1_;') || !out.includes('U_range.y')) throw new Error('grass_vs changed: update the patch');
  return out;
};

/** Shuffles the plants of a tile, so that the first part of the buffer is a thinner version of the whole tile */
function mixed(f) {
  const n = f.length / 8, out = new Float32Array(f.length), order = new Uint32Array(n); let seed = 1;
  for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; const k = seed % (i + 1); order[i] = order[k]; order[k] = i; }
  for (let i = 0; i < n; i++) for (let a = 0, o = order[i] * 8; a < 8; a++) out[i * 8 + a] = f[o + a];
  return out;
}

export class Grass {
  /** rings: see renderer.js. Each gets tiles of about r.tile metres */
  constructor(gpu, world, rings) {
    this.density = gpu.light ? 0.68 : 1;        // share of the grass blades that is drawn; the rest get wider
    this.gpu = gpu; this.world = world; this.job = null; this.blades = 0; this.tf = gpu.g.createTransformFeedback(); this.out = gpu.g.createBuffer(); this.cap = 0;
    this.rings = rings.map((r, id) => { const cells = Math.round(r.tile / r.s); return { ...r, id, cells, size: cells * r.s, tiles: new Map() }; });
  }
  #sees(V, x, y, z, r) { for (let k = 0; k < 5; k++) { const p = V.planes[k]; if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) return false; } return true; }
  /** Missing tiles around the camera, nearest first */
  #missing(V, onlyVisible) {
    const [cx, , cz] = V.cam.pos, list = [];
    for (const r of this.rings) {
      const R = r.r1 + (onlyVisible ? 0 : MARGIN), T = r.size, half = T * 0.7072;
      for (let j = Math.floor((cz - R) / T); j <= Math.floor((cz + R) / T); j++) for (let i = Math.floor((cx - R) / T); i <= Math.floor((cx + R) / T); i++) {
        const key = (i + 4096) * 8192 + j + 4096; if (r.tiles.has(key)) continue;
        const x = (i + 0.5) * T, z = (j + 0.5) * T, d = Math.sqrt((x - cx) ** 2 + (z - cz) ** 2); if (d - half > R || d + half < r.r0 - MARGIN) continue;
        if (onlyVisible && !this.#sees(V, x, this.world.heightAt(x, z), z, half + 8)) continue;
        list.push({ r, i, j, key, d: d / r.r1 });
      }
    }
    return list.sort((a, b) => a.d - b.d);
  }
  #start(list) {
    const G = this.gpu, g = G.g, T = this.world.tex, todo = []; let n = 0;
    for (const t of list) { const c = t.r.cells ** 2; if (n && n + c > BATCH) break; todo.push(t); n += c; }
    G.use('grassPlace', { H: T.height, Nt: T.normal, noise: T.noise2D, ctrlT: T.ctrl, treeT: T.treeMap }); g.enable(g.RASTERIZER_DISCARD); g.bindVertexArray(G.emptyVAO);
    if (n > this.cap) { this.cap = Math.max(n, BATCH); g.bindBuffer(g.ARRAY_BUFFER, this.out); g.bufferData(g.ARRAY_BUFFER, this.cap * 32, g.STREAM_READ); g.bindBuffer(g.ARRAY_BUFFER, null); }
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, this.tf); g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, this.out); g.beginTransformFeedback(g.POINTS);
    for (const { r, i, j } of todo) {
      G.uniforms({ outSize: ['3i', [r.cells, r.cells, 1]], 'r.grid': ['4f', [i * r.cells, j * r.cells, r.s, r.kind]], 'r.range': ['4f', [0, 1e9, 0, 1]], 'r.ids': ['4ui', [r.id, 0x7fffffff, 0, 0]] });
      g.drawArrays(g.POINTS, 0, r.cells ** 2);
    }
    g.endTransformFeedback(); g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null); g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null); g.disable(g.RASTERIZER_DISCARD);
    this.job = { todo, n, fence: g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0) }; g.flush();
  }
  /** Reads the finished batch back and keeps the plants that exist */
  #collect() {
    const G = this.gpu, g = G.g, { todo, n, fence } = this.job; g.deleteSync(fence); this.job = null;
    const f = this.read?.length >= n * 8 ? this.read : (this.read = new Float32Array(Math.max(n, BATCH) * 8)); g.bindBuffer(g.COPY_READ_BUFFER, this.out); g.getBufferSubData(g.COPY_READ_BUFFER, 0, f, 0, n * 8); g.bindBuffer(g.COPY_READ_BUFFER, null);
    let at = 0;
    for (const { r, key, i, j } of todo) {
      const end = at + r.cells ** 2 * 8, start = at; let m = start, lo = 1e9, hi = -1e9;
      for (; at < end; at += 8) if (f[at + 4] > 0) { if (m !== at) f.copyWithin(m, at, at + 8); const y = f[m + 1]; if (y < lo) lo = y; if (y > hi) hi = y; m += 8; }
      const t = { n: (m - start) / 8, x: (i + 0.5) * r.size, z: (j + 0.5) * r.size, y: (lo + hi) / 2, rad: 0, vao: null, b: null };
      if (t.n) { t.rad = Math.hypot(r.size * 0.7072, (hi - lo) / 2) + 2; t.vao = g.createVertexArray(); g.bindVertexArray(t.vao); t.b = G.buffer('ARRAY_BUFFER', this.density < 1 ? mixed(f.subarray(start, m)) : f.subarray(start, m)); G.attributes(t.b, 32, [[0, 4], [1, 4]], 1); g.bindVertexArray(null); }
      r.tiles.set(key, t);
    }
  }
  /** now: a camera cut. Everything in view has to exist at once, the rest follows in the next frames */
  update(V, now) {
    const g = this.gpu.g;
    if (now) { if (this.job) this.#collect(); for (let l; (l = this.#missing(V, true)).length;) { this.#start(l); this.#collect(); } }
    if (this.job) { const s = g.clientWaitSync(this.job.fence, 0, 0); if (s === g.TIMEOUT_EXPIRED) return; this.#collect(); }
    const l = this.#missing(V, false); if (l.length) this.#start(l);
    const [cx, , cz] = V.cam.pos;
    for (const r of this.rings) for (const [k, t] of r.tiles) if (Math.max(Math.abs(t.x - cx), Math.abs(t.z - cz)) > r.r1 + MARGIN + r.size * 1.5) { if (t.vao) { g.deleteVertexArray(t.vao); g.deleteBuffer(t.b); } r.tiles.delete(k); }
  }
  draw(V) {
    const G = this.gpu, g = G.g, T = this.world.tex, [cx, , cz] = V.cam.pos; this.blades = 0;
    for (const r of this.rings) {
      const part = r.kind ? 1 : this.density;
      G.use(r.kind ? 'plume' : 'grass', { noise: T.noise2D, Nt: T.normal }, { seg: ['4ui', [r.seg, 0, 0, 0]], range: ['4f', [r.r0, r.r1, r.f0, r.f1]], wide: ['1f', part < 1 ? 1.3 : 1] });
      for (const t of r.tiles.values()) {
        if (!t.n || !this.#sees(V, t.x, t.y, t.z, t.rad)) continue;
        const d = Math.sqrt((t.x - cx) ** 2 + (t.z - cz) ** 2), half = r.size * 0.7072; if (d - half > r.r1 || d + half < r.r0) continue;
        g.bindVertexArray(t.vao); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, r.seg * 2 + (r.kind ? 2 : 1), Math.ceil(t.n * part)); this.blades += Math.ceil(t.n * part);
      }
    }
  }
}
