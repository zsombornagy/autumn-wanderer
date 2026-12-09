// The valley, generated at start-up: the shape of the land (terrain.ts), trees, rocks and buildings (nature.ts, buildings.ts),
// where they stand (placement.ts), and the textures they are painted with (src/shaders/worldgen.glsl)
import { simplify } from './simplify.js';
import { MESH, type GPU, type Tex } from '../render/gl.js';
import { breathe, clamp, type Nums, type Vec3 } from '../math.js';
import { RES, TERRAIN_KERNELS, heightAt, shapeTerrain } from './terrain.js';
import { makeBroadleaf, makeCedar, makeRock, makeShrub, type Kind, type TreeModel } from './nature.js';
import { makeLantern, makePagoda, makePier, makeStep, makeTorii } from './buildings.js';
import { place } from './placement.js';
import { chooseSites, local, plans, solidOf, toWorld, type Site, type Solid } from './village.js';
import type { Mesh as Shape } from './mesh.js';
import type { Quality } from '../quality.js';

/** A mesh on the GPU. low and shadow are simplified versions, for distance and for shadows */
export interface Mesh { name: string; vao: WebGLVertexArrayObject; vb: WebGLBuffer; ib: WebGLBuffer; count: number; radius: number; low?: Mesh; shadow?: Mesh }
/** Instances ready to copy, 12 floats each: position + scale, quaternion, tint + fade. extra: per-instance values that are not drawn */
export interface Placed { n: number; inst: Float32Array; extra: Float32Array }
/** A tree species: three levels of detail for wood and leaves, its size, and where it grows */
export interface Model { kind: Kind; w: number; h: number; wood: Mesh[]; leaf: Mesh[]; trees: Placed }
export interface WorldTextures {
  height: Tex; ctrl: Tex; treeMap: Tex; noise2D: Tex; waves: Tex; normal: Tex; sunHeight: Tex; noise3D: Tex;
  matColor: Tex; matNormal: Tex; fol0: Tex; fol1: Tex;
}
/** Obstacles for the camera: a sphere [x, y, z, radius] or a cylinder [x, top, z, -radius] */
type Obstacle = [number, number, number, number];

export const MATERIALS = 12;
const KERNELS = [...TERRAIN_KERNELS, 'gen_noise2d', 'gen_waves', 'gen_cloud_noise', 'gen_material_color', 'gen_material_normal', 'gen_foliage', 'foliage_mip', 'gen_sun_height'];
const cell = (x: number, z: number) => Math.floor(x / 8) * 100003 + Math.floor(z / 8);
/** The species: five broadleaf trees (maples and ginkgos), three cedars, two shrubs */
const species = (): TreeModel[] => [
  makeBroadleaf(11, 0, 10, 1.15), makeBroadleaf(23, 0, 8, 1.3), makeBroadleaf(37, 0, 11.5, 1.05), makeBroadleaf(41, 1, 13, 0.92), makeBroadleaf(59, 1, 11, 1.0),
  makeCedar(61, 21), makeCedar(73, 25), makeCedar(89, 17), makeShrub(98), makeShrub(99)];
const ROCK_FLATNESS = [0.75, 0.6, 0.95, 0.5, 1.2, 0.7];

export class World {
  readonly pagoda: Vec3 = [-130, 46, -262];
  /** set by generate(): terrain heights (RES x RES), the path (x, y, z, half width per point), lanterns (position, radius, colour) */
  h: Float32Array = new Float32Array(RES * RES); path: Float32Array = new Float32Array(0); lights: Float32Array = new Float32Array(0); pier: Vec3 = [0, 0, 0];
  models: Model[] = []; rocks: { hi: Mesh, lo: Mesh, at: Placed }[] = []; props: { mesh: Mesh, at: Placed }[] = [];
  tex!: WorldTextures;
  private readonly colGrid = new Map<number, Vec3[]>(); private readonly camGrid = new Map<number, Obstacle[]>();
  /** the buildings (village.ts): where they stand, their walls and floors by 8 m cell, and their rooms: centre xyz, yaw, half size xyz, 1 per room */
  sites: Site[] = []; rooms = new Float32Array(0);
  private readonly solidGrid = new Map<number, Solid[]>(); private readonly floorGrid = new Map<number, Solid[]>();
  constructor(readonly gpu: GPU, readonly q: Quality) { for (const k of KERNELS) gpu.program(k, { fs: k }); }

  // ---------------------------------------------------------------- GPU resources
  /** low: also build simplified versions for distance and for shadows */
  #mesh(name: string, shape: Shape, low = false): Mesh {
    const g = this.gpu.g, m = shape.build(), vao = g.createVertexArray();
    g.bindVertexArray(vao);
    const vb = this.gpu.buffer('ARRAY_BUFFER', m.vertices); this.gpu.attributes(vb, 40, MESH);
    const ib = this.gpu.buffer('ELEMENT_ARRAY_BUFFER', m.indices), out: Mesh = { name, vao, vb, ib, count: m.indices.length, radius: m.radius };
    if (low) for (const [k, cell, strict] of [['low', this.q.lowCells, true], ['shadow', this.q.shadowCells, false]] as const) {
      const ix = simplify(m.vertices, 10, m.indices, m.radius / cell, strict), vao = g.createVertexArray();
      g.bindVertexArray(vao); this.gpu.attributes(vb, 40, MESH);
      out[k] = { name: `${name}.${k}`, vao, vb, ib: this.gpu.buffer('ELEMENT_ARRAY_BUFFER', ix), count: ix.length, radius: m.radius };
    }
    g.bindVertexArray(null); return out;
  }
  /** Instances are kept ready to copy: position + scale, quaternion, tint + fade */
  #placed(v: number[], comps: number): Placed {
    const n = v.length / comps, inst = new Float32Array(n * 12), extra = new Float32Array(n * Math.max(1, comps - 11));
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 11; k++) inst[i * 12 + k] = v[i * comps + k];
      for (let k = 11; k < comps; k++) extra[i * (comps - 11) + k - 11] = v[i * comps + k];
    }
    return { n, inst, extra };
  }
  /** Call after the shaders are compiled. sunDir: the terrain opens towards the evening sun */
  async generate(sunDir: Vec3, onProgress?: (text: string, part: number) => void) {
    const G = this.gpu, t: Partial<WorldTextures> = {}, tick = async (text: string, p: number) => { onProgress?.(text, p); await breathe(); };
    await tick('Raising the valley', 0);
    const chosen = { sites: [] as Site[] }, land = shapeTerrain(G, sunDir, this.pagoda, (h, path) => { const c = chooseSites(h, path, this.pagoda); chosen.sites = c.sites; return c.pads; }); this.sites = chosen.sites; this.h = land.h; this.path = land.path; t.height = land.height; t.normal = land.normal; t.ctrl = land.ctrl;
    await tick('Growing trees', 0.1);
    const kinds = species(), rocks = ROCK_FLATNESS.map((f, k) => [makeRock(100 + k * 7, 5, f), makeRock(100 + k * 7, 3, f)]);
    const village = plans(), props = [makePagoda(), makeTorii(true), makeTorii(false), makeStep(), makeLantern(), makePier(), ...village.map(p => p.mesh)];
    await tick('Planting them', 0.15);
    const at = place(this.h, this.path, kinds, this.pagoda, this.sites, village);
    this.pier = at.pier; this.#collision(at.colliders, at.obstacles);
    this.lights = new Float32Array([...at.lights, ...this.#buildings(village)]);
    this.models = kinds.map((m, k) => ({ kind: m.kind, w: m.size[0], h: m.size[1], wood: m.wood.map((x, l) => this.#mesh(`wood${k}.${l}`, x)), leaf: m.leaf.map((x, l) => this.#mesh(`leaf${k}.${l}`, x)), trees: this.#placed(at.trees[k], 13) }));
    this.rocks = rocks.map(([hi, lo], k) => ({ hi: this.#mesh(`rockHi${k}`, hi), lo: this.#mesh(`rockLo${k}`, lo), at: this.#placed(at.rocks[k], 12) }));
    this.props = props.map((m, k) => ({ mesh: this.#mesh(`prop${k}`, m, true), at: this.#placed(at.props[k], 11) }));
    G.upload(t.treeMap = G.tex('RG8', 1024, 1024), 'RG', 'UNSIGNED_BYTE', at.treeMap);
    await tick('Painting stone, bark and leaves', 0.25);

    const noise2D = t.noise2D = G.tex('RGBA16F', 512, 512, { mips: 10 }); G.pass('gen_noise2d', noise2D); G.mipmaps(noise2D);
    const waves = t.waves = G.tex('RGBA16F', 512, 512, { mips: 10 }); G.pass('gen_waves', waves); G.mipmaps(waves);
    t.sunHeight = G.tex('R32F', 1024, 1024);
    const noise3D = t.noise3D = G.tex('RGBA8', 128, 128, { depth: 128 });
    for (let z = 0; z < 128; z++) { G.pass('gen_cloud_noise', [noise3D, z]); if (z % 16 === 15) await tick('Painting stone, bark and leaves', 0.25 + 0.15 * z / 128); }

    const ms = this.q.materialSize, mm = { layers: MATERIALS, mips: this.q.materialMips }, matColor = t.matColor = G.tex('RGBA8', ms, ms, mm), matNormal = t.matNormal = G.tex('RGBA8', ms, ms, mm);
    for (let l = 0; l < MATERIALS; l++) { G.pass('gen_material_color', [matColor, l], {}, { layer: ['1ui', l] }); await tick('Painting stone, bark and leaves', 0.4 + 0.25 * l / MATERIALS); }
    for (let l = 0; l < MATERIALS; l++) { G.pass('gen_material_normal', [matNormal, l], { c: matColor }, { layer: ['1ui', l] }); await tick('Painting stone, bark and leaves', 0.65 + 0.25 * l / MATERIALS); }
    G.mipmaps(matColor); G.mipmaps(matNormal);

    const fol0 = t.fol0 = G.tex('RGBA8', 1024, 1024, { layers: 4, mips: 8 }), fol1 = t.fol1 = G.tex('RGBA8', 1024, 1024, { layers: 4, mips: 8 });
    for (let l = 0; l < 4; l++) { G.pass('gen_foliage', [[fol0, l], [fol1, l]], {}, { layer: ['1ui', l] }); await tick('Painting stone, bark and leaves', 0.9 + 0.02 * l); }
    G.mipmaps(fol1); this.#foliageMips(fol0);
    this.tex = t as WorldTextures; await tick('Painting stone, bark and leaves', 1);
  }
  /** Walls, floors and rooms of the buildings into the world. Returns their lamps */
  #buildings(village: ReturnType<typeof plans>) {
    const lights: number[] = [], rooms: number[] = [];
    const reg = (m: Map<number, Solid[]>, o: Solid) => {
      const r = Math.hypot(o.hx, o.hz) + 0.6;
      for (let x = Math.floor((o.x - r) / 8); x <= Math.floor((o.x + r) / 8); x++) for (let z = Math.floor((o.z - r) / 8); z <= Math.floor((o.z + r) / 8); z++) { const k = x * 100003 + z, a = m.get(k); if (a) a.push(o); else m.set(k, [o]); }
    };
    for (const s of this.sites) {
      const p = village[s.plan];
      for (const b of p.solids) reg(this.solidGrid, solidOf(s, b));
      for (const b of p.floors) reg(this.floorGrid, solidOf(s, b));
      for (const b of p.rooms) rooms.push(...toWorld(s, b.c), s.yaw, ...b.h, 1);
      for (let i = 0; i < p.lights.length; i += 7) lights.push(...toWorld(s, [p.lights[i], p.lights[i + 1], p.lights[i + 2]]), ...p.lights.slice(i + 3, i + 7));
    }
    this.rooms = new Float32Array(rooms); return lights;
  }
  /** Coverage-preserving mip chain: every level reads the one above it, so the readable range is narrowed meanwhile */
  #foliageMips(x: Tex) {
    const g = this.gpu.g, range = (a: number, b: number) => { this.gpu.unit0(x); g.texParameteri(x.target, g.TEXTURE_BASE_LEVEL, a); g.texParameteri(x.target, g.TEXTURE_MAX_LEVEL, b); };
    for (let m = 1; m < x.mips; m++) { range(m - 1, m - 1); for (let l = 0; l < 4; l++) this.gpu.pass('foliage_mip', [x, l, m], { s0: x }, { k: ['4ui', [l, 0, 0, 0]] }); }
    range(0, x.mips - 1);
  }
  updateSun(dir: Nums) { this.gpu.pass('gen_sun_height', this.tex.sunHeight, { h: this.tex.height }, { sun: ['4f', [dir[0], dir[1], dir[2], 0]] }); }

  // ---------------------------------------------------------------- height and collision
  heightAt(x: number, z: number) { return heightAt(this.h, x, z); }
  /** Walkable height: terrain, pier deck, pagoda terrace and the floors of buildings */
  ground(x: number, z: number) {
    let y = this.heightAt(x, z);
    for (const f of this.floorGrid.get(cell(x, z)) ?? []) { const [lx, lz] = local(f, x, z); if (Math.abs(lx) <= f.hx && Math.abs(lz) <= f.hz) y = Math.max(y, f.y1); }
    const [px, py, pz] = this.pier, [gx, gy, gz] = this.pagoda;
    if (Math.abs(x - px) < 1.15 && z < pz + 0.2 && z > pz - 14) y = Math.max(y, py + 0.65);
    const dx = x - gx, dz = z - gz, c = Math.cos(-0.12), s = Math.sin(-0.12), qx = c * dx + s * dz, qz = -s * dx + c * dz;
    if (Math.max(Math.abs(qx), Math.abs(qz)) < 10.9) y = Math.max(y, gy + 0.92);
    else if (Math.abs(qx) < 2.6 && qz > 10 && qz < 13.4) y = Math.max(y, gy + 0.94 - (qz - 10.9) * 0.75);
    return y;
  }
  /** Highest walkable surface within a hand's width, never below the water: what the camera has to stay above */
  floorNear(x: number, z: number) { const e = 0.22; return Math.max(this.ground(x, z), this.ground(x + e, z), this.ground(x - e, z), this.ground(x, z + e), this.ground(x, z - e), 0); }
  #collision(c: number[], o: number[]) {
    const push = <T>(m: Map<number, T[]>, k: number, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    for (let i = 0; i < c.length; i += 3) push(this.colGrid, cell(c[i], c[i + 1]), [c[i], c[i + 1], c[i + 2]]);
    for (let i = 0; i < o.length; i += 4) {
      const v: Obstacle = [o[i], o[i + 1], o[i + 2], o[i + 3]], r = Math.abs(v[3]) + 0.5;
      for (let x = Math.floor((v[0] - r) / 8); x <= Math.floor((v[0] + r) / 8); x++)
        for (let z = Math.floor((v[2] - r) / 8); z <= Math.floor((v[2] + r) / 8); z++) push(this.camGrid, x * 100003 + z, v);
    }
  }
  /** Is a sphere of radius m at p inside a rock, trunk, lantern or building? */
  blocked(p: Nums, m: number, trunks = true) {
    for (const o of this.camGrid.get(cell(p[0], p[2])) ?? []) {
      const dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2];
      if (o[3] > 0) { if (dx * dx + dy * dy + dz * dz < (o[3] + m) ** 2) return true; }
      else if ((trunks || o[3] < -2) && p[1] < o[1] + m && dx * dx + dz * dz < (m - o[3]) ** 2) return true;
    }
    for (const o of this.solidGrid.get(cell(p[0], p[2])) ?? []) {
      const dy = Math.max(o.y0 - p[1], 0, p[1] - o.y1); if (dy >= m) continue;
      const [lx, lz] = local(o, p[0], p[2]), dx = Math.max(Math.abs(lx) - o.hx, 0), dz = Math.max(Math.abs(lz) - o.hz, 0);
      if (dx * dx + dy * dy + dz * dz < m * m) return true;
    }
    return false;
  }
  /** Pushes p out of tree trunks and other round colliders, and out of the walls of buildings that stand between its feet (above a step) and its head */
  collide(p: Vec3, r: number) {
    // twice: where two walls meet, being pushed out of one can put it into the other
    for (let pass = 0; pass < 2; pass++) for (const o of this.solidGrid.get(cell(p[0], p[2])) ?? []) {
      if (o.y0 > p[1] + 1.7 || o.y1 < p[1] + 0.36) continue;
      const [lx, lz] = local(o, p[0], p[2]), qx = clamp(lx, -o.hx, o.hx), qz = clamp(lz, -o.hz, o.hz), dx = lx - qx, dz = lz - qz, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      let nx = lx, nz = lz;
      if (d > 1e-5) { nx = qx + dx / d * r; nz = qz + dz / d * r; }
      else if (o.hx - Math.abs(lx) < o.hz - Math.abs(lz)) nx = (lx < 0 ? -1 : 1) * (o.hx + r);         // inside: out through the nearest side
      else nz = (lz < 0 ? -1 : 1) * (o.hz + r);
      p[0] = o.x + o.c * nx + o.s * nz; p[2] = o.z - o.s * nx + o.c * nz;
    }
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++)
      for (const c of this.colGrid.get((Math.floor(p[0] / 8) + a) * 100003 + Math.floor(p[2] / 8) + b) ?? []) {
        const dx = p[0] - c[0], dz = p[2] - c[1], l = Math.hypot(dx, dz), m = c[2] + r;
        if (l < m && l > 1e-4) { p[0] = c[0] + dx / l * m; p[2] = c[1] + dz / l * m; }
      }
  }
}
