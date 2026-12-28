// The world on the GPU. Generating it: the land is shaped by the worldgen kernels and its heights read back, the World (world/world.ts) is
// built on them, and its shapes and instances are uploaded; then the textures are painted: noise, waves, cloud noise, materials, foliage.
// The render parts draw from here, and ask the World (assets.world) what they need to know about places
import { MESH, type GPU, type Tex } from './gl.js';
import { norm, type Nums, type Vec3 } from '../math.js';
import { breathe } from '../breathe.js';
import { RES, layPath } from '../world/terrain.js';
import { Path } from '../world/path.js';
import { chooseSites, type Site } from '../world/village.js';
import { PAGODA, World, type Placed } from '../world/world.js';
import type { Kind } from '../world/nature.js';
import { fewerLeaves } from '../world/nature.js';
import { buildInBackground, withSimpler, type Buildings, type Cells, type Shape } from '../world/builders.js';
import type { Quality } from '../quality.js';

/** A mesh on the GPU. low and shadow are simplified versions, for distance and for shadows */
export interface Mesh {
  name: string;
  vao: WebGLVertexArrayObject;
  vb: WebGLBuffer;
  ib: WebGLBuffer;
  count: number;
  radius: number;
  low?: Mesh;
  shadow?: Mesh;
}
/** A tree species on the GPU: three levels of detail for wood and leaves, its size, and where it grows */
export interface Model {
  kind: Kind;
  w: number;
  h: number;
  wood: Mesh[];
  leaf: Mesh[];
  /** the leaves for shadows, where fewer do (quality.ts) */
  leafShadow?: Mesh;
  trees: Placed;
}
export interface WorldTextures {
  height: Tex;
  ctrl: Tex;
  treeMap: Tex;
  noise2D: Tex;
  waves: Tex;
  normal: Tex;
  sunHeight: Tex;
  noise3D: Tex;
  matColor: Tex;
  matNormal: Tex;
  fol0: Tex;
  fol1: Tex;
}
/** Material layers in matColor and matNormal (MAT in mesh.ts and worldgen.glsl) */
export const MATERIALS = 15;
const KERNELS = [
  'gen_height_base',
  'gen_height_erode',
  'gen_height_final',
  'gen_normals',
  'gen_noise2d',
  'gen_waves',
  'gen_cloud_noise',
  'gen_material_color',
  'gen_material_normal',
  'gen_foliage',
  'foliage_mip',
  'gen_sun_height',
];

export class Assets {
  /** set by generate() */
  world!: World;
  tex!: WorldTextures;
  models: Model[] = [];
  rocks: { hi: Mesh; lo: Mesh; at: Placed }[] = [];
  props: { mesh: Mesh; at: Placed }[] = [];
  readonly #cells: Cells;
  /** let go once they are in the world */
  #buildings: Promise<Buildings> | undefined;
  constructor(
    readonly gpu: GPU,
    readonly q: Quality,
  ) {
    this.#cells = { full: q.propCell, low: q.lowCells, shadow: q.shadowCells, coarsest: q.coarsest, coarsestShadow: q.coarsestShadow };
    // the page and the wanderer's body need a processor each too
    this.#buildings = buildInBackground(this.#cells, Math.min(q.hands, Math.max(1, (navigator.hardwareConcurrency || 4) - 2)));
    for (const k of KERNELS) gpu.program(k, { fs: k });
  }

  /** Once all the buildings are made */
  async built() {
    await this.#buildings;
  }
  /** Call after the shaders are compiled. sunDir: the terrain opens towards the evening sun */
  async generate(sunDir: Vec3, onProgress?: (text: string, part: number) => void): Promise<World> {
    const G = this.gpu,
      t: Partial<WorldTextures> = {},
      tick = async (text: string, p: number) => {
        onProgress?.(text, p);
        await breathe();
      };
    await tick('Raising the valley', 0);
    let sites: Site[] = [];
    const land = this.#shapeLand(sunDir, (h, path) => {
      const c = chooseSites(h, path, PAGODA);
      sites = c.sites;
      return c.pads;
    });
    t.height = land.height;
    t.normal = land.normal;
    t.ctrl = land.ctrl;
    await tick('Growing trees', 0.1);
    const world = (this.world = await World.build(
      { h: land.h, path: land.path, sites },
      (text, p) => tick(text, 0.1 + p * 0.1),
      this.#buildings,
    ));
    this.#buildings = undefined;
    // each is let go before the next goes up. Phones wait in between: the browser keeps a copy of whatever the card has not taken yet
    const pause = async () => {
      if (this.q.oneByOne) await G.settled();
    };
    for (let k = 0, s; (s = world.species.shift()); k++) {
      const { model: m, at } = s;
      this.models.push({
        kind: m.kind,
        w: m.size[0],
        h: m.size[1],
        wood: m.wood.map((x, l) => this.#mesh(`wood${k}.${l}`, x)),
        leaf: m.leaf.map((x, l) => this.#mesh(`leaf${k}.${l}`, x)),
        leafShadow: this.q.plainShadows ? this.#mesh(`leafShadow${k}`, fewerLeaves(m.leaf[2])) : undefined,
        trees: at,
      });
      await pause();
    }
    for (let k = 0, r; (r = world.rocks.shift()); k++)
      this.rocks.push({ hi: this.#mesh(`rockHi${k}`, r.hi), lo: this.#mesh(`rockLo${k}`, r.lo), at: r.at });
    for (let k = 0, p; (p = world.props.shift()); k++) {
      this.props.push({ mesh: this.#mesh(`prop${k}`, p.shape, true), at: p.at });
      await pause();
    }
    world.forget();
    G.upload((t.treeMap = G.tex('RGBA8', 1024, 1024)), 'RGBA', 'UNSIGNED_BYTE', world.treeMap);
    await tick('Painting stone, bark and leaves', 0.25);

    const noise2D = (t.noise2D = G.tex('RGBA16F', 512, 512, { mips: 10 }));
    G.pass('gen_noise2d', noise2D);
    G.mipmaps(noise2D);
    const waves = (t.waves = G.tex('RGBA16F', 512, 512, { mips: 10 }));
    G.pass('gen_waves', waves);
    G.mipmaps(waves);
    t.sunHeight = G.tex('R32F', 1024, 1024);
    const noise3D = (t.noise3D = G.tex('RGBA8', 128, 128, { depth: 128 }));
    for (let z = 0; z < 128; z++) {
      G.pass('gen_cloud_noise', [noise3D, z]);
      if (z % 16 === 15) await tick('Painting stone, bark and leaves', 0.25 + (0.15 * z) / 128);
    }

    const ms = this.q.materialSize,
      mm = { layers: MATERIALS, mips: this.q.materialMips },
      matColor = (t.matColor = G.tex('RGBA8', ms, ms, mm)),
      matNormal = (t.matNormal = G.tex('RGBA8', ms, ms, mm));
    for (let l = 0; l < MATERIALS; l++) {
      G.pass('gen_material_color', [matColor, l], {}, { layer: ['1ui', l] });
      await tick('Painting stone, bark and leaves', 0.4 + (0.25 * l) / MATERIALS);
    }
    for (let l = 0; l < MATERIALS; l++) {
      G.pass('gen_material_normal', [matNormal, l], { c: matColor }, { layer: ['1ui', l] });
      await tick('Painting stone, bark and leaves', 0.65 + (0.25 * l) / MATERIALS);
    }
    G.mipmaps(matColor);
    G.mipmaps(matNormal);

    const ls = this.q.leafSize,
      lm = { layers: 4, mips: this.q.leafMips },
      fol0 = (t.fol0 = G.tex('RGBA8', ls, ls, lm)),
      fol1 = (t.fol1 = G.tex('RGBA8', ls, ls, lm));
    for (let l = 0; l < 4; l++) {
      G.pass(
        'gen_foliage',
        [
          [fol0, l],
          [fol1, l],
        ],
        {},
        { layer: ['1ui', l] },
      );
      await tick('Painting stone, bark and leaves', 0.9 + 0.02 * l);
    }
    G.mipmaps(fol1);
    this.#foliageMips(fol0);
    await pause();
    this.tex = t as WorldTextures;
    await tick('Painting stone, bark and leaves', 1);
    return world;
  }
  /** The heights the sun sees over: for terrain shadows, renewed as the sun moves */
  updateSun(dir: Nums) {
    this.gpu.pass('gen_sun_height', this.tex.sunHeight, { h: this.tex.height }, { sun: ['4f', [dir[0], dir[1], dir[2], 0]] });
  }

  /** Raises the terrain: hills, the mountain ring (lower where the sun sets), the pagoda hill and the lake; gullies; then the path and the
   *  building pads. pads(heights so far, path): pads to level, x, z, flat radius, height, radius cleared of grass, after the pagoda's own */
  #shapeLand(sunDir: Vec3, pads: (h: Float32Array, path: Path) => number[]) {
    const G = this.gpu,
      a = G.tex('R32F', RES, RES),
      b = G.tex('R32F', RES, RES),
      az = norm([sunDir[0], sunDir[2], 0]);
    G.pass('gen_height_base', a, {}, { 'g.sunAz': ['4f', [az[0], az[1], 0, 0]] });
    G.pass('gen_height_erode', b, { src: a });
    const pre = this.#read(b),
      path = new Path(layPath(pre, PAGODA)),
      n = path.n,
      P = [PAGODA[0], PAGODA[2], 17, PAGODA[1], 17, ...pads(pre, path)],
      np = P.length / 5;
    const pathTex = G.tex('RGBA32F', n, 1),
      padTex = G.tex('RGBA32F', np * 2, 1),
      padData = new Float32Array(np * 8);
    for (let i = 0; i < np; i++) padData.set([P[i * 5], P[i * 5 + 1], P[i * 5 + 2], P[i * 5 + 3], P[i * 5 + 4], 0, 0, 0], i * 8);
    G.upload(pathTex, 'RGBA', 'FLOAT', path.points);
    G.upload(padTex, 'RGBA', 'FLOAT', padData);
    // ctrl: r path surface, g closeness to the path, a building pads (no grass)
    const height = G.tex('R32F', RES, RES),
      ctrl = G.tex('RGBA8', RES, RES),
      normal = G.tex('RG16F', RES, RES);
    G.pass('gen_height_final', [height, ctrl], { src: b, path: pathTex, pads: padTex }, { n: ['1ui', n], nPads: ['1ui', np] });
    G.pass('gen_normals', normal, { h: height });
    const h = this.#read(height);
    for (const x of [a, b, pathTex, padTex]) G.free(x);
    return { h, path, height, normal, ctrl };
  }
  /** Reads a single-channel float texture back. In strips, since the readable format has four channels */
  #read(x: Tex) {
    const G = this.gpu,
      g = G.g,
      out = new Float32Array(x.w * x.h),
      rows = 256,
      strip = new Float32Array(x.w * rows * 4);
    G.target([x]);
    for (let y = 0; y < x.h; y += rows) {
      g.readPixels(0, y, x.w, rows, g.RGBA, g.FLOAT, strip);
      for (let i = 0; i < x.w * rows; i++) out[y * x.w + i] = strip[i * 4];
    }
    return out;
  }
  /** A shape onto the GPU. low: also build simplified versions for distance and for shadows */
  #mesh(name: string, shape: Shape, low = false): Mesh {
    const g = this.gpu.g,
      m = low ? withSimpler(shape.build(), this.#cells) : shape.build(),
      vao = g.createVertexArray();
    g.bindVertexArray(vao);
    const vb = this.gpu.buffer('ARRAY_BUFFER', m.vertices);
    this.gpu.attributes(vb, 40, MESH);
    const ib = this.gpu.buffer('ELEMENT_ARRAY_BUFFER', m.indices),
      out: Mesh = { name, vao, vb, ib, count: m.indices.length, radius: m.radius };
    if (low)
      for (const k of ['low', 'shadow'] as const) {
        const ix = m[k];
        if (!ix) continue;
        const vao = g.createVertexArray();
        g.bindVertexArray(vao);
        this.gpu.attributes(vb, 40, MESH);
        out[k] = { name: `${name}.${k}`, vao, vb, ib: this.gpu.buffer('ELEMENT_ARRAY_BUFFER', ix), count: ix.length, radius: m.radius };
      }
    g.bindVertexArray(null);
    return out;
  }
  /** Coverage-preserving mip chain: every level reads the one above it, so the readable range is narrowed meanwhile */
  #foliageMips(x: Tex) {
    const g = this.gpu.g,
      range = (a: number, b: number) => {
        this.gpu.unit0(x);
        g.texParameteri(x.target, g.TEXTURE_BASE_LEVEL, a);
        g.texParameteri(x.target, g.TEXTURE_MAX_LEVEL, b);
      };
    for (let m = 1; m < x.mips; m++) {
      range(m - 1, m - 1);
      for (let l = 0; l < 4; l++) this.gpu.pass('foliage_mip', [x, l, m], { s0: x }, { k: ['4ui', [l, 0, 0, 0]] });
    }
    range(0, x.mips - 1);
  }
}
