// Building meshes from code: vertices as the shaders read them, and the shapes everything is made of (boxes, lathes, tubes)
import { UP, add, cross, fromTo, len, mad, mul, norm, qrot, sub, type Nums, type Quat, type Vec2, type Vec3 } from '../math.js';

// materials (texture layers) and flags, as in src/shaders/common.glsl
export const MAT = {
  SOIL: 0,
  PATH: 1,
  ROCK: 2,
  SNOW: 3,
  PEBBLE: 4,
  BARK: 5,
  WOOD: 6,
  TILE: 7,
  CLOTH: 8,
  MASONRY: 9,
  MOSS: 10,
  STRAW: 11,
  PLASTER: 12,
} as const;
export const TRIPLANAR = 0x100,
  MOSSY = 0x200,
  EMISSIVE = 0x400,
  METAL = 0x800,
  SKIN = 0x1000,
  LATTICE = 0x2000,
  /** sways in the wind, more the lower it hangs: uv.y is how far below where it hangs from, m (meshes.glsl) */
  FLUTTER = 0x4000,
  /** painted wood: the paint fades, runs and flakes off to grey wood where the weather reaches it (meshes.glsl) */
  PAINTED = 0x8000,
  /** with MOSSY: stone walked on along the middle (x = 0), so moss keeps to the ends and the cracks. Not for skinned meshes, whose bits from
   *  16 up name the part of the body */
  TRODDEN = 0x10000,
  /** the paper of a window seen from inside: daylight comes through it (static meshes only) */
  DAYLIT = 0x20000;

/** 40-byte vertices (48 when skinned), as the shaders read them */
export interface MeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  radius: number;
  /** the body: where the indices of the hat begin, and after it those of what only the wanderer carries */ hat?: number;
  kit?: number;
}

export const ID: Readonly<Quat> = [0, 0, 0, 1];
/** Colour and ambient occlusion in 8 bits each */
export function rgba(c: Nums, a = 1) {
  const b = (x: number) => Math.floor(Math.min(Math.max(x, 0), 1) * 255 + 0.5);
  return (b(c[0]) | (b(c[1]) << 8) | (b(c[2]) << 16) | (b(a) << 24)) >>> 0;
}

export class Mesh {
  /** position, normal, uv per vertex */
  readonly f: number[] = [];
  /** colour and material per vertex */
  readonly u: number[] = [];
  readonly i: number[] = [];
  get count() {
    return this.u.length / 2;
  }

  add(p: Nums, n: Nums, uv: Nums, c: number, m: number) {
    this.f.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1]);
    this.u.push(c, m);
    return this.count - 1;
  }
  tri(a: number, b: number, c: number) {
    this.i.push(a, b, c);
  }
  quad(a: number, b: number, c: number, d: number) {
    this.i.push(a, b, c, a, c, d);
  }
  /** Appends another mesh */
  append(m: Mesh) {
    const b = this.count;
    this.f.push(...m.f);
    this.u.push(...m.u);
    for (const x of m.i) this.i.push(x + b);
  }

  build(): MeshData {
    const n = this.count,
      vertices = new Float32Array(n * 10),
      u = new Uint32Array(vertices.buffer);
    let radius = 0;
    for (let k = 0; k < n; k++) {
      for (let j = 0; j < 8; j++) vertices[k * 10 + j] = this.f[k * 8 + j];
      u[k * 10 + 8] = this.u[k * 2];
      u[k * 10 + 9] = this.u[k * 2 + 1];
      radius = Math.max(radius, Math.hypot(vertices[k * 10], vertices[k * 10 + 1], vertices[k * 10 + 2]));
    }
    return { vertices, indices: new Uint32Array(this.i), radius };
  }

  /** A flat quad through four corners */
  face(p: [Vec3, Vec3, Vec3, Vec3], color: Nums, mat: number, uv: Vec2 = [1, 1], ao = 1) {
    const n = norm(cross(sub(p[1], p[0]), sub(p[2], p[0]))),
      c = rgba(color, ao);
    const a = this.add(p[0], n, [0, uv[1]], c, mat),
      b = this.add(p[1], n, uv, c, mat),
      d = this.add(p[2], n, [uv[0], 0], c, mat),
      e = this.add(p[3], n, [0, 0], c, mat);
    this.quad(a, b, d, e);
  }
  /** Box with chamfered edges (the highlights on the edges are what makes it read as real timber). h: half size */
  box(
    c: Nums,
    h: Nums,
    q: Nums = ID,
    { color, mat, bevel = 0.02, uvScale = 0.5, ao = 1 }: { color: Nums; mat: number; bevel?: number; uvScale?: number; ao?: number },
  ) {
    const b = Math.min(bevel, Math.min(h[0], h[1], h[2]) * 0.45),
      col = rgba(color, ao),
      long = h[0] > h[1] && h[0] > h[2] ? 0 : h[1] > h[2] ? 1 : 2;
    const corner = Array.from({ length: 8 }, () => [0, 0, 0]);
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3,
        w = (a + 2) % 3;
      for (const s of [-1, 1]) {
        const ids: number[] = [];
        for (const [su, sw] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          const p: Vec3 = [0, 0, 0],
            sgn: Vec3 = [0, 0, 0],
            axis: Vec3 = [0, 0, 0];
          p[a] = s * h[a];
          p[u] = su * (h[u] - b);
          p[w] = sw * (h[w] - b);
          sgn[a] = s;
          sgn[u] = su;
          sgn[w] = sw;
          axis[a] = s;
          const t = long === u ? [p[w], p[u]] : [p[u], p[w]]; // grain follows the longest side
          const id = this.add(
            add(c, qrot(q, p)),
            qrot(q, axis),
            [t[0] * uvScale + (c[0] + c[2]) * 0.37, t[1] * uvScale + c[1] * 0.37],
            col,
            mat,
          );
          ids.push(id);
          corner[(sgn[0] > 0 ? 1 : 0) | (sgn[1] > 0 ? 2 : 0) | (sgn[2] > 0 ? 4 : 0)][a] = id;
        }
        if (s > 0) this.quad(ids[0], ids[1], ids[2], ids[3]);
        else this.quad(ids[3], ids[2], ids[1], ids[0]);
      }
    }
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3,
        w = (a + 2) % 3;
      for (let su = 0; su <= 1; su++)
        for (let sw = 0; sw <= 1; sw++) {
          const k0 = (su << u) | (sw << w),
            k1 = k0 | (1 << a),
            q0 = corner[k0][u],
            q1 = corner[k1][u],
            q2 = corner[k1][w],
            q3 = corner[k0][w];
          if (su === sw) this.quad(q0, q3, q2, q1);
          else this.quad(q0, q1, q2, q3);
        }
    }
    for (let k = 0; k < 8; k++) {
      const c = corner[k];
      if (((k & 1) + ((k >> 1) & 1) + ((k >> 2) & 1)) % 2 === 1) this.tri(c[0], c[1], c[2]);
      else this.tri(c[0], c[2], c[1]);
    }
  }
  /** Surface of revolution. prof: (radius, y) pairs. sides < 10 with smooth false gives faceted shapes */
  lathe(
    c: Nums,
    prof: Vec2[],
    sides: number,
    {
      color,
      mat,
      q = ID,
      uv = [1, 1],
      smooth = true,
      phase = 0,
    }: { color: Nums; mat: number; q?: Nums; uv?: Vec2; smooth?: boolean; phase?: number },
  ) {
    const col = rgba(color);
    let arc = 0;
    for (let k = 0; k + 1 < prof.length; k++) {
      const a = prof[k],
        b = prof[k + 1],
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        L = Math.hypot(dx, dy);
      if (L < 1e-5) continue;
      const nr = [dy / L, -dx / L];
      for (let s = 0; s < sides; s++) {
        const a0 = (s / sides) * 2 * Math.PI + phase,
          a1 = ((s + 1) / sides) * 2 * Math.PI + phase,
          am = (a0 + a1) / 2;
        const n = (t: number) => {
          const x = smooth ? t : am;
          return qrot(q, norm([Math.cos(x) * nr[0], nr[1], Math.sin(x) * nr[0]]));
        };
        const p = (r: Vec2, t: number) => add(c, qrot(q, [Math.cos(t) * r[0], r[1], Math.sin(t) * r[0]]));
        const u0 = (s / sides) * uv[0],
          u1 = ((s + 1) / sides) * uv[0];
        const i0 = this.add(p(a, a0), n(a0), [u0, arc * uv[1]], col, mat),
          i1 = this.add(p(a, a1), n(a1), [u1, arc * uv[1]], col, mat);
        const i2 = this.add(p(b, a1), n(a1), [u1, (arc + L) * uv[1]], col, mat),
          i3 = this.add(p(b, a0), n(a0), [u0, (arc + L) * uv[1]], col, mat);
        this.quad(i0, i3, i2, i1);
      }
      arc += L;
    }
  }
  /** A tube along points, with a radius at each */
  tube(pts: Vec3[], rad: number[], sides: number, { color, mat, uv = [1, 0.5] }: { color: Nums; mat: number; uv?: Vec2 }) {
    if (pts.length < 2) return;
    let t = norm(sub(pts[1], pts[0])),
      x = norm(cross(t, Math.abs(t[1]) < 0.9 ? UP : [1, 0, 0])),
      arc = 0;
    const base = this.count,
      col = rgba(color);
    for (let k = 0; k < pts.length; k++) {
      const nt = k + 1 < pts.length ? norm(sub(pts[k + 1], pts[Math.max(k - 1, 0)])) : norm(sub(pts[k], pts[k - 1]));
      x = norm(qrot(fromTo(t, nt), x));
      t = nt;
      const y = cross(t, x);
      if (k > 0) arc += len(sub(pts[k], pts[k - 1]));
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * 2 * Math.PI,
          n = add(mul(x, Math.cos(a)), mul(y, Math.sin(a)));
        this.add(mad(pts[k], n, rad[k]), n, [(s / sides) * uv[0], arc * uv[1]], col, mat);
      }
    }
    const w = sides + 1;
    for (let k = 0; k + 1 < pts.length; k++)
      for (let s = 0; s < sides; s++) {
        const a = base + k * w + s;
        this.quad(a, a + 1, a + w + 1, a + w);
      }
  }
}
