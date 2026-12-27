// The wanderer's cloak while it is not a wing: rolled up tight and worn aslant, over the right shoulder and under the left arm, its ends tied on the chest.
// It lies on the jacket and moves with the trunk, nothing on it hangs or swings. For a glide it unrolls into the cape (cape.ts) and is gone meanwhile
import { cross, lerp, mix3, mul, norm, add, sstep, sub, type Nums, type Vec2, type Vec3 } from '../math.js';
import { MAT, SKIN } from '../world/mesh.js';
import { B } from './body.js';

/** The loop it lies on: its middle, and the direction in x and y from there up to the right shoulder. The angle turns from there to the front */
export const CENTRE: Vec3 = [0.03, 1.312, -0.005],
  UP_LOOP: Vec2 = [-0.57, 0.8217],
  STEPS = 40;
/** How far the clothes reach from the middle at each step of the angle, m (printed by tools/girth.ts) */
const GIRTH = [
  0.225, 0.224, 0.22, 0.205, 0.188, 0.167, 0.149, 0.137, 0.13, 0.125, 0.125, 0.127, 0.135, 0.153, 0.173, 0.201, 0.228, 0.252, 0.264, 0.265,
  0.265, 0.259, 0.259, 0.238, 0.217, 0.191, 0.165, 0.146, 0.134, 0.127, 0.126, 0.128, 0.134, 0.144, 0.16, 0.184, 0.202, 0.214, 0.221, 0.225,
];
/** where on the loop, as a share of it from the shoulder by the front, the ends are tied; the cloak's own length begins and ends there */
const KNOT = 0.215,
  ALONG = 132,
  SIDES = 20;

const byte = (c: Nums) =>
  ((255 << 24) | (Math.round(c[2] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(Math.max(c[0], 0) * 255)) >>> 0;

/** The loop drawn taut round the clothes: their outline without its hollows, as evenly spaced points, twice smoothed */
function taut(n: number): Vec3[] {
  const pts = GIRTH.map((r, k): Vec2 => {
    const a = (k / STEPS) * 2 * Math.PI;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  // the convex hull (Andrew's monotone chain)
  const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    half = (list: Vec2[]) => {
      const h: Vec2[] = [];
      for (const p of list) {
        while (h.length > 1) {
          const [a, b] = [h[h.length - 2], h[h.length - 1]];
          if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
          h.pop();
        }
        h.push(p);
      }
      return h.slice(0, -1);
    },
    hull = [...half(sorted), ...half(sorted.reverse())],
    // start where it crosses the shoulder, turning to the front
    top = hull.reduce((m, p, i) => (Math.abs(Math.atan2(p[1], p[0])) < Math.abs(Math.atan2(hull[m][1], hull[m][0])) ? i : m), 0),
    ring = [...hull.slice(top), ...hull.slice(0, top + 1)],
    lens = [0];
  for (let k = 1; k < ring.length; k++) lens.push(lens[k - 1] + Math.hypot(ring[k][0] - ring[k - 1][0], ring[k][1] - ring[k - 1][1]));
  let even: Vec2[] = Array.from({ length: n }, (_, i) => {
    const s = (i / n) * lens[lens.length - 1];
    let k = 1;
    while (lens[k] < s) k++;
    const t = (s - lens[k - 1]) / (lens[k] - lens[k - 1]);
    return [lerp(ring[k - 1][0], ring[k][0], t), lerp(ring[k - 1][1], ring[k][1], t)];
  });
  for (let pass = 0; pass < 24; pass++)
    even = even.map((p, i) => {
      const [a, b] = [even[(i + n - 1) % n], even[(i + 1) % n]];
      return [p[0] / 2 + (a[0] + b[0]) / 4, p[1] / 2 + (a[1] + b[1]) / 4];
    });
  return even.map(([u, z]) => [CENTRE[0] + UP_LOOP[0] * u, CENTRE[1] + UP_LOOP[1] * u, CENTRE[2] + z]);
}

export class Bundle {
  readonly count: number;
  /** in the rest pose: each vertex, its normal, and the point on the middle of its part, into which it shrinks */
  readonly #at: Vec3[] = [];
  readonly #out: Vec3[] = [];
  readonly #core: Vec3[] = [];
  readonly #look: { colour: number; mat: number; uv: Vec2 }[] = [];
  readonly #index: number[] = [];
  readonly #loop: Vec3[];

  /** trim: the flag that keeps the cape's pattern off a vertex */
  constructor(readonly trim: number) {
    const loop = (this.#loop = taut(ALONG)),
      N = ALONG,
      get = (i: number) => loop[((i % N) + N) % N],
      plane = norm([UP_LOOP[1], -UP_LOOP[0], 0]);
    /** a tube through the points; frame: its outward direction at each; shape: radius out from the body and across it, and the colour, at an angle */
    const tube = (
      line: Vec3[],
      out: (i: number) => Vec3,
      sides: number,
      shape: (i: number, a: number) => { r: number; flat: number; c: Vec3 },
      mat: number,
      per: Vec2,
      closed = false,
    ) => {
      const base = this.#at.length,
        n = line.length,
        ring = (i: number) => {
          const along = norm(
              closed ? sub(line[(i + 1) % n], line[(i + n - 1) % n]) : sub(line[Math.min(i + 1, n - 1)], line[Math.max(i - 1, 0)]),
            ),
            o0 = out(i),
            across = norm(cross(along, o0)),
            o = cross(across, along);
          return { o, across };
        },
        place = (i: number, s: number, f = ring(i)): Vec3 => {
          const a = (s / sides) * 2 * Math.PI,
            { r, flat } = shape(i, a);
          return add(line[i], add(mul(f.o, Math.cos(a) * r * flat), mul(f.across, Math.sin(a) * r)));
        };
      for (let i = 0; i < n; i++) {
        const f = ring(i),
          i0 = closed ? (i + n - 1) % n : Math.max(i - 1, 0),
          i1 = closed ? (i + 1) % n : Math.min(i + 1, n - 1),
          f0 = ring(i0),
          f1 = ring(i1);
        for (let s = 0; s <= sides; s++) {
          const p = place(i, s, f),
            nrm = cross(sub(place(i, s + 0.5, f), place(i, s - 0.5, f)), sub(place(i1, s, f1), place(i0, s, f0))),
            away = sub(p, line[i]),
            l = Math.hypot(...nrm);
          this.#at.push(p);
          this.#out.push(l > 1e-9 ? mul(nrm, (nrm[0] * away[0] + nrm[1] * away[1] + nrm[2] * away[2] < 0 ? -1 : 1) / l) : f.o);
          this.#core.push(line[i]);
          this.#look.push({ colour: byte(shape(i, (s / sides) * 2 * Math.PI).c), mat, uv: [(s / sides) * per[0], i * per[1]] });
        }
      }
      for (let i = 0; i < (closed ? n : n - 1); i++)
        for (let s = 0; s < sides; s++) {
          const a = base + i * (sides + 1) + s,
            b = base + ((i + 1) % n) * (sides + 1) + s;
          this.#index.push(a, b, b + 1, a, b + 1, a + 1);
        }
    };
    const away = (i: number): Vec3 => {
        const d = sub(get(i), CENTRE),
          along = norm(sub(get(i + 1), get(i - 1))),
          o = cross(plane, along);
        return norm(o[0] * d[0] + o[1] * d[1] + o[2] * d[2] < 0 ? mul(o, -1) : o);
      },
      knot = Math.round(KNOT * N),
      /** t: 0..1 from the knot over the shoulder, the back and the hip round to the knot again, against the angle */
      share = (i: number) => ((((knot - i) % N) + N) % N) / N,
      thick = (t: number) => {
        const tie = Math.max(...[0.3, 0.42, 0.54].map(c => Math.exp(-(((t - c) / 0.011) ** 2))));
        return (
          // beyond the last cord only its end goes on, twisted thin, so that the arm can swing close to the side
          (0.013 + 0.033 * sstep(0.0, 0.2, t) * sstep(0.66, 0.55, t)) *
          (1 - 0.2 * tie) *
          (1 + 0.03 * Math.sin(t * 47) + 0.02 * Math.sin(t * 90))
        );
      };
    /** how flat it lies: under the arm it is pressed against the side */
    const flat = (t: number) => 0.8 - 0.36 * Math.exp(-(((t - 0.715) / 0.11) ** 2)),
      body = Array.from({ length: N + 1 }, (_, k) => knot - k),
      seat = (i: number): Vec3 => add(get(i), mul(away(i), thick(share(i)) * flat(share(i)) * 0.86)),
      line = body.map(seat);
    line[N] = seat(knot);
    // rolled round and round: the last turn's edge winds along it, a lip with the cape's own light border, and creases run with it
    tube(
      line,
      k => away(knot - k),
      SIDES,
      (k, a) => {
        const t = k / N,
          w = ((((a + t * 9 + 0.5 * Math.sin(t * 13)) / (2 * Math.PI)) % 1) + 1) % 1,
          lip = sstep(0, 0.1, w) * sstep(1, 0.2, w),
          crease = Math.sin(a * 3 + t * 34) * 0.018 + Math.sin(a * 5 - t * 61 + 1) * 0.012,
          edge = w > 0.93 ? 1 : 0,
          shade = 0.82 + 0.18 * lip + crease * 2;
        return {
          r: thick(t) * (0.95 + 0.07 * lip + crease),
          flat: flat(t),
          c: edge ? [0.3 * shade, 0.2 * shade, 0.075 * shade] : [0.25 * shade, 0.021 * shade, 0.016 * shade],
        };
      },
      MAT.CLOTH,
      [2.2, 0.11],
    );
    // cords round it on the back, two turns each, knotted on the outside
    const hemp: Vec3 = [0.36, 0.27, 0.155];
    for (const c of [0.3, 0.42, 0.54]) {
      const i = knot - c * N,
        k = Math.round(i),
        o = away(k),
        along = norm(sub(seat(k + 1), seat(k - 1))),
        across = norm(cross(along, o)),
        r = thick(c) + 0.0025;
      for (const side of [-0.0042, 0.0042]) {
        const mid = add(seat(k), mul(along, side)),
          ring: Vec3[] = Array.from({ length: 20 }, (_, j) => {
            const a = (j / 20) * 2 * Math.PI;
            return add(mid, add(mul(o, Math.cos(a) * r * flat(c)), mul(across, Math.sin(a) * r)));
          });
        tube(
          ring,
          j => norm(sub(ring[j], mid)),
          6,
          () => ({ r: 0.0038, flat: 1, c: hemp }),
          MAT.CLOTH | SKIN,
          [0.3, 0.2],
          true,
        );
      }
      const top = add(seat(k), mul(o, r * flat(c) + 0.003)),
        nub: Vec3[] = [-1, -0.6, 0, 0.6, 1].map(j => add(top, mul(across, j * 0.009)));
      tube(
        nub,
        () => o,
        8,
        j => ({ r: [0.002, 0.0058, 0.007, 0.0058, 0.002][j], flat: 0.9, c: hemp }),
        MAT.CLOTH | SKIN,
        [0.3, 0.2],
      );
      for (const e of [-1, 1]) {
        const tail: Vec3[] = [0, 0.33, 0.66, 1].map(j =>
          add(top, add(mul(across, e * (0.006 + 0.02 * j)), add(mul(along, 0.012 * j * e), mul(o, 0.002 - 0.006 * j * j)))),
        );
        tube(
          tail,
          () => o,
          6,
          j => ({ r: 0.0032 + (j === 3 ? 0.0012 : 0), flat: 0.9, c: hemp }),
          MAT.CLOTH | SKIN,
          [0.3, 0.2],
        );
      }
    }
    // the knot on the chest: one end laid over the other, and the two short ends below it, flat on the jacket
    const o = away(knot),
      along = norm(sub(get(knot + 1), get(knot - 1))),
      across = norm(cross(along, o)),
      heart = add(get(knot), mul(o, 0.017)),
      red = (k: number): Vec3 => [0.25 * k, 0.021 * k, 0.016 * k];
    const wrap: Vec3[] = Array.from({ length: 11 }, (_, j) => {
      const a = lerp(-2.0, 2.0, j / 10);
      return add(
        heart,
        add(mul(across, Math.sin(a) * 0.021), add(mul(o, Math.cos(a) * 0.013 - 0.002), mul(along, (j / 10 - 0.5) * 0.012))),
      );
    });
    tube(
      wrap,
      j => norm(add(mul(across, Math.sin(lerp(-2, 2, j / 10))), mul(o, Math.cos(lerp(-2, 2, j / 10)) + 0.2))),
      12,
      (j, a) => ({
        r: 0.0155 * (1 + 0.06 * Math.sin(a * 4)) * (j === 0 || j === 10 ? 0.75 : 1),
        flat: 0.45,
        c: red(0.95 + 0.1 * Math.sin(a * 4)),
      }),
      MAT.CLOTH,
      [0.9, 0.1],
    );
    const down: Vec3 = [0, -1, 0];
    for (const [e, long] of [
      [-1, 0.085],
      [1, 0.115],
    ]) {
      const way = norm(add(down, mul(across, 0)).map((v, i) => v + [e * 0.42, 0, 0][i])),
        end: Vec3[] = Array.from({ length: 8 }, (_, j) => {
          const t = j / 7,
            p = add(heart, mul(way as Vec3, 0.008 + long * t));
          // the chest falls away below it: lie on it
          return [p[0], p[1], p[2] + 0.006 - 0.05 * t * long * 4 * 0.25];
        });
      tube(
        end,
        () => [0, 0, 1],
        12,
        (j, a) => {
          const t = j / 7,
            fold = 1 + 0.12 * Math.sin(a * 6 + e);
          return {
            r: (0.0085 + 0.017 * sstep(0, 0.9, t)) * fold,
            flat: 0.34 - 0.14 * t,
            c: t > 0.93 ? mix3(red(1), [0.3, 0.2, 0.075], 1) : red(0.85 + 0.2 * (fold - 0.9)),
          };
        },
        MAT.CLOTH,
        [0.9, 0.12],
      );
    }
    this.count = this.#at.length;
  }
  /** Triangles, for vertices that start at `first` */
  indices(first: number) {
    return this.#index.map(i => i + first);
  }
  /** Where the cape's column u (0..1, from its right front edge to its left) comes out of the roll: a point of the rest pose */
  mouth(u: number): Vec3 {
    const i = (KNOT - lerp(0.2, 0.66, u)) * ALONG,
      k = Math.floor(i),
      n = ALONG;
    return mix3(this.#loop[((k % n) + n) % n], this.#loop[(((k + 1) % n) + n) % n], i - k);
  }
  /** Writes the vertices from number `first` on. skin: the bones, and in its second half those of the last frame; rolled, was: how much of the
   *  cloak is on the roll, 0..1, now and then */
  write(skin: Float32Array, f: Float32Array, u: Uint32Array, previous: Float32Array, first: number, rolled: number, was: number) {
    const half = skin.length / 2;
    for (let k = 0; k < this.count; k++) {
      const p = this.#at[k],
        c = this.#core[k],
        n = this.#out[k],
        l = this.#look[k],
        o = (first + k) * 10,
        // the part under the arm goes with the waist, the rest with the chest
        up = sstep(1.1, 1.3, c[1]);
      for (let a = 0; a < 3; a++) {
        let x = 0,
          y = 0,
          m = 0;
        for (const [bone, w] of [
          [B.chest, up],
          [B.spine, 1 - up],
        ]) {
          const b = bone * 16 + a;
          for (let i = 0; i < 3; i++) {
            x += w * skin[b + i * 4] * lerp(c[i], p[i], rolled);
            y += w * skin[half + b + i * 4] * lerp(c[i], p[i], was);
            m += w * skin[b + i * 4] * n[i];
          }
          x += w * skin[b + 12];
          y += w * skin[half + b + 12];
        }
        f[o + a] = x;
        f[o + 3 + a] = m;
        previous[(first + k) * 4 + a] = y;
      }
      previous[(first + k) * 4 + 3] = 1;
      f[o + 6] = l.uv[0];
      f[o + 7] = l.uv[1];
      u[o + 8] = l.colour;
      u[o + 9] = l.mat | this.trim;
    }
  }
}
