// The valley, generated at start-up: the shape of the land (terrain.ts), trees, rocks and buildings (nature.ts, buildings.ts),
// where they stand (placement.ts), and the textures they are painted with (src/shaders/worldgen.glsl)
import { simplify } from './simplify.js';
import { MESH, type GPU, type Tex } from '../render/gl.js';
import type { Nums, Vec3 } from '../math.js';
import { breathe } from '../breathe.js';
import { RES, TERRAIN_KERNELS, heightAt, shapeTerrain } from './terrain.js';
import { makeBroadleaf, makeCedar, makeRock, makeShrub, type Kind, type TreeModel } from './nature.js';
import { PAGODA_YAW, makeLantern, makePagoda, makePier, makeStep, makeTorii } from './buildings.js';
import { place } from './placement.js';
import { Path } from './path.js';
import { chooseSites, plans, type Plan, type Site } from './village.js';
import { solidOf, toWorld, type Footing, type Parts, type Placement } from './parts.js';
import { Collision, type Obstacle } from './collision.js';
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

export const MATERIALS = 12;
const KERNELS = [...TERRAIN_KERNELS, 'gen_noise2d', 'gen_waves', 'gen_cloud_noise', 'gen_material_color', 'gen_material_normal', 'gen_foliage', 'foliage_mip', 'gen_sun_height'];
/** The species: five broadleaf trees (maples and ginkgos), three cedars, two shrubs */
const species = (): TreeModel[] => [
  makeBroadleaf(11, 0, 10, 1.15), makeBroadleaf(23, 0, 8, 1.3), makeBroadleaf(37, 0, 11.5, 1.05), makeBroadleaf(41, 1, 13, 0.92), makeBroadleaf(59, 1, 11, 1.0),
  makeCedar(61, 21), makeCedar(73, 25), makeCedar(89, 17), makeShrub(98), makeShrub(99)];
const ROCK_FLATNESS = [0.75, 0.6, 0.95, 0.5, 1.2, 0.7];

export class World {
  readonly pagoda: Vec3 = [-130, 46, -262];
  /** set by generate(): terrain heights (RES x RES), the path, lanterns (position, radius, colour) */
  h: Float32Array = new Float32Array(RES * RES); path = new Path(new Float32Array(0)); lights: Float32Array = new Float32Array(0); pier: Vec3 = [0, 0, 0];
  models: Model[] = []; rocks: { hi: Mesh, lo: Mesh, at: Placed }[] = []; props: { mesh: Mesh, at: Placed }[] = [];
  tex!: WorldTextures;
  /** what can be stood on and what is in the way */
  readonly collision = new Collision((x, z) => this.heightAt(x, z));
  /** the buildings (village.ts): their plans, where they stand, and their rooms: centre xyz, yaw, half size xyz, 1 per room */
  plans: Plan[] = []; sites: Site[] = []; rooms = new Float32Array(0);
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
    const village = this.plans = plans(), pagoda = makePagoda(), pier = makePier();
    const props = [pagoda.mesh, makeTorii(true), makeTorii(false), makeStep(), makeLantern(), pier.mesh, ...village.map(p => p.mesh)];
    await tick('Planting them', 0.15);
    const at = place(this.h, this.path, kinds, this.pagoda, this.sites, village);
    this.pier = at.pier; this.#collision(at.colliders, at.obstacles);
    const lights = [...at.lights], rooms: number[] = [], [px, py, pz] = this.pagoda;
    this.#build({ x: px, y: py, z: pz, yaw: PAGODA_YAW }, pagoda, lights, rooms); this.#build({ x: this.pier[0], y: this.pier[1], z: this.pier[2], yaw: 0 }, pier, lights, rooms);
    for (const s of this.sites) this.#build(s, village[s.plan], lights, rooms);
    this.lights = new Float32Array(lights); this.rooms = new Float32Array(rooms);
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
  /** A building into the world: its walls and floors into collision, its rooms and lamps onto the lists */
  #build(at: Placement, p: Parts, lights: number[], rooms: number[]) {
    for (const b of p.solids) this.collision.addWall(solidOf(at, b));
    for (const b of p.floors) this.collision.addFloor(solidOf(at, b));
    for (const b of p.rooms) rooms.push(...toWorld(at, b.c), at.yaw, ...b.h, 1);
    for (let i = 0; i < p.lights.length; i += 7) lights.push(...toWorld(at, [p.lights[i], p.lights[i + 1], p.lights[i + 2]]), ...p.lights.slice(i + 3, i + 7));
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
  /** What a foot at x, z lands on: a floor, shallow water, the path or grass */
  footing(x: number, z: number): Footing {
    const f = this.collision.floorAt(x, z), land = this.heightAt(x, z);
    if (f && f.top >= land - 0.01) return f.floor.footing ?? 'wood';
    if (land < 0.05) return 'water';
    const c = this.path.closest(x, z); return c.d < c.width ? 'path' : 'grass';
  }
  /** Is p inside one of the buildings' rooms? */
  indoors(p: Vec3) {
    const R = this.rooms;
    for (let k = 0; k < R.length; k += 8) {
      const dx = p[0] - R[k], dz = p[2] - R[k + 2], c = Math.cos(R[k + 3]), s = Math.sin(R[k + 3]);
      if (Math.abs(c * dx - s * dz) < R[k + 4] && Math.abs(s * dx + c * dz) < R[k + 6] && Math.abs(p[1] - R[k + 1]) < R[k + 5]) return true;
    }
    return false;
  }
  /** Round posts for walking (x, z, radius) and obstacles for the camera (x, y, z, ±radius), from placement */
  #collision(posts: number[], obstacles: number[]) {
    for (let i = 0; i < posts.length; i += 3) this.collision.addPost(posts[i], posts[i + 1], posts[i + 2]);
    for (let i = 0; i < obstacles.length; i += 4) this.collision.addObstacle(obstacles.slice(i, i + 4) as Obstacle);
  }
}
