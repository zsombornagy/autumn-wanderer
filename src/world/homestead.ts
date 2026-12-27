// What makes a farmhouse look lived in: a thatched roof laid in bundles over round rafters, and what stands about in the yard and hangs under the
// eaves. Each function draws into the mesh m, in the building's own frame; things to bump into come back as boxes
import {
  RNG,
  UP,
  add,
  cross,
  fromTo,
  lerp,
  mad,
  mix3,
  mul,
  norm,
  qmul,
  qrot,
  quat,
  sat,
  sstep,
  sub,
  vnoise,
  type Quat,
  type Vec2,
  type Vec3,
} from '../math.js';
import { EMISSIVE, MAT, METAL, Mesh, SKIN, TRIPLANAR, rgba } from './mesh.js';
import { hangCloth, hangJacket } from './drape.js';
import { makeRock } from './nature.js';
import { boulder, granite } from './masonry.js';
import { prop } from './props.js';
import { box, type Box } from './parts.js';

const WOOD = MAT.WOOD,
  X: Vec3 = [1, 0, 0],
  Z: Vec3 = [0, 0, 1],
  bamboo: Vec3 = [0.55, 0.4, 0.21], // cut years ago: the green has gone out of it
  oldWood: Vec3 = [0.3, 0.22, 0.15],
  rope: Vec3 = [0.42, 0.34, 0.2];

/** Another mesh, turned, scaled and moved to c */
export function put(m: Mesh, part: Mesh, c: Vec3, q: Quat = [0, 0, 0, 1], s = 1, tint: Vec3 | null = null) {
  const base = m.count;
  for (let k = 0; k < part.count; k++) {
    const f = part.f.slice(k * 8, k * 8 + 8);
    m.add(
      add(c, qrot(q, [f[0] * s, f[1] * s, f[2] * s])),
      qrot(q, [f[3], f[4], f[5]]),
      [f[6], f[7]],
      tint ? rgba(tint, (part.u[k * 2] >>> 24) / 255) : part.u[k * 2],
      part.u[k * 2 + 1],
    );
  }
  for (const i of part.i) m.i.push(base + i);
}
/** A flat round end, facing n */
function disc(m: Mesh, c: Vec3, n: Readonly<Vec3>, r: number, sides: number, color: Vec3, mat: number) {
  const a = norm(cross(n, Math.abs(n[1]) < 0.9 ? UP : X)),
    b = cross(n, a),
    col = rgba(color),
    mid = m.add(c, n, [0.12, 0.12], col, mat);
  for (let k = 0; k <= sides; k++) {
    const t = (k / sides) * 2 * Math.PI,
      e = add(mul(a, Math.cos(t)), mul(b, Math.sin(t)));
    m.add(mad(c, e, r), n, [0.12 + Math.cos(t) * Math.min(r * 0.6, 0.09), 0.12 + Math.sin(t) * r * 0.6], col, mat);
    if (k) m.tri(mid, mid + k, mid + k + 1);
  }
}
/** A round pole from a to b, its ends closed */
export function pole(m: Mesh, a: Vec3, b: Vec3, r: number, color: Vec3, sides = 7, mat: number = WOOD, end: Vec3 = color) {
  const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  m.tube([a, b], [r, r * 0.92], sides, { color, mat, uv: [r * 5, 0.6] });
  disc(m, a, mul(d, -1), r, sides, end, WOOD);
  disc(m, b, d, r * 0.92, sides, end, WOOD);
}
/** A bamboo from a to b: a joint every hand or two, swollen, with a pale bloom under it, each length its own shade; cut ends dark inside */
export function cane(m: Mesh, a: Vec3, b: Vec3, r: number, shade = 1) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
    d = norm(sub(b, a)),
    seed = a[0] * 5.1 + a[1] * 3.3 + a[2] * 7.7 + r * 90,
    joints = [0];
  for (let t = 0.05 + 0.1 * (1 + vnoise(seed, 1, 2)); t < L - 0.02; t += (0.17 + r * 3.5) * (1 + 0.3 * vnoise(seed + t * 9, 4, 1)))
    joints.push(t);
  joints.push(L);
  // never quite straight
  const at = (t: number): Vec3 => {
      const k = Math.sin((t / L) * Math.PI) * Math.min(0.012, L * 0.006);
      return add(mad(a, d, t), [k * vnoise(seed + t * 2, 9, 1), k * vnoise(seed + t * 2, 5, 3), k * vnoise(seed + t * 2, 2, 8)]);
    },
    w = (t: number) => r * (1 - 0.1 * (t / L));
  for (let k = 0; k + 1 < joints.length; k++) {
    const s = joints[k],
      e = joints[k + 1],
      own = shade * (0.88 + 0.24 * (0.5 + 0.5 * vnoise(seed + k * 3.1, 7, 7))),
      // some lengths have gone grey in the rain, some brown and sooty; what stands on the ground has drawn the damp up
      grey = sat(0.45 + 0.9 * vnoise(seed + k * 1.7, 3, 9)) * 0.7,
      wet = Math.max(0, 1 - (a[1] + d[1] * s) / 0.35) * (a[1] < 0.12 ? 0.55 : 0),
      tone: Vec3 = mul(mix3(bamboo, [0.36, 0.31, 0.24], grey), own * (1 - wet)),
      style = { color: tone, mat: WOOD, uv: [r * 2.2, 0.35] as Vec2 };
    m.tube([at(s), at(s + (e - s) * 0.3), at(s + (e - s) * 0.7), at(e)], [w(s) * 1.02, w(s) * 0.985, w(e) * 0.985, w(e) * 1.05], 10, style);
    if (k) {
      m.tube([at(s - r * 0.35), at(s - r * 0.1), at(s + r * 0.12), at(s + r * 0.3)], [w(s), w(s) * 1.13, w(s) * 1.1, w(s) * 0.98], 10, {
        color: mul(tone, 0.72),
        mat: WOOD,
        uv: [r * 2, 0.4],
      });
      m.tube([at(s - r * 1.2), at(s - r * 0.3)], [w(s) * 1.02, w(s) * 1.05], 10, { color: mul(tone, 1.22), mat: WOOD, uv: [r * 2, 0.4] });
    }
  }
  disc(m, a, mul(d, -1), r, 10, mul(bamboo, 0.35 * shade), WOOD);
  disc(m, b, d, r * 0.93, 10, mul(bamboo, 0.35 * shade), WOOD);
}
/** What is smooth and a little see-through: fruit, roots, leaves. Its colour is its own, without a texture */
export const FLESH = WOOD | SKIN;
/** A leaf from p along dir, l long and w to each side, folded a little along its rib, facing n, seen from both sides */
export function leaf(m: Mesh, p: Vec3, dir: Vec3, n: Vec3, l: number, w: number, color: Vec3) {
  const side = norm(cross(dir, n)),
    up = cross(side, dir),
    c = rgba(color),
    rib = rgba(mul(color, 1.3)),
    at = (t: number, s: number): Vec3 =>
      add(
        mad(p, dir, l * t),
        add(mul(side, s * w * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)) ** 0.8), mul(up, 0.22 * w * Math.abs(s) - 0.35 * l * t * t)),
      );
  for (const f of [1, -1]) {
    const nn = mul(up, f),
      rows = [0, 0.3, 0.6, 0.85, 1].map(t =>
        [-1, 0, 1].map(s => m.add(at(t, s), norm(add(nn, mul(side, -0.4 * s * f))), [0, 0], s ? c : rib, FLESH)),
      );
    for (let k = 0; k + 1 < rows.length; k++)
      for (const i of [0, 1]) {
        const [a0, b0, b1, a1] = [rows[k][i], rows[k][i + 1], rows[k + 1][i + 1], rows[k + 1][i]];
        if (f > 0) m.quad(a0, b0, b1, a1);
        else m.quad(a0, a1, b1, b0);
      }
  }
}
/** Evergreen sprigs (sakaki) in a white porcelain vase, as they stand on an altar */
export function sprigs(m: Mesh, c: Vec3, seed: number) {
  const r = new RNG(seed);
  m.lathe(
    c,
    [
      [0.028, 0],
      [0.03, 0.008],
      [0.045, 0.05],
      [0.036, 0.1],
      [0.019, 0.125],
      [0.026, 0.145],
      [0.018, 0.14],
      [0, 0.12],
    ],
    20,
    { color: [0.8, 0.8, 0.76], mat: WOOD | SKIN },
  );
  for (let k = 0; k < 6; k++) {
    const a = k * 2.4 + r.r(-0.3, 0.3),
      lean = k ? r.r(0.12, 0.38) : 0.03,
      H = r.r(0.24, 0.36),
      P = (t: number): Vec3 => [
        c[0] + Math.cos(a) * lean * H * t * t * 1.4,
        c[1] + 0.12 + H * t,
        c[2] + Math.sin(a) * lean * H * t * t * 1.4,
      ];
    m.tube([P(0), P(0.4), P(0.7), P(1)], [0.0035, 0.003, 0.0025, 0.0015], 5, { color: [0.16, 0.11, 0.06], mat: WOOD });
    for (let i = 0; i < 13; i++) {
      const t = 0.22 + (0.8 * i) / 13,
        b = a + i * 2.4,
        up = r.r(0.25, 0.8),
        dir = norm([Math.cos(b), up, Math.sin(b)]);
      leaf(
        m,
        P(Math.min(t, 1)),
        dir,
        norm([-Math.cos(b) * up, 1, -Math.sin(b) * up]),
        r.r(0.055, 0.085),
        r.r(0.013, 0.018),
        mul([0.035, 0.085, 0.022], r.r(0.7, 1.5)),
      );
    }
  }
}
/** A pointed wisp of straw, seen from both sides, shaded as if it lay in a surface facing n */
function wisp(m: Mesh, p: Vec3, dir: Vec3, len: number, w: number, n: Vec3, color: Vec3) {
  const s = mul(norm(cross(dir, n)), w),
    c = rgba(color),
    a = m.add(add(p, s), n, [0, 0.062], c, MAT.STRAW), // between two of the dark ties in the straw (at v = 0.05, 0.15...)
    b = m.add(add(p, mul(s, -1)), n, [0.03, 0.062], c, MAT.STRAW),
    t = m.add(mad(p, dir, len), n, [0.015, 0.062 + Math.min(len * 0.15, 0.075)], c, MAT.STRAW);
  m.tri(a, b, t);
  m.tri(b, a, t);
}

export interface Thatch {
  /** half length along the ridge (x), eaves at ±hz and height y0, ridge at y1 (all on the underside), thickness */
  hx: number;
  hz: number;
  y0: number;
  y1: number;
  t: number;
  color: Vec3;
  /** how far the middle of the ridge has sunk, m */
  sag: number;
  /** how much moss has grown on it, 0..1 */
  moss: number;
  /** a mend in newer straw on the front slope: x, distance down the slope (0..1), half width, half height (0..1), or null */
  mend: [number, number, number, number] | null;
  seed: number;
}
/** A gable roof of thatch: courses of bundles that overlap like shingles, uneven, ragged along the eaves and the gables, on round rafters and
 *  battens tied with rope, with a ridge of bark and bundles held down by crossed poles */
export function thatchRoof(m: Mesh, o: Thatch) {
  const { hx, hz, y0, y1, t, color, seed } = o,
    r = new RNG(seed),
    L = Math.hypot(hz, y1 - y0),
    a = Math.atan2(y1 - y0, hz),
    NX = 84,
    NV = 34,
    off = seed * 7.3;
  const sunk = (x: number, v: number) => o.sag * (1 - (x / hx) ** 2) * (1 - 0.75 * v) + 0.02 * vnoise(x * 0.8, off, v);
  for (const s of [1, -1]) {
    const n: Vec3 = [0, Math.cos(a), s * Math.sin(a)],
      down: Vec3 = [0, -Math.sin(a), s * Math.cos(a)];
    /** a point on the underside, v from the ridge (0) to the eave (1) */
    const under = (x: number, v: number): Vec3 => [x, lerp(y1, y0, v) - sunk(x, v), s * hz * v];
    /** which course of bundles, and how far down it */
    const course = (x: number, v: number) =>
      v * 8 + 0.16 * vnoise(x * 0.9, off + s * 9, 3) + 0.2 * vnoise(x * 5, off, s * 4 + Math.floor(v * 8) * 3.3);
    /** where moss lies, 0..1: in large patches with clear edges, more of them low down and at the back, which the sun does not reach */
    const mossAt = (x: number, v: number) => {
      const n =
        vnoise(x * 0.55, v * 1.7, off + 80 + s * 9) + 0.42 * vnoise(x * 1.9, v * 6, off + 31) + 0.2 * vnoise(x * 6, v * 19, off + 12);
      return o.moss * sstep(0.02, 0.24, n + 0.42 * v - (s > 0 ? 0.2 : 0.05) - 0.35 * (1 - o.moss));
    };
    const thick = (x: number, v: number) => {
      const c = course(x, v),
        f = c - Math.floor(c),
        bundle = vnoise(x * 4.2 + Math.floor(c) * 3.7, off + s, Math.floor(c) * 1.9);
      return (
        t * (0.9 + 0.16 * Math.sin(Math.PI * Math.min(v * 1.1, 1)) + 0.34 * sat((v - 0.72) / 0.24)) + // thickest at the eave, where it is cut off straight
        0.055 * (f - 0.5) +
        0.035 * bundle +
        0.045 * vnoise(x * 0.7, v * 3, off + s * 5) -
        0.03 * sat((v - 0.965) / 0.035) ** 2 + // hardly rounded there
        0.05 * mossAt(x, v) // moss grows in cushions
      );
    };
    const verge = (v: number, k: number) => hx + 0.05 * vnoise(v * 9, off + s * 2, k) + 0.03 * vnoise(v * 31, off, k);
    const tone = (x: number, v: number, f: number): Vec3 => {
      const c = course(x, v),
        k = Math.floor(c),
        b = 0.86 + 0.2 * vnoise(x * 3.1 + k * 5.3, k * 2.7, off) + 0.13 * vnoise(x * 13, k * 4.1, off + s);
      let col = mix3(color, [0.37, 0.325, 0.255], sat(0.35 + 0.5 * vnoise(x * 0.6, v * 2.4, off + 40))); // greyed by the weather, unevenly
      const [mx, mv, mw, mh] = o.mend ?? [0, 0, 0, 0];
      if (o.mend && s > 0) {
        const e = Math.max(Math.abs(x - mx) / mw, Math.abs(v - mv) / mh) + 0.18 * vnoise(x * 6, v * 20, 5);
        if (e < 1) col = [0.78, 0.63, 0.33];
      }
      const moss = mossAt(x, v),
        green = mix3([0.13, 0.19, 0.045], [0.25, 0.28, 0.08], sat(0.5 + 0.8 * vnoise(x * 2.6, v * 8, off + 5)));
      return mul(mix3(col, green, moss), b * (0.86 + 0.2 * (c - k)) * f);
    };
    // the surface
    const at = (i: number, j: number): { p: Vec3; x: number; v: number } => {
      const v = j / NV,
        u = (i / NX) * 2 - 1,
        x = u * verge(v, Math.sign(u));
      return { p: mad(under(x, v), n, thick(x, v)), x, v };
    };
    const base = m.count,
      P = Array.from({ length: NV + 1 }, (_, j) => Array.from({ length: NX + 1 }, (_, i) => at(i, j)));
    for (let j = 0; j <= NV; j++)
      for (let i = 0; i <= NX; i++) {
        const { p, x, v } = P[j][i],
          du = sub(P[j][Math.min(i + 1, NX)].p, P[j][Math.max(i - 1, 0)].p),
          dv = sub(P[Math.min(j + 1, NV)][i].p, P[Math.max(j - 1, 0)][i].p),
          nn = mul(norm(cross(dv, du)), s);
        m.add(p, nn, [x * 0.4, v * L * 0.4 + 0.05 * vnoise(x * 2, v * 3, off)], rgba(tone(x, v, 1)), MAT.THATCH);
      }
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NX; i++) {
        const k = base + j * (NX + 1) + i;
        if (s > 0) m.quad(k, k + NX + 1, k + NX + 2, k + 1);
        else m.quad(k, k + 1, k + NX + 2, k + NX + 1);
      }
    // the cut face along the eave, slanting back underneath, and the faces at the gables: straw seen end on, darker below
    const strip = (top: (k: number) => Vec3, bottom: (k: number) => Vec3, N: number, nn: Vec3, flip: boolean, span: number) => {
      const b = m.count,
        rows = 4;
      for (let j = 0; j <= rows; j++)
        for (let k = 0; k <= N; k++) {
          const q = mix3(top(k), bottom(k), j / rows),
            f = (0.78 - 0.4 * (j / rows)) * (0.9 + 0.25 * vnoise(k * 0.9, j * 2.1, off + s));
          m.add(q, nn, [(k / N) * span, 0.064 + (j / rows) * 0.072], rgba(mul(color, f)), MAT.STRAW);
        }
      for (let j = 0; j < rows; j++)
        for (let k = 0; k < N; k++) {
          const q = b + j * (N + 1) + k;
          if (flip) m.quad(q, q + 1, q + N + 2, q + N + 1);
          else m.quad(q, q + N + 1, q + N + 2, q + 1);
        }
    };
    const facing = norm(add(down, mul(n, -0.35)));
    strip(
      i => at(i, NV).p,
      i => under(at(i, NV).x, 0.955),
      NX,
      facing,
      s < 0,
      hx * 1.2,
    );
    for (const g of [1, -1])
      strip(
        j => at(g > 0 ? NX : 0, j).p,
        j => under(g * verge(j / NV, g) * 0.985, Math.min(j / NV, 0.955)),
        NV,
        [g, 0, 0],
        g * s > 0,
        L * 0.6,
      );
    // loose ends: along the eave, out at the gables, and lifting here and there from the courses
    for (let x = -hx; x < hx; x += r.r(0.012, 0.03)) {
      const p = mix3(mad(under(x, 1), n, thick(x, 1)), under(x, 0.955), r.f() ** 1.4),
        d = norm(add(add(mul(down, 1), [r.r(-0.35, 0.35), -r.r(0, 0.7), 0]), mul(n, r.r(-0.1, 0.25))));
      wisp(m, mad(p, down, -0.02), d, r.r(0.02, 0.06) * (r.f() < 0.04 ? 1.8 : 1), r.r(0.005, 0.012), facing, mul(color, r.r(0.45, 1.05)));
    }
    for (const g of [1, -1])
      for (let v = 0.02; v < 0.99; v += r.r(0.004, 0.009)) {
        const x = g * verge(v, g),
          p = mix3(mad(under(x, v), n, thick(x, v)), under(x, v), r.f());
        wisp(
          m,
          [p[0] - g * 0.02, p[1], p[2]],
          norm([g, -r.r(0, 0.5), s * r.r(-0.1, 0.7)]),
          r.r(0.04, 0.11),
          r.r(0.005, 0.011),
          norm([g, 0.4, 0]),
          mul(color, r.r(0.45, 1)),
        );
      }
    for (let k = 0; k < 900; k++) {
      const x = r.r(-hx, hx) * 0.98,
        v = r.r(0.06, 0.97),
        c = course(x, v),
        d = norm(add(down, add(mul(n, r.r(0.02, 0.22)), [r.r(-0.25, 0.25), 0, 0])));
      if (c - Math.floor(c) < 0.55) continue; // from the butts of a course, not its middle
      wisp(m, mad(under(x, v), n, thick(x, v) - 0.008), d, r.r(0.06, 0.16), r.r(0.005, 0.012), n, mul(tone(x, v, 1), r.r(0.9, 1.45)));
    }
    // underneath: the thatch between round rafters and split bamboo battens, sooty
    const ub = m.count,
      dark: Vec3 = mul(color, 0.42);
    for (let j = 0; j <= 6; j++)
      for (let i = 0; i <= 12; i++) {
        const x = ((i / 12) * 2 - 1) * hx * 0.985,
          v = (j / 6) * 0.955;
        m.add(under(x, v), mul(n, -1), [x * 0.4, v * L * 0.4], rgba(dark), MAT.THATCH);
      }
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 12; i++) {
        const k = ub + j * 13 + i;
        if (s > 0) m.quad(k, k + 1, k + 14, k + 13);
        else m.quad(k, k + 13, k + 14, k + 1);
      }
    for (let k = 0; k <= 10; k++) {
      const v = 0.05 + (k / 10) * 0.87;
      m.tube(
        [-1, -0.5, 0, 0.5, 1].map(x => mad(under(x * hx * 0.97, v), n, -0.012)),
        [0.017, 0.017, 0.017, 0.017, 0.017],
        5,
        { color: mul(bamboo, r.r(0.4, 0.6)), mat: WOOD, uv: [0.1, 0.4] },
      );
    }
    for (let k = 0; k <= 14; k++) {
      const x = ((k / 14) * 2 - 1) * (hx - 0.16) + r.r(-0.04, 0.04),
        q = r.r(0.036, 0.048),
        end = r.r(0.955, 0.985);
      pole(
        m,
        mad(under(x, 0.0), n, -0.03 - q),
        mad(under(x + r.r(-0.04, 0.04), end), n, -0.03 - q),
        q,
        mul(oldWood, r.r(0.45, 0.7)),
        7,
        WOOD,
        [0.42, 0.33, 0.22],
      );
    }
  }
  // the ridge: a roll of bundles and bark, tied down over three poles, with pairs of crossed poles astride it
  const top = (x: number) => y1 + t * 0.92 - sunk(x, 0),
    pts: Vec3[] = [],
    rr: number[] = [];
  for (let k = 0; k <= 26; k++) {
    const x = ((k / 26) * 2 - 1) * (hx + 0.1);
    pts.push([x, top(x) - 0.03, 0]);
    rr.push(t * 0.5 + 0.02 * vnoise(x * 3, off, 7));
  }
  m.tube(pts, rr, 14, { color: mul(color, 0.62), mat: MAT.STRAW, uv: [0.6, 0.5] });
  for (const g of [0, 26]) {
    const nx: Vec3 = [g ? 1 : -1, 0, 0];
    disc(m, pts[g], nx, rr[g], 14, mul(color, 0.5), MAT.STRAW);
    for (let k = 0; k < 90; k++) {
      const b = r.r(0, 6.283),
        q = rr[g] * Math.sqrt(r.f());
      wisp(
        m,
        add(pts[g], [-nx[0] * 0.01, Math.sin(b) * q, Math.cos(b) * q]),
        norm([nx[0], r.r(-0.6, 0.3), r.r(-0.4, 0.4)]),
        r.r(0.04, 0.12),
        0.009,
        nx,
        mul(color, r.r(0.4, 0.9)),
      );
    }
  }
  for (const [y, z] of [
    [t * 0.53, 0],
    [t * 0.36, 0.2],
    [t * 0.36, -0.2],
  ])
    m.tube(
      pts.filter((_, k) => k % 2 === 0).map(p => add(p, [0, y, z])),
      pts.filter((_, k) => k % 2 === 0).map(() => 0.028),
      6,
      { color: mul(bamboo, 0.8), mat: WOOD, uv: [0.15, 0.5] },
    );
  for (let k = 0; k < 7; k++) {
    const x = ((k + 0.5) / 7) * 2 * hx - hx + r.r(-0.08, 0.08),
      y = top(x);
    for (const s of [1, -1]) {
      const v = 0.3 + r.r(-0.02, 0.02),
        foot: Vec3 = [x + s * 0.05, lerp(y1, y0, v) - sunk(x, v) + Math.cos(a) * (t + 0.09), s * (hz * v + Math.sin(a) * (t + 0.09))],
        head: Vec3 = [x + s * 0.05, y + t * 0.5 + 0.16, -s * 0.2];
      pole(m, foot, head, 0.038, mul(oldWood, r.r(0.8, 1.1)), 6, WOOD, [0.5, 0.42, 0.3]);
    }
    m.box([x, y + t * 0.5 + 0.04, 0], [0.1, 0.022, 0.03], undefined, { color: rope, mat: MAT.STRAW, bevel: 0.01 });
  }
}

/** A quarter of a round of wood, from a to b: two split faces and the bark, r from the heart to the bark, turned by so much; its middle on the line */
function billet(m: Mesh, a: Vec3, b: Vec3, r: number, turned: number, pale: Vec3) {
  const d = norm(sub(b, a)),
    x = norm(cross(d, Math.abs(d[1]) < 0.9 ? UP : X)),
    y = cross(d, x),
    seed = a[0] * 9 + a[2] * 7,
    at = (o: Vec3, t: number, w: number) => add(o, add(mul(x, Math.cos(t + turned) * w), mul(y, Math.sin(t + turned) * w))),
    ROWS = 4,
    ARC = 6,
    bark = rgba([0.62, 0.52, 0.44]),
    fresh = rgba(pale),
    old = rgba(mul(pale, 0.8)),
    L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
    half = Math.PI / 4,
    outer: number[][] = [],
    faces: number[][][] = [[], []],
    ring = (k: number) => {
      const o = add(
          mix3(a, b, k / ROWS),
          mul(add(mul(x, Math.cos(turned)), mul(y, Math.sin(turned))), -0.6 * r + 0.05 * r * vnoise(seed + k, 3, 1)),
        ),
        w = (t: number) => r * (1 + 0.07 * vnoise(seed + k * 0.7, t * 2, 5));
      return { o, w };
    };
  for (let k = 0; k <= ROWS; k++) {
    const { o, w } = ring(k),
      v = (k / ROWS) * L;
    outer.push(
      Array.from({ length: ARC + 1 }, (_, i) => {
        const t = -half + (i / ARC) * 2 * half;
        return m.add(at(o, t, w(t)), at([0, 0, 0], t, 1), [i * 0.03, v * 0.6], bark, MAT.BARK);
      }),
    );
    for (const s of [0, 1]) {
      const t = s ? half : -half,
        n = at([0, 0, 0], t + (s ? 1 : -1) * (Math.PI / 2), 1);
      faces[s].push(
        [0, 0.5, 1].map(f =>
          m.add(
            mad(at(o, t, w(t) * f), n, f === 0.5 ? 0.06 * r * vnoise(seed + k, s * 5, 9) : 0),
            n,
            [f * r * 0.6 + s, v * 0.6],
            old,
            WOOD,
          ),
        ),
      );
    }
  }
  for (let k = 0; k < ROWS; k++) {
    for (let i = 0; i < ARC; i++) m.quad(outer[k][i], outer[k][i + 1], outer[k + 1][i + 1], outer[k + 1][i]);
    for (let i = 0; i < 2; i++) {
      const [p, q] = faces;
      m.quad(p[k][i], p[k][i + 1], p[k + 1][i + 1], p[k + 1][i]);
      m.quad(q[k][i], q[k + 1][i], q[k + 1][i + 1], q[k][i + 1]);
    }
  }
  for (const k of [0, ROWS]) {
    const { o, w } = ring(k),
      n = mul(d, k ? 1 : -1),
      heart = m.add(o, n, [0.3, 0.3], fresh, WOOD),
      rim = Array.from({ length: ARC + 1 }, (_, i) => {
        const t = -half + (i / ARC) * 2 * half;
        return m.add(at(o, t, w(t)), n, [0.3 + Math.cos(t) * r * 0.6, 0.3 + Math.sin(t) * r * 0.6], fresh, WOOD);
      });
    for (let i = 0; i < ARC; i++) m.tri(heart, rim[k ? i : i + 1], rim[k ? i + 1 : i]);
  }
}
/** Split firewood stacked against a side wall: g the side (1 or -1), wall its x, z0 to z1 along it, h high, on two bearers, a mat over it */
export function firewood(m: Mesh, g: number, wall: number, z0: number, z1: number, h: number, seed: number): Box {
  const r = new RNG(seed),
    d = 0.118;
  for (const x of [0.12, 0.36]) pole(m, [g * (wall + x), 0.03, z0], [g * (wall + x), 0.03, z1], 0.04, mul(oldWood, 0.8));
  let row = 0;
  for (let y = 0.13; y < h; y += d * 0.86, row++)
    for (let z = z0 + 0.07 + (row % 2) * d * 0.5; z < z1 - 0.05; z += d) {
      if (y > h * 0.8 && r.f() < 0.35) continue; // some already burnt
      const q = r.r(0.047, 0.068),
        c: Vec3 = [g * wall, y + r.r(-0.012, 0.012), z + r.r(-0.015, 0.015)],
        split = r.f() < 0.6,
        pale = mix3([0.62, 0.45, 0.27], [0.46, 0.33, 0.2], r.f());
      const from = add(c, [g * r.r(0, 0.05), 0, 0]),
        to = add(c, [g * r.r(0.42, 0.52), r.r(-0.01, 0.01), r.r(-0.015, 0.015)]);
      if (split) billet(m, from, to, q * 1.65, r.r(0, 6.283), pale);
      else pole(m, from, to, q, [0.62, 0.52, 0.44], 10, MAT.BARK, pale);
    }
  const mid = (z0 + z1) / 2;
  for (let k = 0; k < 5; k++)
    m.box(
      [g * (wall + 0.27), h + 0.07 + r.r(0, 0.02), lerp(z0, z1, (k + 0.5) / 5)],
      [0.33, 0.012, (z1 - z0) / 10 + 0.02],
      quat(-g * 0.12, Z),
      {
        color: mul(oldWood, r.r(0.8, 1.3)),
        mat: WOOD,
        bevel: 0.004,
      },
    );
  for (const z of [z0 + 0.25, mid + 0.1, z1 - 0.2]) stoneAt(m, [g * (wall + 0.25), h + 0.13, z], 0.085, seed + z);
  return box([g * (wall + 0.26), h / 2, mid], [0.3, h / 2 + 0.05, (z1 - z0) / 2]);
}
/** A small field stone */
const STONES = new Map<number, Mesh>();
export function stoneAt(m: Mesh, c: Vec3, s: number, seed: number) {
  const k = Math.abs(Math.floor(seed * 7)) % 4;
  if (!STONES.has(k)) STONES.set(k, makeRock(300 + k * 11, 1, 0.62));
  put(m, STONES.get(k)!, c, quat(seed * 2.7, UP), s, mul([0.82, 0.8, 0.76], 0.85 + 0.25 * vnoise(seed * 3.1, 1, 2)));
}
/** An axe driven into wood at c: the edge buried in it, the handle rising away at a slant towards yaw */
function axe(m: Mesh, c: Vec3, yaw: number) {
  // the scan stands on the end of its handle, 0.28 m under its origin, the edge towards +z: turned head down
  const q = qmul(quat(yaw, UP), quat(2.15, X));
  prop(m, 'wooden_axe_02', sub(c, qrot(q, [0, 0.36, 0.165])), q);
}
/** A stump to split wood on, an axe in it, split pieces and chips round it */
export function choppingBlock(m: Mesh, x: number, z: number, seed: number): Box {
  const r = new RNG(seed),
    H = 0.42;
  // a round of a trunk, not quite round, its bark coming off, the top scarred
  const N = 40,
    wide = (a: number, y: number) =>
      0.245 *
        (1 +
          0.05 * vnoise(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3, 1) +
          0.02 * vnoise(Math.cos(a) * 6, Math.sin(a) * 6, y * 3 + seed)) +
      0.05 * Math.exp(-Math.max(0, y) * 16),
    bark = rgba([0.75, 0.66, 0.58]),
    pale = rgba([0.62, 0.48, 0.31]),
    dark = rgba([0.36, 0.26, 0.17]),
    levels = [-0.1, 0, 0.05, 0.12, 0.2, 0.3, 0.38, H - 0.012, H],
    rows = levels.map((y, l) =>
      Array.from({ length: N + 1 }, (_, k) => {
        const a = ((k % N) / N) * 2 * Math.PI,
          w = wide(a, y) - (l === levels.length - 1 ? 0.014 : 0);
        return m.add(
          [x + Math.cos(a) * w, y, z + Math.sin(a) * w],
          norm([Math.cos(a), l > levels.length - 3 ? 0.5 : 0, Math.sin(a)]),
          [k / N, y * 0.6],
          bark,
          MAT.BARK,
        );
      }),
    );
  for (let l = 0; l + 1 < rows.length; l++)
    for (let k = 0; k < N; k++) m.quad(rows[l][k], rows[l + 1][k], rows[l + 1][k + 1], rows[l][k + 1]);
  // the cut: heartwood darker, and a check or two running in from the rim
  const topAt = (a: number, f: number) => {
      const w = (wide(a, H) - 0.014) * f,
        split = Math.max(0, 1 - Math.abs(((a * 7) / 6.283 + seed) % 3.5) * 9) * f * f;
      return m.add(
        [
          x + Math.cos(a) * w,
          H - 0.004 * vnoise(Math.cos(a) * f * 5, Math.sin(a) * f * 5, seed) * (f < 1 ? 1 : 0) - split * 0.02,
          z + Math.sin(a) * w,
        ],
        UP,
        [0.3 + Math.cos(a) * w * 0.7, 0.3 + Math.sin(a) * w * 0.7],
        f < 0.4 || f > 0.99 || split > 0.2 ? dark : pale,
        WOOD,
      );
    },
    rings = [0.02, 0.3, 0.55, 0.8, 0.93, 1].map(f => Array.from({ length: N + 1 }, (_, k) => topAt(((k % N) / N) * 2 * Math.PI, f)));
  for (let l = 0; l + 1 < rings.length; l++)
    for (let k = 0; k < N; k++) m.quad(rings[l][k], rings[l][k + 1], rings[l + 1][k + 1], rings[l + 1][k]);
  axe(m, [x, H, z], r.r(0, 6.283));
  for (let k = 0; k < 9; k++) {
    const b = r.r(0, 6.283),
      d = r.r(0.42, 0.95),
      p: Vec3 = [x + Math.cos(b) * d, 0.045, z + Math.sin(b) * d],
      t = r.r(0, 3.14);
    billet(
      m,
      p,
      add(p, [Math.cos(t) * 0.38, r.r(0, 0.04), Math.sin(t) * 0.38]),
      r.r(0.085, 0.115),
      r.r(0, 6.283),
      mul([0.62, 0.46, 0.28], r.r(0.85, 1.1)),
    );
  }
  for (let k = 0; k < 60; k++) {
    const b = r.r(0, 6.283),
      d = 0.25 + 0.8 * r.f() ** 1.5;
    m.box([x + Math.cos(b) * d, 0.012, z + Math.sin(b) * d], [r.r(0.012, 0.04), 0.005, r.r(0.008, 0.018)], quat(r.r(0, 6), UP), {
      color: mul([0.66, 0.5, 0.31], r.r(0.7, 1.1)),
      mat: WOOD,
      bevel: 0.002,
    });
  }
  return box([x, H / 2, z], [0.22, H / 2, 0.22]);
}
/** A tub of rainwater under the eave: staves, two hoops, the water, a ladle across it */
export function tub(m: Mesh, x: number, y: number, z: number, R: number, H: number): Box {
  const q = quat(x * 5 + z, UP),
    k: Vec3 = [(R / 0.31) * 1, H / 0.35, (R / 0.31) * 1];
  for (const part of ['', '_handle_01', '_handle_02']) prop(m, `wooden_bucket_02${part}`, [x, y, z], q, k);
  disc(m, [x, y + H * 0.84, z], UP, R * 0.86, 28, [0.03, 0.04, 0.045], WOOD | METAL);
  cane(m, [x - R * 1.15, y + H + 0.02, z + 0.06], [x + R * 0.7, y + H + 0.02, z - 0.05], 0.011);
  m.lathe(
    [x + R * 0.72, y + H - 0.02, z - 0.055],
    [
      [0.05, 0],
      [0.055, 0.075],
      [0.047, 0.075],
      [0.045, 0.02],
      [0, 0.02],
    ],
    10,
    { color: bamboo, mat: WOOD },
  );
  return box([x, y + 0.8, z], [R, 0.8, R]); // nobody climbs on it from the veranda beside it
}
const persimmon = (m: Mesh, c: Vec3, s: number, k: number) => {
  m.lathe(
    [c[0], c[1] - s * 0.95, c[2]],
    [
      [0, 0],
      [s * 0.5, s * 0.13],
      [s * 0.95, s * 0.7],
      [s, s * 1.05],
      [s * 0.8, s * 1.5],
      [s * 0.35, s * 1.66],
      [0, s * 1.58],
    ],
    16,
    { color: mul([0.62, 0.15, 0.018], k), mat: FLESH, q: quat(0.12 * Math.sin(c[0] * 90 + c[1] * 50), Z) },
  );
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + c[1] * 40;
    leaf(m, [c[0], c[1] + s * 0.69, c[2]], [Math.cos(a), 0.05, Math.sin(a)], [0, 1, 0], s * 0.75, s * 0.3, [0.13, 0.11, 0.045]);
  }
};
/** A woven basket, R wide and H high: with pears in it, or its lid on or leaning beside it */
export function basket(m: Mesh, c: Vec3, R: number, H: number, fruit: number, seed: number) {
  const r = new RNG(seed),
    q = quat(r.r(0, 6.283), UP);
  if (fruit) {
    // a flat one heaped with fruit
    const s = (R * 1.15) / 0.19;
    prop(m, 'wicker_basket_01', c, q, [s, s * 1.05, s]);
    for (let k = 0; k < fruit; k++) {
      const layer = k < fruit * 0.68 ? 0 : 1,
        b = k * 2.4,
        d = R * (layer ? 0.45 : 0.86) * Math.sqrt((k % 11) / 11 + 0.05);
      pear(m, add(c, qrot(q, [Math.cos(b) * d, 0.055 + layer * 0.07, Math.sin(b) * d * 0.72])), r, k);
    }
    return;
  }
  woven(m, c, q, R, H, r);
}
/** A basket woven of split bamboo, dull with age: stakes that turn up from a woven bottom, weavers passing in front of one and behind the next, a bound rim */
function woven(m: Mesh, c: Vec3, q: Quat, R: number, H: number, r: RNG) {
  const STAKES = 26,
    rows = Math.max(9, Math.round(H / 0.0115)),
    tone = r.r(0.85, 1.1),
    old = (k: number): Vec3 => mul([0.25 + 0.05 * k, 0.185 + 0.035 * k, 0.11 + 0.012 * k], tone * (0.8 + 0.35 * r.f())),
    // narrower below, a belly, a little out of round
    wide = (v: number) => R * (0.76 + 0.3 * Math.sin(Math.min(v, 1) * 1.9) ** 0.8 - 0.05 * v),
    lean = r.r(0, 6.283),
    at = (a: number, v: number, out: number): Vec3 => {
      const d = wide(v) * (1 + 0.025 * Math.cos(2 * (a - lean)) * v) + out;
      return add(c, qrot(q, [Math.cos(a) * d, v * H + 0.006 + 0.006 * v * Math.sin(a + lean), Math.sin(a) * d]));
    },
    strip = (line: Vec3[], w: number, thick: number, color: Vec3, up: Vec3 | null) => {
      // a flat strip: its broad side faces away from the middle of the basket
      const base = m.count,
        col = rgba(color);
      line.forEach((p, k) => {
        const along = norm(sub(line[Math.min(k + 1, line.length - 1)], line[Math.max(k - 1, 0)])),
          face = up ?? norm([p[0] - c[0], 0.0001, p[2] - c[2]]),
          side = norm(cross(along, face)),
          out = norm(cross(side, along));
        for (const [x, y] of [
          [-1, 0],
          [0, 1],
          [1, 0],
          [0, -1],
        ])
          m.add(
            add(add(p, mul(side, x * w)), mul(out, y * thick)),
            norm(add(mul(side, x * 0.8), mul(out, y))),
            [x, k],
            col,
            MAT.WOOD | SKIN,
          );
      });
      for (let k = 0; k + 1 < line.length; k++)
        for (let e = 0; e < 4; e++) {
          const a = base + k * 4 + e,
            b = base + k * 4 + ((e + 1) % 4);
          m.quad(a, b, b + 4, a + 4);
        }
    };
  for (let k = 0; k < STAKES; k++) {
    const a = (k / STAKES) * 2 * Math.PI,
      line: Vec3[] = [];
    for (let j = 0; j <= 9; j++) line.push(at(a, j / 9, 0));
    strip(line, 0.0042, 0.0016, old(0), null);
  }
  for (let j = 0; j < rows; j++) {
    const line: Vec3[] = [],
      color = old(j % 5 === 4 ? -1.2 : 0.6),
      v = (j + 0.6) / (rows + 0.6);
    for (let k = 0; k <= STAKES * 2; k++) {
      const a = (k / (STAKES * 2)) * 2 * Math.PI;
      line.push(at(a, v, k % 2 ? 0 : ((k / 2 + j) % 2 ? 1 : -1) * 0.0034)); // k even: at a stake
    }
    strip(line, (0.54 * H) / rows, 0.0013, color, null);
  }
  // the bottom: strips crossing under and over
  const n = Math.round(R / 0.017),
    low = wide(0) * 0.98;
  for (const turn of [0, 1])
    for (let k = -n; k <= n; k++) {
      const x = (k / (n + 0.5)) * low,
        z = Math.sqrt(Math.max(low * low - x * x, 0)),
        line: Vec3[] = [];
      for (let j = -5; j <= 5; j++) {
        const p: Vec3 = turn ? [(j / 5) * z, 0.007, x] : [x, 0.0085, (j / 5) * z];
        line.push(add(c, qrot(q, p)));
      }
      strip(line, low / (n + 0.5) / 2.3, 0.001, old(0.2), [0, 1, 0]);
    }
  // the rim: a hoop inside and one outside, bound with a strip wound round both
  for (const out of [-0.0045, 0.0045]) {
    const line: Vec3[] = [];
    for (let k = 0; k <= 48; k++) line.push(at((k / 48) * 2 * Math.PI, 1, out));
    strip(line, 0.0085, 0.003, old(0.2), null);
  }
  const wound: Vec3[] = [];
  for (let k = 0; k <= 48 * 4; k++) {
    const t = (k / 4) * 2 * Math.PI,
      p = at((k / 192) * 2 * Math.PI, 1, Math.cos(t) * 0.0085);
    wound.push([p[0], p[1] + Math.sin(t) * 0.0105, p[2]]);
  }
  m.tube(wound, new Array(wound.length).fill(0.0019), 4, { color: old(-1), mat: MAT.WOOD | SKIN });
}
/** A sunken hearth's bed, half-size R, its middle at c: a heap of pale ash, raked, with charcoal burning in it, glowing only where the pieces lie against each other */
export function embers(m: Mesh, c: Vec3, R: number, seed: number) {
  const r = new RNG(seed + 31),
    N = 30,
    f = (x: number, z: number) => {
      const d = Math.hypot(x, z) / R;
      return (
        0.05 * Math.exp(-6 * d * d) -
        0.022 * Math.exp(-60 * d * d) +
        0.0035 * Math.sin(d * 46) * sstep(0.35, 0.55, d) +
        0.006 * Math.sin(x * 31 + seed) * Math.sin(z * 27 + 1)
      );
    },
    base = m.count;
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const x = (i / N - 0.5) * 2 * R,
        z = (j / N - 0.5) * 2 * R,
        e = 0.008,
        d = Math.hypot(x, z) / R,
        g = 0.17 - 0.09 * Math.exp(-14 * d * d) + r.r(-0.012, 0.012);
      m.add(
        [c[0] + x, c[1] + f(x, z), c[2] + z],
        norm([f(x - e, z) - f(x + e, z), 2 * e, f(x, z - e) - f(x, z + e)]),
        [x * 3, z * 3],
        rgba([g, g * 0.96, g * 0.9]),
        MAT.PLASTER | SKIN,
      );
    }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = base + j * (N + 1) + i;
      m.quad(a, a + N + 1, a + N + 2, a + 1);
    }
  /** a broken piece of charcoal: a rough lump, bright below and black above, ash on its edges */
  const lump = (p: Vec3, s: number, q: Quat, glow: number) => {
    const A = 9,
      B = 6,
      first = m.count,
      k1 = r.r(0, 9),
      k2 = r.r(0, 9);
    for (let j = 0; j <= B; j++)
      for (let i = 0; i <= A; i++) {
        const a = ((i % A) / A) * 2 * Math.PI,
          b = (j / B) * Math.PI,
          n: Vec3 = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)],
          d = s * (1 + 0.22 * Math.sin(n[0] * 5 + k1) * Math.cos(n[2] * 6 + k2) + 0.12 * Math.sin(n[1] * 9 + k1)),
          w = add(p, qrot(q, [n[0] * d * 1.5, n[1] * d * 0.8, n[2] * d])),
          o = qrot(q, n),
          hot = glow * sstep(0.35, -0.5, o[1] + 0.3 * Math.sin(a * 3 + k2)),
          ash = 0.022 + 0.09 * sstep(0.5, 1, o[1]) * r.f() ** 2;
        m.add(
          w,
          o,
          [i, j],
          hot > 0.25 ? rgba([0.95 * hot, 0.17 * hot * hot, 0.012 * hot]) : rgba([ash, ash * 0.95, ash * 0.9]),
          hot > 0.25 ? MAT.WOOD | EMISSIVE : MAT.WOOD | SKIN,
        );
      }
    for (let j = 0; j < B; j++)
      for (let i = 0; i < A; i++) {
        const a = first + j * (A + 1) + i;
        m.quad(a, a + 1, a + A + 2, a + A + 1);
      }
  };
  for (let k = 0; k < 26; k++) {
    const a = r.r(0, 6.283),
      d = 0.15 * Math.sqrt(r.f()),
      x = Math.cos(a) * d,
      z = Math.sin(a) * d,
      s = r.r(0.013, 0.027);
    lump([c[0] + x, c[1] + f(x, z) + s * 0.6 + (k > 16 ? 0.02 : 0), c[2] + z], s, quat(r.r(0, 6), UP), sstep(0.16, 0.04, d) * r.r(0.6, 1));
  }
  // two sticks burnt through where they meet, white ash at their ends
  for (const a of [0.4, 2.3, 4.4]) {
    const line: Vec3[] = [],
      w: number[] = [];
    for (let k = 0; k <= 7; k++) {
      const t = k / 7,
        d = 0.06 + 0.24 * t;
      line.push([c[0] + Math.cos(a) * d, c[1] + 0.055 - 0.02 * t + 0.004 * Math.sin(k * 2 + a), c[2] + Math.sin(a) * d]);
      w.push(0.008 + 0.012 * sstep(0, 0.3, t) + 0.0015 * Math.sin(k * 3 + a));
    }
    m.tube(line.slice(0, 3), w.slice(0, 3), 8, { color: [0.15, 0.145, 0.14], mat: MAT.WOOD | SKIN });
    m.tube(line.slice(2), w.slice(2), 8, { color: [0.03, 0.026, 0.023], mat: MAT.WOOD | SKIN });
  }
}
/** One of the scanned pears, its middle at c */
function pear(m: Mesh, c: Vec3, r: RNG, k: number) {
  const [name, mid] = PEARS[k % PEARS.length],
    q = qmul(quat(r.r(0, 6.283), UP), quat(r.r(-0.7, 0.7), X)),
    s = r.r(1.35, 1.6);
  prop(m, `food_pears_asian_01_${name}`, sub(c, qrot(q, mul(mid, s))), q, s, mul([1.15, 0.92, 0.7], r.r(0.85, 1.1)));
}
const PEARS: [string, Vec3][] = [
  ['c', [-0.03, 0.025, 0.03]],
  ['e', [0.01, 0.025, 0.04]],
  ['d', [0.02, 0.02, 0.005]],
];
/** A stoneware jar thrown on a wheel, fired in a wood kiln: rough clay with the marks of the fingers, dark glaze poured over the shoulder that
 *  ran down in tongues, ash from the fire on it, lugs for a cord; a wooden lid, or a cloth tied over the mouth */
export function jar(m: Mesh, c: Vec3, R: number, H: number, color: Vec3, tied: boolean) {
  const seed = c[0] * 3.7 + c[1] * 5.3 + c[2] * 2.9 + R * 31,
    small = R < 0.13,
    AROUND = small ? 30 : 60,
    UPWARDS = small ? 20 : 40,
    prof: Vec2[] = [
      [0.6, 0],
      [0.7, 0.1],
      [0.88, 0.3],
      [0.99, 0.52],
      [1, 0.64],
      [0.9, 0.79],
      [0.68, 0.9],
      [0.58, 0.935],
      [0.585, 0.965],
      [0.66, 0.99],
      [0.665, 1],
      [0.56, 1.0],
      [0.52, 0.95],
    ],
    span = prof.length - 1,
    glaze = mul(color, 0.13),
    ash: Vec3 = [0.17, 0.16, 0.08],
    point = (a: number, t: number): Vec3 => {
      const k = Math.min(Math.floor(t * span), span - 1),
        f = t * span - k,
        q = (i: number) => prof[Math.max(0, Math.min(span, i))],
        mix = (e: 0 | 1) => {
          const [p0, p1, p2, p3] = [q(k - 1)[e], q(k)[e], q(k + 1)[e], q(k + 2)[e]];
          return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
        },
        h = mix(1),
        C = Math.cos(a),
        S = Math.sin(a),
        // never quite round, and ridged where the fingers went up
        w = R * mix(0) * (1 + 0.022 * vnoise(C * 1.2 + seed, S * 1.2, h * 2)) + R * 0.008 * Math.sin(h * 62 + a) * sat(1.6 - 2 * h);
      return [c[0] + C * w, c[1] + h * H, c[2] + S * w];
    },
    rows: number[][] = [];
  for (let j = 0; j <= UPWARDS; j++) {
    const t = j / UPWARDS,
      row: number[] = [];
    for (let i = 0; i <= AROUND; i++) {
      const a = ((i % AROUND) / AROUND) * 2 * Math.PI,
        p = point(a, t),
        h = (p[1] - c[1]) / H,
        n = norm(
          cross(sub(point(a, Math.min(1, t + 0.012)), point(a, Math.max(0, t - 0.012))), sub(point(a + 0.05, t), point(a - 0.05, t))),
        ),
        C = Math.cos(a),
        S = Math.sin(a),
        burnt = sstep(0.1, 0.5, vnoise(C * 1.1 + seed * 2, S * 1.1, h * 1.6)),
        clay = mul(mix3(color, mul(color, 0.45), 0.7 * burnt), 1.05 + 0.12 * vnoise(C * 9, S * 9, h * 14 + seed)),
        speck = vnoise(C * 19 + seed, S * 19, h * 23) > 0.36 ? 0.6 : 1;
      row.push(m.add(p, n, [0, 0], rgba(mul(clay, speck), h > 0.97 && t > 0.92 ? 0.7 : 1), MAT.PLASTER | TRIPLANAR));
    }
    rows.push(row);
  }
  for (let j = 0; j < UPWARDS; j++) for (let i = 0; i < AROUND; i++) m.quad(rows[j][i], rows[j + 1][i], rows[j + 1][i + 1], rows[j][i + 1]);
  // the glaze, a skin of its own: thick at its lower edge, where it stopped running, in tongues of different lengths
  const LAYER = small ? 12 : 24,
    ROUND = small ? 48 : 110,
    skin: number[][] = [],
    lower = (a: number) => {
      const w = a * 7 + 1.4 * vnoise(Math.cos(a) * 2 + seed, Math.sin(a) * 2, 5),
        which = Math.floor((w + Math.PI / 2) / (2 * Math.PI)),
        long = 0.35 + 0.65 * Math.abs(Math.sin(which * 12.9 + seed * 3));
      return 0.335 + 0.03 * vnoise(Math.cos(a) * 1.3, Math.sin(a) * 1.3 + seed, 2) - 0.12 * long * Math.max(0, Math.sin(w)) ** 1.6;
    },
    glazed = (a: number, k: number): Vec3 => {
      const e = lower(a),
        t = lerp(e, 1, k ** 1.25),
        p = point(a, t),
        q = point(a, Math.min(1, t + 0.01)),
        o = point(a, Math.max(0, t - 0.01)),
        g = norm(cross(sub(q, o), sub(point(a + 0.05, t), point(a - 0.05, t))));
      return mad(p, g, R * (0.017 * Math.sqrt(sat(k * 14)) * (1 - 0.6 * sstep(0.05, 0.4, k)) - 0.002));
    };
  for (let j = 0; j <= LAYER; j++) {
    const k = j / LAYER,
      row: number[] = [];
    for (let i = 0; i <= ROUND; i++) {
      const a = ((i % ROUND) / ROUND) * 2 * Math.PI,
        n = norm(
          cross(sub(glazed(a, Math.min(1, k + 0.012)), glazed(a, Math.max(0, k - 0.012))), sub(glazed(a + 0.03, k), glazed(a - 0.03, k))),
        ),
        [C, S] = [Math.cos(a), Math.sin(a)],
        dust = sat(0.55 * sstep(0.35, 0.8, k) * (0.3 + 1.6 * vnoise(C * 4 + 3, S * 4, k * 6 + seed)));
      row.push(m.add(glazed(a, k), n, [0, 0], rgba(mix3(mul(glaze, 0.8 + 0.5 * (1 - sstep(0, 0.12, k))), ash, dust)), FLESH));
    }
    skin.push(row);
  }
  for (let j = 0; j < LAYER; j++) for (let i = 0; i < ROUND; i++) m.quad(skin[j][i], skin[j + 1][i], skin[j + 1][i + 1], skin[j][i + 1]);
  if (!small)
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + seed,
        at = (b: number, d: number, y: number): Vec3 => [c[0] + Math.cos(a + b) * R * d, c[1] + H * y, c[2] + Math.sin(a + b) * R * d];
      m.tube(
        [at(-0.2, 0.86, 0.8), at(-0.11, 0.97, 0.835), at(0, 1.0, 0.845), at(0.11, 0.97, 0.835), at(0.2, 0.86, 0.8)],
        [0.016, 0.013, 0.012, 0.013, 0.016].map(w => w * (R / 0.2)),
        8,
        {
          color: mul(glaze, 1.15),
          mat: FLESH,
        },
      );
    }
  if (tied) {
    // cloth drawn over the mouth, tied under the rim, its edge standing out in folds
    const N = small ? 36 : 64,
      flax: Vec3 = [0.55, 0.49, 0.37],
      ring = (r0: number, y: number, deep: number, tone: number, up: number) =>
        Array.from({ length: N + 1 }, (_, i) => {
          const a = ((i % N) / N) * 2 * Math.PI,
            f = Math.sin(a * 11 + seed) + 0.6 * Math.sin(a * 17 + seed * 2),
            w = R * (r0 + deep * f);
          return m.add(
            [c[0] + Math.cos(a) * w, c[1] + H * (y + 0.012 * deep * 20 * vnoise(a * 2, seed, 1)), c[2] + Math.sin(a) * w],
            norm([
              Math.cos(a) + 0.5 * deep * 12 * Math.cos(a * 11 + seed) * Math.sin(a),
              up,
              Math.sin(a) - 0.5 * deep * 12 * Math.cos(a * 11 + seed) * Math.cos(a),
            ]),
            [a * 1.4, r0 * 1.5 + y],
            rgba(mul(flax, tone * (1 + 0.1 * f)), deep ? 0.8 + 0.12 * f : 1),
            MAT.CLOTH,
          );
        }),
      hoops = [
        ring(0.0, 1.022, 0, 1, 1),
        ring(0.35, 1.016, 0, 1.02, 1),
        ring(0.62, 1.012, 0.003, 1.05, 0.8),
        ring(0.695, 0.995, 0.008, 1, 0.25),
        ring(0.625, 0.952, 0.012, 0.75, 0),
        ring(0.69, 0.92, 0.028, 0.95, 0.4),
        ring(0.79, 0.875, 0.05, 1.05, 0.5),
      ];
    for (let j = 0; j + 1 < hoops.length; j++)
      for (let i = 0; i < N; i++) m.quad(hoops[j][i], hoops[j][i + 1], hoops[j + 1][i + 1], hoops[j + 1][i]);
    for (const k of [0, 1])
      m.tube(
        Array.from({ length: 25 }, (_, i): Vec3 => [
          c[0] + Math.cos((i / 24) * 6.2832) * R * 0.655,
          c[1] + H * 0.953 - k * R * 0.045,
          c[2] + Math.sin((i / 24) * 6.2832) * R * 0.655,
        ]),
        new Array(25).fill(R * 0.026),
        6,
        { color: rope, mat: MAT.STRAW, uv: [1, 5] },
      );
  } else {
    // a lid of two boards with a bar across, and on the larger ones a stone to keep it down
    const y = c[1] + H * 1.0;
    for (const g of [-1, 1])
      m.box([c[0], y + 0.011, c[2] + g * R * 0.345], [R * 0.6, 0.011, R * 0.335], undefined, {
        color: mul(oldWood, g > 0 ? 1.1 : 0.9),
        mat: WOOD,
        bevel: 0.004,
      });
    for (const g of [-1, 1])
      m.box([c[0] + g * R * 0.655, y + 0.011, c[2]], [R * 0.07, 0.0105, R * 0.4], undefined, { color: oldWood, mat: WOOD, bevel: 0.004 });
    m.box([c[0], y + 0.033, c[2]], [R * 0.09, 0.012, R * 0.62], undefined, { color: mul(oldWood, 0.8), mat: WOOD, bevel: 0.004 });
    if (R > 0.19) stoneAt(m, [c[0] + R * 0.1, y + 0.06, c[2]], R * 0.36, Math.round(seed * 10));
  }
}
/** Persimmons peeled and hung to dry on strings from a bamboo under the eave, x0 to x1 */
export function persimmons(m: Mesh, x0: number, x1: number, y: number, z: number, seed: number) {
  const r = new RNG(seed),
    n = Math.round((x1 - x0) / 0.17);
  cane(m, [x0 - 0.2, y, z], [x1 + 0.2, y, z], 0.018);
  for (let k = 0; k < n; k++) {
    const x = lerp(x0, x1, (k + 0.5) / n) + r.r(-0.02, 0.02),
      count = 5 + Math.floor(r.f() * 3),
      gap = r.r(0.088, 0.1),
      dz = r.r(-0.015, 0.015);
    m.tube(
      [
        [x, y, z],
        [x, y - gap * count - 0.04, z + dz],
      ],
      [0.005, 0.005],
      4,
      { color: rope, mat: MAT.STRAW },
    );
    for (let i = 0; i < count; i++)
      persimmon(m, [x + r.r(-0.008, 0.008), y - 0.09 - i * gap, z + (dz * i) / count], r.r(0.031, 0.039), r.r(0.55, 1.05)); // the older, the darker
  }
}
/** Straw rope round a crossing of poles: turns one way, turns the other way over them, the ends hanging */
function lash(m: Mesh, c: Vec3, seed: number) {
  const r = new RNG(seed * 100),
    straw = { color: mul(rope, 1.25), mat: MAT.STRAW, uv: [1, 6] as Vec2 };
  for (const g of [1, -1])
    for (let k = 0; k < 4; k++) {
      const lean = g * 0.75 + r.r(-0.06, 0.06),
        off = (k - 1.5) * 0.013,
        R = 0.043 + (g > 0 ? 0 : 0.006) + r.r(0, 0.003),
        pts = Array.from({ length: 15 }, (_, i): Vec3 => {
          const b = (i / 14) * 2 * Math.PI;
          // a turn in the plane that holds z and a line leaning between the poles
          return [
            c[0] + Math.cos(lean) * Math.cos(b) * R - Math.sin(lean) * off,
            c[1] + Math.sin(lean) * Math.cos(b) * R + Math.cos(lean) * off,
            c[2] + Math.sin(b) * R * 1.05,
          ];
        });
      m.tube(pts, new Array(15).fill(0.0062), 6, straw);
    }
  for (const g of [1, -1]) {
    const x = c[0] + g * 0.02,
      l = r.r(0.09, 0.17);
    m.tube(
      [
        [x, c[1] - 0.02, c[2] + 0.046],
        [x + g * 0.012, c[1] - 0.05 - l * 0.4, c[2] + 0.055],
        [x + g * 0.008, c[1] - 0.05 - l, c[2] + 0.05],
      ],
      [0.006, 0.006, 0.0075],
      6,
      straw,
    );
  }
}
/** A drying rack: a pole on two pairs of crossed bamboos, along x from x0 to x1 */
function rack(m: Mesh, x0: number, x1: number, y: number, z: number): Box[] {
  for (const x of [x0, x1])
    for (const s of [1, -1]) cane(m, [x + s * 0.02, -0.1, z + s * 0.36], [x - s * 0.02, y + 0.2, z - s * 0.09], 0.024, 0.85);
  cane(m, [x0 - 0.3, y + 0.04, z], [x1 + 0.3, y + 0.02, z], 0.021);
  for (const x of [x0, x1]) lash(m, [x, y + 0.03, z], x * 7 + z);
  return [box([(x0 + x1) / 2, y / 2, z], [(x1 - x0) / 2 + 0.06, y / 2, 0.2])]; // what hangs on it is in the way too
}
/** The washing: a work jacket with its sleeves along the pole, a cloth, a child's jacket; which hangs where, and its colours, by the seed */
export function washing(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const y = 1.72,
    solids = rack(m, x0, x1, y, z),
    w = x1 - x0,
    r = new RNG(seed),
    dye: Vec3[] = [
      [0.075, 0.115, 0.23],
      [0.5, 0.26, 0.1],
      [0.2, 0.23, 0.13],
      [0.42, 0.13, 0.1],
      [0.36, 0.33, 0.3],
    ],
    first = Math.floor(r.f() * dye.length),
    other = (first + 1 + Math.floor(r.f() * (dye.length - 1))) % dye.length,
    at = r.f() < 0.5 ? (t: number) => x0 + w * t : (t: number) => x0 + w * (1 - t),
    over = y + 0.032;
  hangJacket(m, [at(0.3), over, z], 0.021, 1, dye[first], seed);
  hangCloth(m, [at(0.655), over, z], 0.021, 0.27, r.r(0.6, 0.8), [0.74, 0.7, 0.62], [0.05, 0.075, 0.16], seed + 1);
  hangJacket(m, [at(0.87), over, z], 0.021, 0.5, dye[other], seed + 2);
  return solids;
}
/** The rice harvest hung up to dry: sheaves astride the poles of a rack */
export function sheaves(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const r = new RNG(seed),
    y = 1.35;
  rack(m, x0, x1, y, z);
  const n = Math.round((x1 - x0) / 0.145);
  for (let k = 0; k < n; k++) {
    const x = lerp(x0 + 0.08, x1 - 0.08, k / (n - 1)) + r.r(-0.015, 0.015),
      // cut on different days: some still greenish, some bleached, some gone brown at the foot
      day = r.f(),
      gold = day < 0.25 ? mix3([0.5, 0.45, 0.19], [0.56, 0.46, 0.2], r.f()) : mix3([0.68, 0.5, 0.21], [0.5, 0.38, 0.19], r.f()),
      fat = r.r(0.82, 1.22),
      tilt = r.r(-0.06, 0.06),
      slid = r.r(-0.09, 0.09); // hung up a little off the middle: longer on one side
    for (const s of [1, -1]) {
      const l = r.r(0.64, 0.78) + s * slid,
        q = s * r.r(0.13, 0.3),
        twist = r.r(-0.05, 0.05),
        P = (t: number): Vec3 => [x + (tilt + twist) * t * t, y + 0.09 - l * t, z + q * Math.sqrt(t) * (1 - 0.22 * t)];
      // the heart of it, dark between the straws
      m.tube([P(0), P(0.12), P(0.45), P(0.8), P(0.93)], [0.026 * fat, 0.036 * fat, 0.046 * fat, 0.055 * fat, 0.02], 10, {
        color: mul(gold, 0.42),
        mat: MAT.STRAW,
        uv: [0.3, 0.05],
      });
      // the straws at its outside, each on its own way down, and the ears at their ends
      for (let i = 0; i < 170; i++) {
        const b = r.r(0, 2 * Math.PI),
          t0 = r.r(0.0, 0.55),
          o = (t: number, k: number): Vec3 => add(P(t), [Math.cos(b) * k, 0, Math.sin(b) * k]),
          n: Vec3 = norm([Math.cos(b), 0.15, Math.sin(b)]),
          deep = r.r(0.72, 1.05),
          from = o(t0, (0.042 + 0.014 * t0) * fat * deep),
          to = o(Math.min(1.08, t0 + r.r(0.4, 0.62)), (0.052 + 0.055 * r.f() ** 2) * fat * deep);
        wisp(
          m,
          from,
          norm(sub(to, from)),
          Math.hypot(...sub(to, from)),
          r.r(0.0016, 0.0036),
          n,
          mul(gold, r.r(0.75, 1.7) * (0.55 + 0.45 * deep)),
        );
      }
      for (let i = 0; i < 16; i++)
        wisp(
          m,
          add(P(r.r(0.72, 0.99)), [r.r(-0.06, 0.06), 0, r.r(-0.05, 0.05)]),
          norm([r.r(-0.3, 0.3), -1, s * r.r(-0.1, 0.45)]),
          r.r(0.1, 0.24),
          0.008,
          [0, 0.2, s],
          mul(gold, r.r(0.8, 1.25)),
        );
    }
    for (const [k, w] of [
      [0.045, 0.052],
      [0.055, 0.053],
      [0.065, 0.05],
    ])
      m.lathe(
        [x, y + k - 0.03, z],
        [
          [w, -0.006],
          [w + 0.006, 0],
          [w, 0.006],
        ],
        14,
        { color: mul(gold, 0.55), mat: MAT.STRAW, uv: [2, 1] },
      );
  }
  return [box([(x0 + x1) / 2, 0.75, z], [(x1 - x0) / 2, 0.7, 0.2])];
}
/** A radish that hangs from p, l long, fat thick, against the side s of the rack: grown a little crooked, green at the shoulder, rings and hairs on it,
 *  earth left in the creases; dry 0..1: how far it has shrivelled and yellowed */
function root(m: Mesh, p: Vec3, l: number, fat: number, s: number, dry: number, seed: number) {
  const ROWS = 26,
    N = 18,
    [bx, bz] = [0.05 * vnoise(seed, 1, 1), 0.03 * vnoise(1, seed, 1)],
    at = (t: number, a: number): Vec3 => {
      const w =
          t < 0.12
            ? Math.sqrt(1 - (1 - t / 0.12) ** 2) * 0.93 + 0.07
            : t < 0.5
              ? 1 + 0.05 * Math.sin(t * 9)
              : (1 - ((t - 0.5) / 0.5) ** 1.7) * 1.0,
        crease =
          1 + (0.03 + 0.09 * dry) * vnoise(Math.cos(a) * 2.6 + seed, Math.sin(a) * 2.6, t * 1.6) + 0.02 * vnoise(Math.cos(a), t * 34, seed),
        R = Math.max(0.0015, fat * w * crease),
        k = t * t;
      return [
        p[0] + bx * k * 2 + 0.012 * Math.sin(t * 5 + seed) * t + Math.cos(a) * R,
        p[1] - l * t,
        p[2] + s * 0.035 * t + bz * k + Math.sin(a) * R,
      ];
    },
    rows: number[][] = [];
  for (let j = 0; j <= ROWS; j++) {
    const t = j / ROWS,
      row: number[] = [];
    for (let i = 0; i <= N; i++) {
      const a = ((i % N) / N) * 2 * Math.PI,
        n = norm(cross(sub(at(t, a + 0.1), at(t, a - 0.1)), sub(at(Math.min(1, t + 0.02), a), at(Math.max(0, t - 0.02), a)))),
        [C, S] = [Math.cos(a), Math.sin(a)],
        green = sstep(0.24, 0.02, t + 0.05 * vnoise(C * 2 + seed, S * 2, 3)),
        ring = sstep(0.42, 0.6, vnoise(C * 0.7 + seed, S * 0.7, t * 27)),
        earth = sstep(0.12, 0.5, vnoise(C * 2.6 + seed, S * 2.6, t * 5) + 0.25 * t),
        base = mix3([0.62, 0.59, 0.48], [0.55, 0.45, 0.27], dry),
        tone = mix3(mix3(base, [0.27, 0.35, 0.12], green * 0.85), [0.2, 0.14, 0.08], 0.55 * earth + 0.35 * ring);
      row.push(m.add(at(t, a), n, [0, 0], rgba(tone), FLESH));
    }
    rows.push(row);
  }
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < N; i++) m.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
  const end = at(1, 0);
  m.tube([end, add(end, [0.006, -0.03, 0]), add(end, [0.016, -0.065, 0.005])], [0.0022, 0.0014, 0.0007], 5, {
    color: [0.4, 0.33, 0.22],
    mat: FLESH,
  });
}
/** Radishes hung over the pole of a rack to dry, tied in pairs by their leaves */
export function radishes(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const r = new RNG(seed),
    y = 1.62,
    n = Math.round((x1 - x0 - 0.1) / 0.105),
    solids = rack(m, x0, x1, y, z);
  for (let k = 0; k < n; k++) {
    if (r.f() < 0.07) continue; // one taken for the pot
    const x = lerp(x0 + 0.1, x1 - 0.1, k / (n - 1));
    for (const s of [1, -1]) {
      const l = r.r(0.26, 0.5),
        top: Vec3 = [x + r.r(-0.012, 0.012), y - r.r(0.07, 0.13), z + s * 0.055],
        fat = r.r(0.022, 0.038) * (0.75 + 0.6 * l),
        dry = r.f();
      root(m, top, l, fat, s, dry, r.r(0, 99));
      m.tube([[x, y + 0.065, z], [x, y + 0.01, z + s * 0.045], top], [0.012, 0.016, 0.017], 5, {
        color: [0.3, 0.36, 0.13],
        mat: MAT.STRAW,
      });
      // the leaves, wilted: long and limp, some yellow already
      for (let i = 0; i < 15; i++) {
        const old = r.f() < 0.3;
        leaf(
          m,
          add(top, [r.r(-0.018, 0.018), r.r(0.03, 0.1), s * r.r(-0.01, 0.015)]),
          norm([r.r(-0.55, 0.55), -1, s * r.r(0.15, 0.75)]),
          [r.r(-0.5, 0.5), 0.3, s],
          r.r(0.11, 0.27),
          r.r(0.008, 0.018),
          mul(old ? [0.27, 0.23, 0.07] : [0.1, 0.14, 0.04], r.r(0.55, 1.3)),
        );
      }
    }
  }
  return solids;
}
/** Fishing nets hung up to dry: thrown over the pole of a rack in deep folds, front and back, hitched up here and there so that the foot hangs in
 *  swags, tanned brown with persimmon juice; the line with its wooden floats runs along the foot, a coil of rope and spare floats hang at the side */
export function nets(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const r = new RNG(seed),
    y = 1.66,
    cols = 68,
    rows = 17,
    solids = rack(m, x0, x1, y, z);
  for (const side of [1, -1]) {
    const k = seed + side * 3.7,
      long = side > 0 ? 1.18 : 0.86,
      cord = { color: (side > 0 ? [0.235, 0.135, 0.07] : [0.17, 0.115, 0.075]) as Vec3, mat: MAT.STRAW },
      P = (i: number, j: number): Vec3 => {
        const u = i / cols,
          v = j / rows,
          fold = 2 * Math.PI * (u * 8 + 0.9 * vnoise(u * 5, k, 1)),
          deep = 0.012 + 0.08 * Math.pow(v, 0.7) * (0.75 + 0.6 * vnoise(u * 4, k, 7)),
          swag = 0.7 + 0.3 * Math.pow(Math.abs(Math.sin(Math.PI * (u * 2.6 + 0.2 + 0.1 * k))), 0.7);
        return [
          lerp(x0 + 0.1, x1 - 0.1, u) + 0.4 * deep * Math.sin(2 * fold) + 0.012 * vnoise(u * 30, v * 9, k),
          y + 0.052 - v * long * swag - 0.02 * v * vnoise(u * 14, v * 3, k),
          z + side * (0.026 * Math.min(1, v * 9) + 0.05 * v) + deep * Math.sin(fold),
        ];
      };
    // the cords run aslant both ways, thicker where they are knotted
    for (const s of [1, -1])
      for (let i = -rows; i <= cols + rows; i++) {
        const line: Vec3[] = [];
        for (let j = 0; j <= rows; j++) if (i + s * j >= 0 && i + s * j <= cols) line.push(P(i + s * j, j));
        if (line.length > 1) m.tube(line, new Array(line.length).fill(0.0021), 3, cord);
      }
    m.tube(
      Array.from({ length: cols + 1 }, (_, i) => P(i, rows)),
      new Array(cols + 1).fill(0.0055),
      5,
      { ...cord, color: mul(cord.color, 1.35) },
    );
    for (let i = 2; i < cols; i += 5) {
      const c = P(i, rows),
        d = norm(sub(P(i + 1, rows), P(i - 1, rows)));
      // floats of light wood, turned like small spools, grey from the water
      m.lathe(
        sub(c, mul(d, 0.035)),
        [
          [0, 0],
          [0.014, 0.002],
          [0.021, 0.014],
          [0.0225, 0.035],
          [0.021, 0.056],
          [0.014, 0.068],
          [0, 0.07],
        ],
        9,
        {
          color: mul(r.f() < 0.25 ? [0.42, 0.13, 0.07] : [0.5, 0.42, 0.31], r.r(0.7, 1.15)),
          mat: WOOD,
          q: fromTo(UP, d),
        },
      );
    }
  }
  // the coil over the end of the pole: the hauling line, and a bunch of spare floats on it
  const ex = x1 + 0.17;
  for (let k = 0; k < 7; k++) {
    const a = 0.13 + r.r(-0.012, 0.012),
      h = 0.27 + r.r(-0.03, 0.03),
      off = r.r(-0.03, 0.03);
    m.tube(
      Array.from({ length: 25 }, (_, i): Vec3 => {
        const t = (i / 24) * 2 * Math.PI;
        return [ex + off + 0.012 * Math.sin(t * 2 + k), y + 0.045 - h + h * Math.cos(t), z + a * Math.sin(t) * (1 - 0.35 * Math.cos(t))];
      }),
      new Array(25).fill(0.0075),
      6,
      { color: mul(rope, r.r(0.75, 1.1)), mat: MAT.STRAW, uv: [0.2, 6] },
    );
  }
  return solids;
}
/** Bales of rice, bound with rope, stacked against the side wall g (±1) between z0 and z1: `rows` high */
export function bales(m: Mesh, g: number, wall: number, z0: number, z1: number, rows: number, seed: number): Box {
  const r = new RNG(seed),
    R = 0.2,
    L = 0.33,
    n = Math.max(1, Math.floor((z1 - z0) / (R * 2.05)));
  for (const x of [0.12, 0.55]) pole(m, [g * (wall + x), 0.04, z0], [g * (wall + x), 0.04, z1], 0.045, mul(oldWood, 0.8));
  for (let j = 0; j < rows; j++)
    for (let k = 0; k < n - j; k++) {
      const gold = mul([0.62, 0.5, 0.27], r.r(0.8, 1.12)),
        c: Vec3 = [g * (wall + L + 0.03 + r.r(0, 0.04)), 0.08 + R + j * R * 1.74, z0 + R + (k + j / 2) * R * 2.05],
        E = (t: number): Vec3 => [c[0] + g * L * t, c[1], c[2]];
      m.tube([E(-1), E(-0.93), E(-0.5), E(0), E(0.5), E(0.93), E(1)], [R * 0.8, R * 0.97, R, R * 1.02, R, R * 0.97, R * 0.8], 14, {
        color: mul(gold, 1.5),
        mat: MAT.THATCH,
        uv: [1.6, 0.9],
      });
      // the ends: a round mat of straw folded in from the rim to a knot in the middle
      for (const s of [-1, 1]) {
        m.lathe(
          E(s * 0.98),
          [
            [R * 0.86, 0],
            [R * 0.8, 0.022],
            [R * 0.5, 0.034],
            [R * 0.22, 0.03],
            [R * 0.16, 0.042],
            [R * 0.08, 0.05],
            [0, 0.05],
          ],
          26,
          { color: mul(gold, 1.35), mat: MAT.THATCH, uv: [1.1, 1.4], q: quat((-Math.PI / 2) * g * s, Z) },
        );
        for (let i = 0; i < 34; i++) {
          const b = (i / 34) * 2 * Math.PI + r.r(-0.08, 0.08),
            d: Vec3 = [0, Math.cos(b), Math.sin(b)],
            from = add(E(s * 0.98), add(mul(d, R * r.r(0.72, 0.85)), [g * s * 0.024, 0, 0]));
          wisp(
            m,
            from,
            norm([g * s * 0.05, -Math.cos(b + 0.35), -Math.sin(b + 0.35)]),
            R * r.r(0.45, 0.68),
            0.006,
            [g * s, 0, 0],
            mul(gold, r.r(0.75, 1.7)),
          );
        }
      }
      for (const t of [-0.6, 0, 0.6])
        m.tube(
          Array.from({ length: 13 }, (_, i): Vec3 =>
            add(E(t), [0, Math.cos((i / 12) * 6.2832) * R * 1.03, Math.sin((i / 12) * 6.2832) * R * 1.03]),
          ),
          new Array(13).fill(0.012),
          5,
          { color: rope, mat: MAT.STRAW },
        );
      for (let i = 0; i < 10; i++) {
        const b = r.r(0, 6.283);
        wisp(
          m,
          add(E(1), [0, Math.cos(b) * R * 0.7, Math.sin(b) * R * 0.7]),
          norm([g, Math.cos(b) * 0.7 - 0.2, Math.sin(b) * 0.7]),
          r.r(0.04, 0.1),
          0.006,
          [g, 0.3, 0],
          gold,
        );
      }
    }
  const top = 0.08 + R * 2 + (rows - 1) * R * 1.74;
  return box([g * (wall + L), top / 2, (z0 + z1) / 2], [L + 0.05, top / 2, (z1 - z0) / 2]);
}
/** A rain cape of straw hung on a wall that faces +z: layers of long stalks from a yoke */
export function strawCape(m: Mesh, x: number, y: number, z: number, seed: number) {
  const r = new RNG(seed);
  pole(m, [x - 0.24, y + 0.02, z + 0.03], [x + 0.24, y + 0.02, z + 0.03], 0.012, oldWood, 6);
  for (let layer = 0; layer < 4; layer++)
    for (let k = 0; k < 46; k++) {
      const u = (k / 45) * 2 - 1,
        wide = 0.2 + layer * 0.045,
        top: Vec3 = [x + u * wide, y - layer * 0.17 - u * u * 0.05, z + 0.1 - layer * 0.012 - u * u * 0.04];
      wisp(
        m,
        top,
        norm([u * 0.22 + r.r(-0.06, 0.06), -1, r.r(-0.02, 0.06)]),
        r.r(0.3, 0.42),
        0.011,
        [u * 0.6, 0.15, 1],
        mul([0.5, 0.4, 0.22], r.r(0.6, 1.15)),
      );
    }
  m.tube(
    [
      [x - 0.2, y + 0.01, z + 0.07],
      [x, y + 0.035, z + 0.12],
      [x + 0.2, y + 0.01, z + 0.07],
    ],
    [0.02, 0.026, 0.02],
    7,
    { color: mul(rope, 0.8), mat: MAT.STRAW },
  );
}
/** A bench: a thick plank on two blocks, with a teapot and two cups on it */
export function bench(m: Mesh, x: number, z: number, seed: number): Box {
  const r = new RNG(seed);
  prop(m, 'wooden_stool_02', [x, 0, z], quat(r.r(-0.08, 0.08), UP), [4.6, 0.42 / 0.18, 2.3]);
  const t: Vec3 = [x + r.r(-0.2, 0.2), 0.415, z];
  m.lathe(
    t,
    [
      [0.045, 0],
      [0.075, 0.03],
      [0.07, 0.07],
      [0.035, 0.09],
      [0.012, 0.098],
      [0.012, 0.112],
      [0, 0.114],
    ],
    14,
    { color: [0.1, 0.09, 0.085], mat: WOOD | METAL },
  );
  m.tube([add(t, [0.065, 0.04, 0]), add(t, [0.1, 0.06, 0]), add(t, [0.115, 0.085, 0])], [0.013, 0.01, 0.008], 6, {
    color: [0.1, 0.09, 0.085],
    mat: WOOD | METAL,
  });
  m.tube(
    [add(t, [-0.06, 0.07, 0]), add(t, [-0.04, 0.14, 0]), add(t, [0.04, 0.14, 0]), add(t, [0.06, 0.07, 0])],
    new Array(4).fill(0.005),
    5,
    { color: bamboo, mat: WOOD },
  );
  for (const s of [-1, 1])
    m.lathe(
      add(t, [s * 0.24, 0, 0.05]),
      [
        [0.02, 0],
        [0.032, 0.02],
        [0.034, 0.055],
        [0.029, 0.055],
        [0.026, 0.02],
        [0, 0.015],
      ],
      12,
      { color: [0.62, 0.6, 0.52], mat: MAT.PLASTER, uv: [0.2, 0.4] },
    );
  return box([x, 0.21, z], [0.68, 0.21, 0.19]);
}
/** A broom, a hoe and a rake leaning on a wall whose face is at z (they stand in front of it), from x on */
export function tools(m: Mesh, x: number, y: number, z: number, seed: number) {
  const r = new RNG(seed),
    lean = (dx: number, h: number, foot: number): [Vec3, Vec3] => [
      [x + dx, y, z + foot],
      [x + dx + r.r(-0.12, 0.12), y + h, z + 0.03],
    ];
  // the broom stands on its handle: twigs up, as they are kept
  const [a, b] = lean(0, 1.15, 0.22);
  cane(m, a, b, 0.014);
  for (let k = 0; k < 90; k++) {
    const d = norm([r.r(-0.26, 0.26), 1, r.r(-0.08, 0.2)]),
      l = r.r(0.3, 0.5),
      out: Vec3 = [d[0] * 0.09 + r.r(-0.02, 0.02), 0, r.r(-0.03, 0.05)];
    m.tube(
      [add(b, [r.r(-0.012, 0.012), -0.14, r.r(-0.012, 0.012)]), mad(b, d, l * 0.5), add(mad(b, d, l), out)],
      [0.0035, 0.0028, 0.0012],
      3,
      { color: mul([0.36, 0.26, 0.16], r.r(0.6, 1.4)), mat: WOOD },
    );
  }
  for (let k = 0; k < 7; k++) {
    const q = fromTo(UP, norm(sub(b, a)));
    for (const h of [-0.11, -0.02])
      m.lathe(
        add(b, [0, h + k * 0.006, 0]),
        [
          [0.021 + (h > -0.05 ? 0.008 : 0), -0.003],
          [0.026 + (h > -0.05 ? 0.008 : 0), 0],
          [0.021 + (h > -0.05 ? 0.008 : 0), 0.003],
        ],
        14,
        { color: mul(rope, r.r(0.8, 1.2)), mat: MAT.STRAW, q },
      );
  }
  // the hoe: a long blade set across the end of its handle, forged thin, its edge ground bright, the wood wedged into the socket
  const [c, d] = lean(0.3, 1.35, 0.3);
  pole(m, add(c, [0, 0.05, 0]), d, 0.016, [0.5, 0.38, 0.25], 10);
  const blade = (t: number, u: number, f: number): Vec3 => [
      c[0] + u * (0.052 + 0.018 * t),
      c[1] + 0.085 - 0.082 * t + 0.03 * Math.sin(Math.PI * t) + f * 0.0045 * (1.15 - t),
      c[2] - 0.035 + 0.31 * t + 0.012 * u * u,
    ],
    ROWS = 9;
  for (const f of [1, -1]) {
    const rows = Array.from({ length: ROWS + 1 }, (_, j) =>
      [-1, -0.5, 0, 0.5, 1].map(u => {
        const t = j / ROWS,
          n = norm(cross(sub(blade(t + 0.02, u, f), blade(t - 0.02, u, f)), sub(blade(t, u + 0.05, f), blade(t, u - 0.05, f)))),
          edge = t > 0.86;
        return m.add(
          blade(t, u, f),
          mul(n, f * Math.sign(n[1] || 1)),
          [u * 0.2, t * 0.5],
          rgba(edge ? [0.36, 0.35, 0.34] : mul([0.1, 0.075, 0.062], 0.75 + 0.5 * vnoise(u * 2, t * 5, seed))),
          WOOD | METAL,
        );
      }),
    );
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < 4; i++)
        if (f > 0) m.quad(rows[j][i], rows[j + 1][i], rows[j + 1][i + 1], rows[j][i + 1]);
        else m.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
  }
  m.box(add(c, [0, 0.075, 0]), [0.03, 0.028, 0.034], undefined, { color: [0.13, 0.11, 0.1], mat: MAT.ROCK, bevel: 0.006 });
  // the rake: split bamboo fanned out and bent over at the ends, held by two crosspieces
  const [e, f] = lean(0.58, 1.5, 0.26);
  cane(m, e, f, 0.013);
  const tine = (t: number, k: number): Vec3 => add(f, [t * 0.21 * k, -0.05 + (0.33 - t * t * 0.06) * k, 0.015]);
  for (let k = 0; k < 11; k++) {
    const t = (k / 10) * 2 - 1,
      tip = tine(t, 1);
    m.tube(
      [tine(t, 0.05), tine(t, 0.5), tine(t, 0.93), add(tip, [0, 0.005, 0.014]), add(tip, [0, -0.012, 0.045])],
      [0.005, 0.0048, 0.0045, 0.0042, 0.003],
      5,
      {
        color: mul(bamboo, r.r(0.75, 1.05)),
        mat: WOOD,
        uv: [0.05, 0.4],
      },
    );
  }
  for (const k of [0.42, 0.68]) cane(m, tine(-1.06, k), tine(1.06, k), 0.0055, 0.8);
}
/** A pair of straw sandals side by side, toes along yaw */
export function sandals(m: Mesh, x: number, y: number, z: number, yaw: number, strap: Vec3) {
  const q = quat(yaw, UP);
  for (const s of [-1, 1]) {
    const c = add([x, y + 0.012, z], qrot(q, [s * 0.062, 0, s * 0.012])),
      t = qmul(q, quat(s * 0.07, UP));
    m.box(c, [0.042, 0.012, 0.118], t, { color: [0.66, 0.54, 0.32], mat: MAT.STRAW, bevel: 0.01, uvScale: 1.5 });
    for (const g of [-1, 1])
      m.tube(
        [
          [0, 0.012, 0.06],
          [g * 0.026, 0.04, 0.01],
          [g * 0.038, 0.01, -0.045],
        ].map(p => add(c, qrot(t, p as Vec3))),
        [0.006, 0.008, 0.006],
        5,
        { color: strap, mat: MAT.CLOTH },
      );
  }
}
/** A straw hat hung on a wall that faces +z */
export function hungHat(m: Mesh, x: number, y: number, z: number) {
  m.lathe(
    [x, y, z],
    [
      [0.27, 0],
      [0.265, 0.018],
      [0.14, 0.085],
      [0.03, 0.15],
      [0, 0.155],
    ],
    20,
    { color: [0.6, 0.48, 0.28], mat: MAT.STRAW, q: quat(Math.PI / 2 - 0.12, X), uv: [1, 0.9] },
  );
}
/** A bamboo ladder from its foot at a to its top at b, set sideways along z */
export function ladder(m: Mesh, a: Vec3, b: Vec3) {
  for (const s of [-0.19, 0.19]) cane(m, add(a, [0, 0, s]), add(b, [0, 0, s * 0.85]), 0.026);
  const n = 9;
  for (let k = 1; k < n; k++) {
    const p = mix3(a, b, k / n);
    cane(m, add(p, [0, 0, -0.23]), add(p, [0, 0, 0.23]), 0.015, 0.85);
  }
}
/** Field stones along the foot of the walls, half sunk, moss on their tops: x0..x1 along a line at z, or along x if side */
export function footing(m: Mesh, hx: number, hz: number, seed: number) {
  const r = new RNG(seed);
  for (const [ax, az, bx, bz] of [
    [-hx, -hz, hx, -hz],
    [hx, -hz, hx, hz],
    [-hx, -hz, -hx, hz],
  ]) {
    const L = Math.hypot(bx - ax, bz - az);
    for (let d = 0; d < L;) {
      const s = r.r(0.12, 0.24),
        t = (d + s) / L;
      // stones from the stream: longish, flattened, of every grey and brown, each lying its own way, some split
      boulder(
        m,
        r,
        [lerp(ax, bx, t) + r.r(-0.03, 0.05) * Math.sign(ax + bx || 1), s * r.r(-0.1, 0.15), lerp(az, bz, t) + r.r(-0.04, 0.04)],
        [s * r.r(0.8, 1.15), s * r.r(0.5, 0.8), s * r.r(0.55, 0.85)],
        quat(r.r(0, 6.283), norm([r.r(-0.2, 0.2), 1, r.r(-0.2, 0.2)])),
        mul(granite(r, 0.75), r.r(0.7, 1.05)),
        r.f() < 0.22,
        r.r(2.3, 3.6),
        5,
      );
      d += s * r.r(1.5, 2);
    }
  }
}
