// Building meshes from code: vertices as the shaders read them, and the shapes everything is made of (boxes, lathes, tubes)
import { UP, add, cross, fromTo, len, mad, mul, norm, qrot, sub, type Nums, type Quat, type Vec2, type Vec3, vnoise } from '../math.js';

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
  /** solid wood, old and cracked, the grain along v: posts, beams, poles, single boards. WOOD is planks side by side, for wide faces.
   *  Mesh takes it for whatever is made of WOOD and is not wide */ TIMBER: 13,
  /** the thatch of the roofs; STRAW is for small things made of it */ THATCH: 14,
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
  DAYLIT = 0x20000,
  /** with WOOD, static meshes only: burnt. Colour red: how much of it is char, over weathered wood; uv: round and along the timber, m */
  CHARRED = 0x40000,
  /** with PLASTER, static meshes only: handmade paper on a lattice. It stains and yellows, but nothing crumbles off it */ PAPER = 0x40000;

/** 40-byte vertices (48 when skinned), as the shaders read them */
export interface MeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  radius: number;
  /** the body: where the indices of the hat begin, and after it those of what only the wanderer carries */ hat?: number;
  kit?: number;
  /** buildings: the indices of simpler versions, for the distance and for shadows (builders.ts) */
  low?: Uint32Array;
  shadow?: Uint32Array;
}

export const ID: Readonly<Quat> = [0, 0, 0, 1];
/** Colour and ambient occlusion in 8 bits each */
export function rgba(c: Nums, a = 1) {
  const b = (x: number) => Math.floor(Math.min(Math.max(x, 0), 1) * 255 + 0.5);
  return (b(c[0]) | (b(c[1]) << 8) | (b(c[2]) << 16) | (b(a) << 24)) >>> 0;
}

const grown = <T extends Float64Array | Uint32Array>(a: T, need: number): T => {
  if (need <= a.length) return a;
  const b = new (a.constructor as new (n: number) => T)(Math.max(need, a.length * 1.6) | 0);
  b.set(a);
  return b;
};

/** Typed arrays with room to grow: as plain lists the pagoda alone took the page some hundred MB for a moment, too much on a phone */
export class Mesh {
  /** position, normal, uv per vertex. Longer than what is in use: see `count` */
  f = new Float64Array(8 * 64);
  /** colour and material per vertex, likewise */
  u = new Uint32Array(2 * 64);
  #i = new Uint32Array(3 * 64);
  #count = 0;
  #indices = 0;
  /** the timbers in it, for grime() */
  readonly timbers: { c: Nums; h: Nums; q: Nums }[] = [];
  get count() {
    return this.#count;
  }
  /** three per triangle */
  get i() {
    return this.#i.subarray(0, this.#indices);
  }

  add(p: Nums, n: Nums, uv: Nums, c: number, m: number) {
    const k = this.#count++,
      f = (this.f = grown(this.f, k * 8 + 8)),
      u = (this.u = grown(this.u, k * 2 + 2)),
      o = k * 8;
    f[o] = p[0];
    f[o + 1] = p[1];
    f[o + 2] = p[2];
    f[o + 3] = n[0];
    f[o + 4] = n[1];
    f[o + 5] = n[2];
    f[o + 6] = uv[0];
    f[o + 7] = uv[1];
    u[k * 2] = c;
    u[k * 2 + 1] = m;
    return k;
  }
  tri(a: number, b: number, c: number) {
    const n = this.#indices,
      i = (this.#i = grown(this.#i, n + 3));
    i[n] = a;
    i[n + 1] = b;
    i[n + 2] = c;
    this.#indices = n + 3;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  /** Triangles from a list, their vertices counted from `base` */
  faces(list: ArrayLike<number>, base = 0) {
    for (let k = 0; k < list.length; k += 3) this.tri(base + list[k], base + list[k + 1], base + list[k + 2]);
  }
  /** Appends another mesh */
  append(m: Mesh) {
    const b = this.count;
    this.f = grown(this.f, (b + m.count) * 8);
    this.f.set(m.f.subarray(0, m.count * 8), b * 8);
    this.u = grown(this.u, (b + m.count) * 2);
    this.u.set(m.u.subarray(0, m.count * 2), b * 2);
    this.#count += m.count;
    this.faces(m.i, b);
  }

  /** Lets go of what it was made from, once build() has it */
  clear() {
    this.f = new Float64Array(8);
    this.u = new Uint32Array(2);
    this.#i = new Uint32Array(3);
    this.#count = this.#indices = this.timbers.length = 0;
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
    if ((mat & 0xff) === MAT.WOOD && !(mat & (EMISSIVE | LATTICE | METAL)) && Math.max(h[0], h[1], h[2]) > 0.3)
      return this.#timber(c, h, q, color, mat, bevel, uvScale, ao);
    if (mat === MAT.PLASTER && Math.max(h[0], h[1], h[2]) > 0.3) return this.#daub(c, h, q, rgba(color, 1), uvScale);
    if ((mat & 0xff) === MAT.CLOTH && !(mat & ~0xff) && Math.min(h[0], h[1], h[2]) > 0.028 && Math.max(h[0], h[1], h[2]) > 0.15)
      return this.#stuffed(c, h, q, rgba(color, ao), mat, Math.max(uvScale, 5));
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
  /** A wall of plaster, in squares of about 14 cm, so that grime() has somewhere to put the dirt */
  #daub(c: Nums, h: Nums, q: Nums, col: number, uvScale: number) {
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3,
        w = (a + 2) % 3,
        nu = Math.min(60, Math.max(1, Math.round((h[u] * 2) / 0.14))),
        nw = Math.min(60, Math.max(1, Math.round((h[w] * 2) / 0.14))),
        up = w === 1 ? 1 : u === 1 ? 0 : 1; // v goes up the wall
      for (const s of [-1, 1]) {
        const base = this.count,
          n: Vec3 = [0, 0, 0];
        n[a] = s;
        for (let j = 0; j <= nw; j++)
          for (let i = 0; i <= nu; i++) {
            const p: Vec3 = [0, 0, 0];
            p[a] = s * h[a];
            p[u] = ((2 * i) / nu - 1) * h[u];
            p[w] = ((2 * j) / nw - 1) * h[w];
            const t = up ? [p[u], p[w]] : [p[w], p[u]];
            this.add(
              add(c, qrot(q, p)),
              qrot(q, n),
              [t[0] * uvScale + (c[0] + c[2]) * 0.37, t[1] * uvScale + c[1] * 0.37],
              col,
              MAT.PLASTER,
            );
          }
        for (let j = 0; j < nw; j++)
          for (let i = 0; i < nu; i++) {
            const k = base + j * (nu + 1) + i;
            if (s > 0) this.quad(k, k + 1, k + nu + 2, k + nu + 1);
            else this.quad(k, k + nu + 1, k + nu + 2, k + 1);
          }
      }
    }
  }
  /** Dirt gathers on plaster where it meets a timber: the alpha of its vertices falls towards them, over `reach` m (shadeMesh reads it) */
  grime(reach = 0.22) {
    // the timbers that come near each cube of half a metre
    const inv = 2,
      near = new Map<number, number[]>(),
      key = (x: number, y: number, z: number) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512,
      turned = this.timbers.map(t => [0, 1, 2].map(a => qrot(t.q, [a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0])));
    this.timbers.forEach((t, n) => {
      const [lo, hi] = [-1, 1].map(s =>
        [0, 1, 2].map(i => {
          const half = Math.abs(turned[n][0][i]) * t.h[0] + Math.abs(turned[n][1][i]) * t.h[1] + Math.abs(turned[n][2][i]) * t.h[2] + reach;
          return Math.floor((t.c[i] + s * half) * inv);
        }),
      );
      for (let x = lo[0]; x <= hi[0]; x++)
        for (let y = lo[1]; y <= hi[1]; y++)
          for (let z = lo[2]; z <= hi[2]; z++) {
            const k = key(x, y, z),
              c = near.get(k);
            if (c) c.push(n);
            else near.set(k, [n]);
          }
    });
    for (let k = 0; k < this.count; k++) {
      if (this.u[k * 2 + 1] !== MAT.PLASTER) continue;
      const x = this.f[k * 8],
        y = this.f[k * 8 + 1],
        z = this.f[k * 8 + 2];
      let d = reach;
      for (const n of near.get(key(Math.floor(x * inv), Math.floor(y * inv), Math.floor(z * inv))) ?? []) {
        const { c, h } = this.timbers[n],
          vx = x - c[0],
          vy = y - c[1],
          vz = z - c[2];
        let sq = 0;
        for (let a = 0; a < 3; a++) {
          const e = turned[n][a],
            o = Math.abs(vx * e[0] + vy * e[1] + vz * e[2]) - h[a];
          if (o > 0) sq += o * o;
        }
        d = Math.min(d, Math.sqrt(sq));
      }
      const a = Math.round(255 * (1 - 0.8 * (1 - d / reach) ** 1.5));
      this.u[k * 2] = ((this.u[k * 2] & 0xffffff) | (a << 24)) >>> 0;
    }
    return this;
  }
  /** A beam or a board as an adze and the years leave it: nowhere quite straight, a little thicker here and thinner there, its edges worn
   *  unevenly, each its own shade. The same measures as box() */
  /** WOOD, for something that is one piece */
  static #solid = (mat: number) =>
    (mat & 0xff) === MAT.WOOD && !(mat & (EMISSIVE | METAL | SKIN | CHARRED)) ? (mat & ~0xff) | MAT.TIMBER : mat;
  #timber(c: Nums, h: Nums, q: Nums, color: Nums, mat: number, bevel: number, uvScale: number, ao: number) {
    this.timbers.push({ c, h, q });
    const a = h[0] >= h[1] && h[0] >= h[2] ? 0 : h[1] >= h[2] ? 1 : 2,
      u = (a + 1) % 3,
      w = (a + 2) % 3,
      thin = Math.min(h[u], h[w]),
      off = Math.min(0.0055, thin * 0.09),
      b = Math.min(bevel, thin * 0.45),
      seed = c[0] * 7.13 + c[1] * 3.77 + c[2] * 5.31 + h[a],
      N = Math.min(10, Math.max(2, Math.round((h[a] * 2) / 0.38))),
      wide = Math.max(h[u], h[w]) > 0.3,
      kind = wide ? mat : Mesh.#solid(mat),
      own = 0.9 + 0.2 * (0.5 + 0.5 * vnoise(seed * 3.3, 1.7, 9.2)),
      warm = 0.03 * vnoise(seed * 2.1, 8.4, 3.3),
      col = rgba([color[0] * own * (1 + warm), color[1] * own, color[2] * own * (1 - warm)], ao),
      // of each corner of the section: which sides it is on; and its two points, each belonging to one face
      corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      rows: number[][] = [];
    /** a ring of eight vertices at x along the beam, drawn in by `inset` */
    const ring = (x: number, inset: number, normal: Vec3 | null) => {
      const k = x * 1.9 + seed,
        du = off * vnoise(k, 2.2, seed),
        dw = off * vnoise(k, 7.7, seed),
        ids: number[] = [];
      corners.forEach(([su, sw], i) => {
        const worn = b * (0.75 + 0.8 * Math.max(0, vnoise(k * 1.7, i * 4.1, 5.5))),
          hu = h[u] + off * 0.7 * vnoise(k, i * 3.3, 1.1) - inset,
          hw = h[w] + off * 0.7 * vnoise(k, i * 3.3, 6.1) - inset;
        // first the point on the face across u, then the one on the face across w
        for (const face of [0, 1]) {
          const p: Vec3 = [0, 0, 0],
            n: Vec3 = [0, 0, 0];
          p[a] = x;
          p[u] = su * (face ? hu - worn : hu) + du;
          p[w] = sw * (face ? hw : hw - worn) + dw;
          if (normal) n[a] = normal[a];
          else n[face ? w : u] = face ? sw : su;
          // the grain runs along the piece; across its ends, along their longer side
          const t = normal ? (h[u] > h[w] ? [p[w], p[u]] : [p[u], p[w]]) : [face ? p[u] : p[w], p[a]];
          ids.push(
            this.add(
              add(c, qrot(q, p)),
              qrot(q, n),
              [t[0] * uvScale + (c[0] + c[2]) * 0.37 + (wide ? 0 : own * 5), t[1] * uvScale + c[1] * 0.37 + own * 3],
              col,
              kind,
            ),
          );
        }
      });
      return ids;
    };
    for (let k = 0; k <= N; k++) rows.push(ring(-h[a] + b + ((2 * h[a] - 2 * b) * k) / N, 0, null));
    // round the section: the edge of corner 0, the face to corner 1, its edge, ...
    const around = [0, 1, 3, 2, 4, 5, 7, 6],
      wall = (A: number[], B: number[]) => {
        for (let i = 0; i < 8; i++) {
          const s = around[i],
            t = around[(i + 1) % 8];
          this.quad(A[s], A[t], B[t], B[s]);
        }
      };
    for (let k = 0; k < N; k++) wall(rows[k], rows[k + 1]);
    for (const s of [-1, 1]) {
      const n: Vec3 = [0, 0, 0];
      n[a] = s;
      const end = ring(s * h[a], b, n),
        o = around.map(i => end[i]);
      if (s < 0) wall(end, rows[0]);
      else wall(rows[N], end);
      for (let i = 1; i < 7; i++) this.tri(o[0], s > 0 ? o[i] : o[i + 1], s > 0 ? o[i + 1] : o[i]);
    }
  }
  /** A cushion or a folded quilt: round at the edges, full in the middle, lying in soft waves */
  #stuffed(c: Nums, h: Nums, q: Nums, col: number, mat: number, uvScale: number) {
    const N = 12,
      R = Math.min(h[0], h[1], h[2]) * 0.96,
      seed = c[0] * 3.1 + c[1] * 9.7 + c[2] * 5.3,
      at = (p: Vec3): Vec3 => {
        const inner = p.map((x, k) => Math.max(-(h[k] - R), Math.min(h[k] - R, x))),
          d = norm([p[0] - inner[0], p[1] - inner[1], p[2] - inner[2]]),
          o: Vec3 = [inner[0] + d[0] * R, inner[1] + d[1] * R, inner[2] + d[2] * R],
          rim = Math.max(Math.abs(o[0]) / h[0], Math.abs(o[2]) / h[2]),
          wave = 0.5 * vnoise(o[0] * 7 + seed, seed, o[2] * 7) + 0.25 * vnoise(o[0] * 17, seed, o[2] * 17 + seed);
        o[1] *= 1.12 - 0.34 * rim ** 5 + 0.22 * wave;
        o[0] *= 1 + 0.03 * vnoise(o[2] * 5, seed, 1.5);
        o[2] *= 1 + 0.03 * vnoise(o[0] * 5, seed, 8.5);
        return o;
      },
      // closer together towards the edges, where it is round
      t = (i: number) => Math.sin(((i / N) * 2 - 1) * (Math.PI / 2));
    for (let a = 0; a < 3; a++)
      for (const s of [-1, 1]) {
        const u = (a + 1) % 3,
          w = (a + 2) % 3,
          point = (i: number, j: number) => {
            const p: Vec3 = [0, 0, 0];
            p[a] = s * h[a];
            p[u] = t(i) * h[u];
            p[w] = t(j) * h[w];
            return at(p);
          },
          base = this.count;
        for (let j = 0; j <= N; j++)
          for (let i = 0; i <= N; i++) {
            const p = point(i, j),
              // never past the edge: t() turns back there, and the two points would be one, the normal nothing, and the vertex a white dot
              e = 0.3,
              du = sub(point(Math.min(i + e, N), j), point(Math.max(i - e, 0), j)),
              dw = sub(point(i, Math.min(j + e, N)), point(i, Math.max(j - e, 0))),
              n = mul(norm(cross(du, dw)), s);
            this.add(add(c, qrot(q, p)), qrot(q, n), [p[u] * uvScale, p[w] * uvScale], col, mat);
          }
        for (let j = 0; j < N; j++)
          for (let i = 0; i < N; i++) {
            const k = base + j * (N + 1) + i;
            if (s > 0) this.quad(k, k + 1, k + N + 2, k + N + 1);
            else this.quad(k, k + N + 1, k + N + 2, k + 1);
          }
      }
  }
  /** Surface of revolution, turned smooth: where the profile bends gently it becomes a curve, where it bends sharply it stays an edge. prof: (radius, y) pairs. sides < 10 with smooth false gives faceted shapes */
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
    if (smooth && prof.length > 1) return this.#turned(c, prof, sides, col, mat, q, uv, phase);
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
  #turned(c: Nums, given: Vec2[], sides: number, col: number, stuff: number, q: Nums, uv: Vec2, phase: number) {
    const mat = Mesh.#solid(stuff);
    const prof = given.filter((p, i) => !i || Math.hypot(p[0] - given[i - 1][0], p[1] - given[i - 1][1]) > 1e-5),
      n = prof.length,
      big = Math.max(...prof.map(p => p[0])),
      around = Math.max(sides, big > 0.25 ? 40 : big > 0.06 ? 28 : big > 0.025 ? 16 : 10),
      way = (i: number) => norm([prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1], 0]),
      /** whether the profile goes on in a curve through point i, and in which direction */
      curve = (i: number): Vec3 | null => {
        if (i < 1 || i > n - 2) return null;
        const a = way(i - 1),
          b = way(i);
        return a[0] * b[0] + a[1] * b[1] > 0.6 ? norm(add(a, b)) : null;
      };
    let arc = 0;
    for (let k = 0; k + 1 < n; k++) {
      const a = prof[k],
        b = prof[k + 1],
        d = way(k),
        L = Math.hypot(b[0] - a[0], b[1] - a[1]),
        // beside a short piece a long one bends no more than that does: it would swing out past its ends, to nothing where it is thin
        long = (i: number) =>
          i < 0 || i > n - 2 ? L : Math.min(L, 2 * Math.hypot(prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1])),
        La = long(k - 1),
        Lb = long(k + 1),
        ta = curve(k) ?? d,
        tb = curve(k + 1) ?? d,
        steps = ta === d && tb === d ? 1 : Math.min(6, Math.max(2, Math.ceil(L / 0.02))),
        rows: number[][] = [];
      for (let j = 0; j <= steps; j++) {
        const t = j / steps,
          h1 = t * (1 - t) * (1 - t) * La,
          h2 = t * t * (t - 1) * Lb,
          e = t * t * (3 - 2 * t),
          s = steps === 1 ? t : e,
          r = Math.max(0, a[0] + (b[0] - a[0]) * s + (steps === 1 ? 0 : ta[0] * h1 + tb[0] * h2)),
          y = a[1] + (b[1] - a[1]) * s + (steps === 1 ? 0 : ta[1] * h1 + tb[1] * h2),
          // the way of the curve here, from its derivative
          dh1 = ((1 - t) * (1 - 3 * t) * La) / L,
          dh2 = (t * (3 * t - 2) * Lb) / L,
          de = 6 * t * (1 - t),
          g: Vec3 = steps === 1 ? d : norm([d[0] * de + ta[0] * dh1 + tb[0] * dh2, d[1] * de + ta[1] * dh1 + tb[1] * dh2, 0]),
          row: number[] = [];
        for (let i = 0; i <= around; i++) {
          const x = (i / around) * 2 * Math.PI + phase,
            C = Math.cos(x),
            S = Math.sin(x);
          row.push(
            this.add(
              add(c, qrot(q, [C * r, y, S * r])),
              qrot(q, norm([C * g[1], -g[0], S * g[1]])),
              [(i / around) * uv[0], (arc + L * t) * uv[1]],
              col,
              mat,
            ),
          );
        }
        rows.push(row);
      }
      for (let j = 0; j < steps; j++)
        for (let i = 0; i < around; i++) this.quad(rows[j][i], rows[j + 1][i], rows[j + 1][i + 1], rows[j][i + 1]);
      arc += L;
    }
  }
  /** A tube along points, with a radius at each */
  tube(pts: Vec3[], rad: number[], sides: number, { color, mat, uv = [1, 0.5] }: { color: Nums; mat: number; uv?: Vec2 }) {
    if (pts.length < 2) return;
    mat = Mesh.#solid(mat);
    if (sides > 4) sides = Math.max(sides, rad[0] > 0.05 ? 16 : rad[0] > 0.012 ? 10 : 7);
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
