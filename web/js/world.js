// The valley: exported terrain, models and placement, plus materials that are generated on the GPU at start-up
import { simplify } from './simplify.js';
import { MESH } from './gl.js';
import { breathe, clamp } from './math.js';

export const SIZE = 4096, RES = 2048, MATERIALS = 12;
const KERNELS = ['gen_noise2d', 'gen_waves', 'gen_cloud_noise', 'gen_normals', 'gen_material_color', 'gen_material_normal', 'gen_foliage', 'foliage_mip', 'gen_sun_height'];
const cell = (x, z) => Math.floor(x / 8) * 100003 + Math.floor(z / 8);

export class World {
  constructor(gpu, data) {
    this.gpu = gpu; this.data = data; this.h = data.height(); this.pier = data.meta.pier; this.pagoda = data.meta.pagoda;
    this.path = data.floats('path'); this.lights = data.floats('lights');
    for (const k of KERNELS) gpu.program(k, { fs: k });
    this.#collision(); this.#models();
  }

  // ---------------------------------------------------------------- GPU resources
  /** low: also build simplified versions for distance and for shadows */
  #mesh(name, low = false) {
    const g = this.gpu.g, m = this.data.mesh(name), vao = g.createVertexArray();
    g.bindVertexArray(vao);
    const vb = this.gpu.buffer('ARRAY_BUFFER', m.vertices); this.gpu.attributes(vb, 40, MESH);
    this.gpu.buffer('ELEMENT_ARRAY_BUFFER', m.indices); const out = { name, vao, count: m.indices.length, radius: m.radius };
    if (low) for (const [k, cell, strict] of [['low', this.gpu.light ? 60 : 90, true], ['shadow', this.gpu.light ? 50 : 100, false]]) {
      const ix = simplify(m.vertices, 10, m.indices, m.radius / cell, strict), x = out[k] = { name: `${name}.${k}`, vao: g.createVertexArray(), count: ix.length, radius: m.radius };
      g.bindVertexArray(x.vao); this.gpu.attributes(vb, 40, MESH); this.gpu.buffer('ELEMENT_ARRAY_BUFFER', ix);
    }
   
    g.bindVertexArray(null); return out;
  }
  /** Instances are kept ready to copy: position + scale, quaternion, tint + fade */
  #placed(name, comps) {
    const v = this.data.floats(name), n = v.length / comps, inst = new Float32Array(n * 12), extra = new Float32Array(n * Math.max(1, comps - 11));
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 11; k++) inst[i * 12 + k] = v[i * comps + k];
      for (let k = 11; k < comps; k++) extra[i * (comps - 11) + k - 11] = v[i * comps + k];
    }
    return { n, inst, extra };
  }
  #models() {
    const lod = (k, part) => [0, 1, 2].map(l => this.#mesh(`${part}${k}.${l}`));
    this.models = this.data.meta.models.map((m, k) => ({ ...m, wood: lod(k, 'wood'), leaf: lod(k, 'leaf'), trees: this.#placed(`trees${k}`, 13) }));
    this.rocks = [0, 1, 2, 3, 4, 5].map(k => ({ hi: this.#mesh(`rockHi${k}`), lo: this.#mesh(`rockLo${k}`), at: this.#placed(`rocks${k}`, 12) }));
    this.props = this.data.meta.props.map((_, k) => ({ mesh: this.#mesh(`prop${k}`, true), at: this.#placed(`props${k}`, 11) }));
  }
  /** Call after the shaders are compiled */
  async generate(onProgress) {
    const G = this.gpu, t = {}, tick = async p => { onProgress?.(p); await breathe(); };
    t.height = G.tex('R32F', RES, RES); G.upload(t.height, 'RED', 'FLOAT', this.h);
    const ctrl = new Uint8Array(RES * RES * 4), tree = new Uint8Array(1024 * 1024 * 2);
    for (const [k, n] of [[0, 'x'], [1, 'y'], [3, 'w']]) { const s = this.data.u8('ctrl.' + n); for (let i = 0; i < s.length; i++) ctrl[i * 4 + k] = s[i]; }
    for (let k = 0; k < 2; k++) { const s = this.data.u8('tree.' + k); for (let i = 0; i < s.length; i++) tree[i * 2 + k] = s[i]; }
    t.ctrl = G.tex('RGBA8', RES, RES); G.upload(t.ctrl, 'RGBA', 'UNSIGNED_BYTE', ctrl);
    t.treeMap = G.tex('RG8', 1024, 1024); G.upload(t.treeMap, 'RG', 'UNSIGNED_BYTE', tree);
    await tick(0.1);

    t.noise2D = G.tex('RGBA16F', 512, 512, { mips: 10 }); G.pass('gen_noise2d', t.noise2D); G.mipmaps(t.noise2D);
    t.waves = G.tex('RGBA16F', 512, 512, { mips: 10 }); G.pass('gen_waves', t.waves); G.mipmaps(t.waves);
    t.normal = G.tex('RG16F', RES, RES); G.pass('gen_normals', t.normal, { h: t.height });
    t.sunHeight = G.tex('R32F', 1024, 1024);
    t.noise3D = G.tex('RGBA8', 128, 128, { depth: 128 });
    for (let z = 0; z < 128; z++) { G.pass('gen_cloud_noise', [t.noise3D, z]); if (z % 16 === 15) await tick(0.1 + 0.2 * z / 128); }

    const ms = G.light ? 512 : 1024, mm = { layers: MATERIALS, mips: G.light ? 10 : 11 }; t.matColor = G.tex('RGBA8', ms, ms, mm); t.matNormal = G.tex('RGBA8', ms, ms, mm);
    for (let l = 0; l < MATERIALS; l++) { G.pass('gen_material_color', [t.matColor, l], {}, { layer: ['1ui', l] }); await tick(0.3 + 0.3 * l / MATERIALS); }
    for (let l = 0; l < MATERIALS; l++) { G.pass('gen_material_normal', [t.matNormal, l], { c: t.matColor }, { layer: ['1ui', l] }); await tick(0.6 + 0.3 * l / MATERIALS); }
    G.mipmaps(t.matColor); G.mipmaps(t.matNormal);

    t.fol0 = G.tex('RGBA8', 1024, 1024, { layers: 4, mips: 8 }); t.fol1 = G.tex('RGBA8', 1024, 1024, { layers: 4, mips: 8 });
    for (let l = 0; l < 4; l++) { G.pass('gen_foliage', [[t.fol0, l], [t.fol1, l]], {}, { layer: ['1ui', l] }); await tick(0.9 + 0.02 * l); }
    G.mipmaps(t.fol1); this.#foliageMips(t.fol0);
    this.tex = t; await tick(1);
  }
  /** Coverage-preserving mip chain: every level reads the one above it, so the readable range is narrowed meanwhile */
  #foliageMips(x) {
    const g = this.gpu.g, range = (a, b) => { g.activeTexture(g.TEXTURE0); g.bindTexture(x.target, x.t); g.texParameteri(x.target, g.TEXTURE_BASE_LEVEL, a); g.texParameteri(x.target, g.TEXTURE_MAX_LEVEL, b); };
    for (let m = 1; m < x.mips; m++) { range(m - 1, m - 1); for (let l = 0; l < 4; l++) this.gpu.pass('foliage_mip', [x, l, m], { s0: x }, { k: ['4ui', [l, 0, 0, 0]] }); }
    range(0, x.mips - 1);
  }
  updateSun(dir) { this.gpu.pass('gen_sun_height', this.tex.sunHeight, { h: this.tex.height }, { sun: ['4f', [...dir, 0]] }); }

  // ---------------------------------------------------------------- height and collision
  /** Same cubic B-spline as heightAt() in the shaders */
  heightAt(x, z) {
    const n = RES, sx = (x / SIZE + 0.5) * n - 0.5, sz = (z / SIZE + 0.5) * n - 0.5, ix = Math.floor(sx), iz = Math.floor(sz), fx = sx - ix, fz = sz - iz;
    let r = 0;
    for (let j = 0; j < 4; j++) {
      const row = clamp(iz + j - 1, 0, n - 1) * n;
      let s = 0;
      for (let i = 0; i < 4; i++) s += spline(i, fx) * this.h[row + clamp(ix + i - 1, 0, n - 1)];
      r += s * spline(j, fz);
    }
    return r;
  }
  /** Walkable height: terrain, pier deck and pagoda terrace */
  ground(x, z) {
    let y = this.heightAt(x, z);
    const [px, py, pz] = this.pier, [gx, gy, gz] = this.pagoda;
    if (Math.abs(x - px) < 1.15 && z < pz + 0.2 && z > pz - 14) y = Math.max(y, py + 0.65);
    const dx = x - gx, dz = z - gz, c = Math.cos(-0.12), s = Math.sin(-0.12), qx = c * dx + s * dz, qz = -s * dx + c * dz;
    if (Math.max(Math.abs(qx), Math.abs(qz)) < 10.9) y = Math.max(y, gy + 0.92);
    else if (Math.abs(qx) < 2.6 && qz > 10 && qz < 13.4) y = Math.max(y, gy + 0.94 - (qz - 10.9) * 0.75);
    return y;
  }
  /** Highest walkable surface within a hand's width, never below the water: what the camera has to stay above */
  floorNear(x, z) { const e = 0.22; return Math.max(this.ground(x, z), this.ground(x + e, z), this.ground(x - e, z), this.ground(x, z + e), this.ground(x, z - e), 0); }
  #collision() {
    const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    this.colGrid = new Map(); this.camGrid = new Map();
    const c = this.data.floats('colliders'), o = this.data.floats('obstacles');
    for (let i = 0; i < c.length; i += 3) push(this.colGrid, cell(c[i], c[i + 1]), [c[i], c[i + 1], c[i + 2]]);
    for (let i = 0; i < o.length; i += 4) {                      // spheres: xyz, radius. Cylinders: x, top, z, -radius
      const v = [o[i], o[i + 1], o[i + 2], o[i + 3]], r = Math.abs(v[3]) + 0.5;
      for (let x = Math.floor((v[0] - r) / 8); x <= Math.floor((v[0] + r) / 8); x++)
        for (let z = Math.floor((v[2] - r) / 8); z <= Math.floor((v[2] + r) / 8); z++) push(this.camGrid, x * 100003 + z, v);
    }
  }
  /** Is a sphere of radius m at p inside a rock, trunk, lantern or building? */
  blocked(p, m, trunks = true) {
    for (const o of this.camGrid.get(cell(p[0], p[2])) ?? []) {
      const dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2];
      if (o[3] > 0) { if (dx * dx + dy * dy + dz * dz < (o[3] + m) ** 2) return true; }
      else if ((trunks || o[3] < -2) && p[1] < o[1] + m && dx * dx + dz * dz < (m - o[3]) ** 2) return true;
    }
    return false;
  }
  collide(p, r) {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++)
      for (const c of this.colGrid.get((Math.floor(p[0] / 8) + a) * 100003 + Math.floor(p[2] / 8) + b) ?? []) {
        const dx = p[0] - c[0], dz = p[2] - c[1], l = Math.hypot(dx, dz), m = c[2] + r;
        if (l < m && l > 1e-4) { p[0] = c[0] + dx / l * m; p[2] = c[1] + dz / l * m; }
      }
  }
}
function spline(i, f) {
  const g = 1 - f;
  return (i === 0 ? g * g * g : i === 1 ? 4 - 6 * f * f + 3 * f * f * f : i === 2 ? 4 - 6 * g * g + 3 * g * g * g : f * f * f) / 6;
}
