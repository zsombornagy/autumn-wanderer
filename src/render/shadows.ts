// Shadows of the key light (sun, moon or lightning) in four cascades of growing size
import { UP, cross, dot, mad, matMul, mul, norm, ortho, viewMatrix, type Vec3 } from '../math.js';
import type { Block, GPU, Tex, Uniforms } from './gl.js';
import type { Camera, Cascade } from './frame.js';
import type { Quality } from '../quality.js';

export const NEAR = 0.1;
/** far end of each cascade, in metres */
export const SPLITS = [9, 34, 110, 330];
const ORDER = [1, 2, 1, 3];

export class Shadows {
  /** one depth layer per cascade */
  map!: Tex;
  /** the cascades as last drawn: one that is not redrawn keeps the matrix it was drawn with */
  readonly cas: Cascade[] = [];
  private keyDir: Vec3 = [0, 1, 0];
  private all = true;
  private frame = 0;

  constructor(
    private readonly gpu: GPU,
    private readonly q: Quality,
  ) {}
  init() {
    this.map = this.gpu.tex('DEPTH_COMPONENT32F', this.q.shadowSize, this.q.shadowSize, { layers: 4 });
  }

  /** Light mode redraws the nearest cascade every frame and one of the others in turn; all of them when the light moves or after a cut */
  due(c: number) {
    return !this.q.cascadesInTurn || this.all || c === 0 || c === ORDER[this.frame & 3];
  }

  /** Fits the cascades around the view slices: bounding spheres, snapped to shadow texels so that edges do not crawl. Writes them to U */
  fit(U: Block, frame: number, cam: Camera, fwd: Vec3, ty: number, asp: number, keyDir: Vec3) {
    this.frame = frame;
    this.all = frame === 0 || dot(keyDir, this.keyDir) < 0.9999;
    this.keyDir = [...keyDir];
    const lz = keyDir,
      lx = norm(cross(UP, lz)),
      ly = cross(lz, lx),
      K = Math.sqrt(1 + ty * ty * (1 + asp * asp)),
      size = this.q.shadowSize;
    for (let c = 0; c < 4; c++) {
      const n = c === 0 ? NEAR : SPLITS[c - 1] * 0.9,
        f = SPLITS[c],
        m = Math.min(((n + f) / 2) * K * K, f),
        rad = Math.sqrt((f - m) ** 2 + f * f * (K * K - 1)),
        tex = (2 * rad) / size;
      const p = mad(cam.pos, fwd, m),
        x = Math.round(dot(p, lx) / tex) * tex,
        y = Math.round(dot(p, ly) / tex) * tex,
        z = dot(p, lz),
        back = rad * 1.4 + 90;
      const ctr: Vec3 = [lx[0] * x + ly[0] * y + lz[0] * z, lx[1] * x + ly[1] * y + lz[1] * z, lx[2] * x + ly[2] * y + lz[2] * z];
      if (this.due(c))
        this.cas[c] = { ctr, tex, vp: matMul(ortho(rad, rad, 0, back + rad + 30), viewMatrix(mad(ctr, lz, back), mul(lz, -1))) };
      U.set('cascadeVP', this.cas[c].vp, c);
    }
    U.set('cascadeSplit', SPLITS);
    U.set(
      'cascadeTexel',
      this.cas.map(c => c.tex),
    );
    return { lx, ly, lz };
  }
  /** Can a sphere cast a shadow into cascade c, and is that cascade drawn this frame? */
  reaches(c: number, x: number, y: number, z: number, r: number, lx: Vec3, ly: Vec3, lz: Vec3) {
    if (!this.due(c)) return false;
    const k = this.cas[c],
      h = (k.tex * this.q.shadowSize) / 2,
      dx = x - k.ctr[0],
      dy = y - k.ctr[1],
      dz = z - k.ctr[2],
      R = h + r,
      l = dx * lz[0] + dy * lz[1] + dz * lz[2];
    return (
      Math.abs(dx * lx[0] + dy * lx[1] + dz * lx[2]) < R &&
      Math.abs(dx * ly[0] + dy * ly[1] + dz * ly[2]) < R &&
      l > -h - r - 20 &&
      l < h * 1.4 + 90 + r
    );
  }
  /** Clears and draws every cascade that is due. casters(c, vp) draws what casts into cascade c */
  draw(casters: (c: number, vp: Uniforms) => void) {
    const G = this.gpu,
      g = G.g,
      size = this.q.shadowSize;
    for (let c = 0; c < 4; c++) {
      if (!this.due(c)) continue;
      G.target([], [this.map, c]);
      g.viewport(0, 0, size, size);
      G.depth(true, g.GREATER);
      g.clearDepth(0);
      g.clear(g.DEPTH_BUFFER_BIT);
      g.enable(g.POLYGON_OFFSET_FILL);
      g.polygonOffset(-1.6, -0.5);
      casters(c, { vp: ['m4', this.cas[c].vp] });
      g.disable(g.POLYGON_OFFSET_FILL);
    }
  }
}
